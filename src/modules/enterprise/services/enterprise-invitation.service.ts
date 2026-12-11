import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuditArea,
  EnterpriseAccountStatus,
  EnterpriseRole,
  InvitationStatus,
  OrgRole,
  PlatformRole,
  Prisma,
  ScopeType,
  SiteRole,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { EmailQueueService } from '../../notifications/queues/email.queue.service';
import { ENTERPRISE_ERROR } from '../enterprise.constants';
import { isViewOnlyRole, roleLabel } from '../enterprise.permissions';
import { AuditActor, EnterpriseAuditService } from './enterprise-audit.service';

/** How long an activation link stays usable. */
export const INVITATION_TTL_HOURS = 72;

/** The version of the T&Cs a user accepts at activation. */
export const TERMS_VERSION = 'saveful-for-business-2026-08';

export interface IssueInvitationInput {
  organisationId: number;
  email: string;
  firstName: string;
  lastName: string;
  mobile?: string | null;
  role: EnterpriseRole;
  scopes: Array<{ scopeType: ScopeType; scopeId: number | null }>;
  /** Set when the invite comes from Add Site — grants site access on acceptance. */
  siteAdminForSiteId?: number | null;
  invitedBy: number;
}

/**
 * Secure, time-limited account activation.
 *
 * Administrators never create passwords on behalf of users. The invitation
 * holds the assigned Role and Scope in escrow; acceptance is what creates the
 * account and copies them across, so a link that is never opened leaves no
 * half-provisioned user behind.
 */
@Injectable()
export class EnterpriseInvitationService {
  private readonly logger = new Logger(EnterpriseInvitationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly email: EmailQueueService,
    private readonly audit: EnterpriseAuditService,
  ) {}

  // ─── Issuing ───────────────────────────────────────────────────────────────

  /**
   * Creates an invitation and emails the link.
   *
   * Any earlier pending invitation for the same address is revoked first —
   * resending must invalidate the previous activation link, and two live links
   * for one person is exactly the ambiguity that rule exists to prevent.
   */
  async issue(input: IssueInvitationInput, actor?: AuditActor) {
    const email = input.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, orgMemeberShips: { select: { organisationId: true } } },
    });

    if (existing) {
      const elsewhere = existing.orgMemeberShips.some(
        (m) => m.organisationId !== input.organisationId,
      );
      if (elsewhere) {
        throw new ConflictException(
          'That email already belongs to a different organisation',
        );
      }
      const alreadyHere = existing.orgMemeberShips.some(
        (m) => m.organisationId === input.organisationId,
      );
      if (alreadyHere) {
        throw new ConflictException(
          'That person is already a member of this Enterprise. Edit their access instead.',
        );
      }
    }

    const { token, tokenHash } = this.mintToken();
    const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 3600_000);

    const pending = await this.prisma.enterpriseInvitation.findFirst({
      where: {
        organisationId: input.organisationId,
        email,
        status: InvitationStatus.PENDING,
      },
      include: {
        scopes: { select: { scopeType: true, scopeId: true } },
        organisation: { select: { name: true } },
      },
    });

    let invitationId: number;
    let organisationName: string;

    if (pending) {
      const existingKeys = new Set(
        pending.scopes.map((scope) => `${scope.scopeType}:${scope.scopeId ?? ''}`),
      );
      // A view-only admin's sites are the whole of their reach, so a re-invite replaces them.
      const replaceScopes = isViewOnlyRole(input.role);
      const extraScopes = replaceScopes
        ? input.scopes
        : input.scopes.filter((scope) => !existingKeys.has(`${scope.scopeType}:${scope.scopeId ?? ''}`));

      await this.prisma.$transaction(async (tx) => {
        if (replaceScopes) {
          await tx.enterpriseInvitationScope.deleteMany({ where: { invitationId: pending.id } });
        }
        if (extraScopes.length) {
          await tx.enterpriseInvitationScope.createMany({
            data: extraScopes.map((scope) => ({
              invitationId: pending.id,
              scopeType: scope.scopeType,
              scopeId: scope.scopeId,
            })),
          });
        }

        await tx.enterpriseInvitation.update({
          where: { id: pending.id },
          data: {
            firstName: input.firstName,
            lastName: input.lastName,
            mobile: input.mobile ?? pending.mobile,
            enterpriseRole: input.role,
            siteAdminForSiteId: input.siteAdminForSiteId ?? pending.siteAdminForSiteId,
            tokenHash,
            expiresAt,
            sentAt: new Date(),
          },
        });
      });

      invitationId = pending.id;
      organisationName = pending.organisation.name;
    } else {
      const invitation = await this.prisma.enterpriseInvitation.create({
        data: {
          organisationId: input.organisationId,
          email,
          firstName: input.firstName,
          lastName: input.lastName,
          mobile: input.mobile ?? null,
          enterpriseRole: input.role,
          siteAdminForSiteId: input.siteAdminForSiteId ?? null,
          tokenHash,
          expiresAt,
          invitedBy: input.invitedBy,
          scopes: {
            create: input.scopes.map((s) => ({
              scopeType: s.scopeType,
              scopeId: s.scopeId,
            })),
          },
        },
        include: { organisation: { select: { name: true } } },
      });
      invitationId = invitation.id;
      organisationName = invitation.organisation.name;
    }

    if (input.siteAdminForSiteId) {
      const site = await this.prisma.site.findFirst({
        where: { id: input.siteAdminForSiteId, organisationId: input.organisationId },
        select: { id: true, contactName: true, contactEmail: true, contactMobile: true },
      });
      if (site) {
        const missingName = !site.contactName?.trim() || site.contactName === 'not provided';
        const missingEmail = !site.contactEmail?.trim() || site.contactEmail === 'not provided';
        if (missingName || missingEmail) {
          await this.prisma.site.update({
            where: { id: site.id },
            data: {
              ...(missingName
                ? { contactName: `${input.firstName} ${input.lastName}`.trim() }
                : {}),
              ...(missingEmail ? { contactEmail: email } : {}),
              ...(!site.contactMobile?.trim() && input.mobile
                ? { contactMobile: input.mobile }
                : {}),
            },
          });
        }
      }
    }

    await this.sendInviteEmail(invitationId, token, {
      email,
      firstName: input.firstName,
      role: input.role,
      organisationName,
      expiresAt,
    });

    if (actor) {
      await this.audit.record(actor, {
        organisationId: input.organisationId,
        area: AuditArea.USERS,
        action: 'user.invited',
        entityType: 'EnterpriseInvitation',
        entityId: invitationId,
        entityLabel: email,
        newValue: {
          role: input.role,
          scopes: input.scopes.length,
          // Lets a site's activity timeline show invitations for that site.
          siteIds: [
            ...new Set(
              [
                input.siteAdminForSiteId ?? null,
                ...input.scopes.filter((scope) => scope.scopeType === 'SITE').map((scope) => scope.scopeId ?? null),
              ].filter((id): id is number => id != null),
            ),
          ],
        },
        summary: `${input.firstName} ${input.lastName} invited as ${roleLabel(input.role)}`,
      });
    }

    this.logger.log(
      `invitation issued: id=${invitationId} org=${input.organisationId} role=${input.role}`,
    );

    return { invitationId, email, expiresAt };
  }

  /** Reissues the link for a pending invitation, invalidating the previous one. */
  async resend(organisationId: number, invitationId: number, actor?: AuditActor) {
    const invitation = await this.prisma.enterpriseInvitation.findFirst({
      where: { id: invitationId, organisationId },
      include: {
        scopes: { select: { scopeType: true, scopeId: true } },
        organisation: { select: { name: true } },
      },
    });
    if (!invitation) throw new NotFoundException('Invitation not found');

    if (invitation.status === InvitationStatus.ACCEPTED) {
      throw new ConflictException({
        error: ENTERPRISE_ERROR.INVITATION_ALREADY_ACCEPTED,
        message: 'That invitation has already been used. The user can sign in.',
      });
    }

    const { token, tokenHash } = this.mintToken();
    const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 3600_000);

    const updated = await this.prisma.enterpriseInvitation.update({
      where: { id: invitationId },
      data: {
        tokenHash,
        expiresAt,
        status: InvitationStatus.PENDING,
        sentAt: new Date(),
        revokedAt: null,
      },
    });

    await this.sendInviteEmail(updated.id, token, {
      email: updated.email,
      firstName: updated.firstName,
      role: updated.enterpriseRole,
      organisationName: invitation.organisation.name,
      expiresAt,
    });

    if (actor) {
      await this.audit.record(actor, {
        organisationId,
        area: AuditArea.USERS,
        action: 'user.invitation_resent',
        entityType: 'EnterpriseInvitation',
        entityId: invitationId,
        entityLabel: updated.email,
        newValue: {
          siteIds: [
            ...new Set(
              [
                updated.siteAdminForSiteId ?? null,
                ...invitation.scopes.filter((scope) => scope.scopeType === 'SITE').map((scope) => scope.scopeId ?? null),
              ].filter((id): id is number => id != null),
            ),
          ],
        },
        summary: `Invitation resent to ${updated.email}; previous link invalidated`,
      });
    }

    return { invitationId, email: updated.email, expiresAt };
  }

  async revoke(organisationId: number, invitationId: number, actor?: AuditActor) {
    const invitation = await this.prisma.enterpriseInvitation.findFirst({
      where: { id: invitationId, organisationId },
    });
    if (!invitation) throw new NotFoundException('Invitation not found');
    if (invitation.status === InvitationStatus.ACCEPTED) {
      throw new ConflictException('That invitation has already been used');
    }

    await this.prisma.enterpriseInvitation.update({
      where: { id: invitationId },
      data: { status: InvitationStatus.REVOKED, revokedAt: new Date() },
    });

    if (actor) {
      await this.audit.record(actor, {
        organisationId,
        area: AuditArea.USERS,
        action: 'user.invitation_revoked',
        entityType: 'EnterpriseInvitation',
        entityId: invitationId,
        entityLabel: invitation.email,
        summary: `Invitation to ${invitation.email} revoked`,
      });
    }

    return { message: 'Invitation revoked' };
  }

  // ─── Activation ────────────────────────────────────────────────────────────

  /**
   * What the activation screen renders before the user sets a password: the
   * Enterprise and Role they were invited to, and a locked email field.
   *
   * Each failure mode is distinct so the client can route correctly — an
   * already-accepted invitation sends the user to sign in, an expired one
   * offers a resend.
   */
  async describe(token: string) {
    const invitation = await this.findByToken(token);

    if (invitation.status === InvitationStatus.ACCEPTED) {
      throw new ConflictException({
        error: ENTERPRISE_ERROR.INVITATION_ALREADY_ACCEPTED,
        message: 'This account is already active. Please sign in.',
      });
    }
    if (invitation.status === InvitationStatus.REVOKED) {
      throw new GoneException({
        error: ENTERPRISE_ERROR.INVITATION_INVALID,
        message: 'This invitation is no longer valid. Ask your administrator to send a new one.',
      });
    }
    if (invitation.expiresAt <= new Date()) {
      await this.prisma.enterpriseInvitation.update({
        where: { id: invitation.id },
        data: { status: InvitationStatus.EXPIRED },
      });
      throw new GoneException({
        error: ENTERPRISE_ERROR.INVITATION_EXPIRED,
        message: 'This invitation has expired. Ask your administrator to send a new one.',
      });
    }

    const siteName = await this.resolveSiteName(invitation);
    const invitedByName = this.personName(invitation.inviter);

    return {
      email: invitation.email,
      firstName: invitation.firstName,
      lastName: invitation.lastName,
      enterprise: invitation.organisation.name,
      role: roleLabel(invitation.enterpriseRole),
      expiresAt: invitation.expiresAt,
      termsVersion: TERMS_VERSION,
      invitedByName: invitedByName || undefined,
      siteName,
    };
  }

  /**
   * Creates the account, applies the escrowed role and scope, and marks the
   * invitation used — all in one transaction, so a failure part-way cannot
   * leave a user who exists but can see nothing.
   */
  async accept(token: string, password: string, acceptedTerms: boolean) {
    if (!acceptedTerms) {
      throw new BadRequestException(
        'You must accept the Terms & Conditions to activate your account',
      );
    }

    // Re-runs every validity check; `describe` is only a preview.
    await this.describe(token);
    const invitation = await this.findByToken(token);

    const passwordHash = await bcrypt.hash(password, 10);
    const now = new Date();

    const user = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { email: invitation.email },
      });

      const account = existing
        ? await tx.user.update({
            where: { id: existing.id },
            data: {
              passwordHash,
              isActive: true,
              emailVerified: true,
              termsAcceptedAt: now,
              termsVersion: TERMS_VERSION,
            },
          })
        : await tx.user.create({
            data: {
              firstName: invitation.firstName,
              lastName: invitation.lastName,
              email: invitation.email,
              passwordHash,
              phoneNumber: invitation.mobile ?? '',
              platformRole: PlatformRole.ORG_USER,
              emailVerified: true,
              isActive: true,
              termsAcceptedAt: now,
              termsVersion: TERMS_VERSION,
            },
          });

      await tx.orgMemeberShip.upsert({
        where: {
          userId_organisationId: {
            userId: account.id,
            organisationId: invitation.organisationId,
          },
        },
        create: {
          userId: account.id,
          organisationId: invitation.organisationId,
          orgRole:
            invitation.enterpriseRole === EnterpriseRole.SUPER_ADMIN
              ? OrgRole.SUPER_ADMIN
              : OrgRole.ORG_MEMBER,
          enterpriseRole: invitation.enterpriseRole,
        },
        update: { enterpriseRole: invitation.enterpriseRole },
      });

      if (invitation.scopes.length) {
        await tx.userScope.deleteMany({
          where: { userId: account.id, organisationId: invitation.organisationId },
        });
        await tx.userScope.createMany({
          data: invitation.scopes.map((s) => ({
            userId: account.id,
            organisationId: invitation.organisationId,
            scopeType: s.scopeType,
            scopeId: s.scopeId,
            grantedBy: invitation.invitedBy,
          })),
          skipDuplicates: true,
        });
      }

      // Add Site invitations grant operational access for every site on the invite.
      // A view-only admin's sites only limit what they can see; they never operate a site.
      const siteIds = new Set<number>();
      if (invitation.siteAdminForSiteId) siteIds.add(invitation.siteAdminForSiteId);
      if (!isViewOnlyRole(invitation.enterpriseRole)) {
        for (const scope of invitation.scopes) {
          if (scope.scopeType === ScopeType.SITE && scope.scopeId != null) {
            siteIds.add(scope.scopeId);
          }
        }
      }
      for (const siteId of siteIds) {
        await tx.siteAccess.upsert({
          where: {
            userId_siteId: {
              userId: account.id,
              siteId,
            },
          },
          create: {
            userId: account.id,
            siteId,
            organisationId: invitation.organisationId,
            siteRole:
              invitation.enterpriseRole === EnterpriseRole.SITE_USER
                ? SiteRole.STAFF
                : SiteRole.SITE_ADMIN,
            grantedBy: invitation.invitedBy,
          },
          update:
            invitation.enterpriseRole === EnterpriseRole.SITE_USER
              ? {}
              : { siteRole: SiteRole.SITE_ADMIN },
        });
      }

      await tx.enterpriseInvitation.update({
        where: { id: invitation.id },
        data: {
          status: InvitationStatus.ACCEPTED,
          acceptedAt: now,
          acceptedUserId: account.id,
        },
      });

      await tx.enterpriseProfile.updateMany({
        where: {
          organisationId: invitation.organisationId,
          accountStatus: EnterpriseAccountStatus.PENDING,
        },
        data: { accountStatus: EnterpriseAccountStatus.ACTIVE },
      });

      return account;
    });

    await this.audit.record(
      {
        userId: user.id,
        name: `${user.firstName} ${user.lastName}`.trim(),
        email: user.email,
      },
      {
        organisationId: invitation.organisationId,
        area: AuditArea.AUTH,
        action: 'user.activated',
        entityType: 'User',
        entityId: user.id,
        entityLabel: user.email,
        newValue: { role: invitation.enterpriseRole, termsVersion: TERMS_VERSION },
        summary: `${user.firstName} ${user.lastName} activated their account`,
      },
    );

    this.logger.log(
      `invitation accepted: id=${invitation.id} user=${user.id} org=${invitation.organisationId}`,
    );

    return {
      message: 'Account activated. You can now sign in.',
      userId: user.id,
      email: user.email,
      enterprise: invitation.organisation.name,
      role: roleLabel(invitation.enterpriseRole),
    };
  }

  // ─── Reading ───────────────────────────────────────────────────────────────

  /** Pending invitations for a user listing, keyed by lowercase email. */
  async pendingByEmail(
    organisationId: number,
  ): Promise<Map<string, { id: number; sentAt: Date; expiresAt: Date }>> {
    const rows = await this.prisma.enterpriseInvitation.findMany({
      where: { organisationId, status: InvitationStatus.PENDING },
      select: { id: true, email: true, sentAt: true, expiresAt: true },
    });
    return new Map(rows.map((r) => [r.email, r]));
  }

  /** Marks lapsed invitations expired. Called by the daily enterprise cron. */
  async expireLapsedInvitations(): Promise<number> {
    const { count } = await this.prisma.enterpriseInvitation.updateMany({
      where: { status: InvitationStatus.PENDING, expiresAt: { lte: new Date() } },
      data: { status: InvitationStatus.EXPIRED },
    });
    if (count) this.logger.log(`expired ${count} lapsed invitation(s)`);
    return count;
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  /**
   * The raw token never touches the database — only its hash — so a database
   * leak cannot be replayed into account takeovers.
   */
  private mintToken(): { token: string; tokenHash: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, tokenHash: this.hash(token) };
  }

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private async findByToken(token: string) {
    const invitation = await this.prisma.enterpriseInvitation.findUnique({
      where: { tokenHash: this.hash(token) },
      include: {
        scopes: { select: { scopeType: true, scopeId: true } },
        organisation: { select: { name: true } },
        inviter: { select: { firstName: true, lastName: true } },
      },
    });
    if (!invitation) {
      throw new NotFoundException({
        error: ENTERPRISE_ERROR.INVITATION_INVALID,
        message: 'That invitation link is not valid.',
      });
    }
    return invitation;
  }

  private async sendInviteEmail(
    invitationId: number,
    token: string,
    meta: {
      email: string;
      firstName: string;
      role: EnterpriseRole;
      organisationName: string;
      expiresAt: Date;
    },
  ): Promise<void> {
    // Invite links must open the Enterprise website, not the API host.
    // APP_URL stays the API (billing/webhooks). FRONTEND_URL is this portal.
    const frontendUrl = this.config.get<string>('FRONTEND_URL');
    const appUrl = frontendUrl || this.config.get<string>('APP_URL', 'http://localhost:3000');
    const link = `${appUrl.replace(/\/$/, '')}/activate?token=${token}`;

    const invitation = await this.prisma.enterpriseInvitation.findUnique({
      where: { id: invitationId },
      include: {
        inviter: { select: { firstName: true, lastName: true } },
        scopes: { select: { scopeType: true, scopeId: true } },
      },
    });
    const invitedByName = this.personName(invitation?.inviter);
    const siteName = invitation
      ? await this.resolveSiteName(invitation)
      : undefined;

    await this.email.sendEnterpriseInvite({
      to: meta.email,
      name: meta.firstName,
      enterpriseName: meta.organisationName,
      role: roleLabel(meta.role),
      activationUrl: link,
      expiresInHours: INVITATION_TTL_HOURS,
      invitedByName: invitedByName || undefined,
      siteName,
      siteUser: meta.role === EnterpriseRole.SITE_USER,
    });
  }

  private personName(
    user?: { firstName?: string | null; lastName?: string | null } | null,
  ): string {
    return `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.replace(/\s+/g, ' ').trim();
  }

  private async resolveSiteName(input: {
    siteAdminForSiteId?: number | null;
    enterpriseRole: EnterpriseRole;
    scopes?: Array<{ scopeType: ScopeType; scopeId: number | null }>;
  }): Promise<string | undefined> {
    const fromField = input.siteAdminForSiteId ?? null;
    const fromScope =
      input.scopes?.find((scope) => scope.scopeType === ScopeType.SITE && scope.scopeId != null)
        ?.scopeId ?? null;
    const siteId = fromField ?? fromScope;
    const isSiteRole =
      input.enterpriseRole === EnterpriseRole.SITE_ADMIN ||
      input.enterpriseRole === EnterpriseRole.SITE_USER;
    if (!siteId || (!isSiteRole && !fromField)) return undefined;

    const site = await this.prisma.site.findUnique({
      where: { id: siteId },
      select: { name: true, organisationName: true },
    });
    const name = site?.name?.trim() || site?.organisationName?.trim();
    return name || undefined;
  }

}

/** Kept for callers that need the Prisma payload shape. */
export type InvitationWithScopes = Prisma.EnterpriseInvitationGetPayload<{
  include: { scopes: true; organisation: { select: { name: true } } };
}>;
