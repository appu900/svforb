import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  ConsolidatedCollectionStatus, ConsolidatedCollectorMode, ConsolidatedScheduleStatus, Prisma,
  ConsolidatedSiteInvitationStatus,
} from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { Jwtpayload } from '../../auth/interface/jwt.interface';
import { formatWindowRange, localDateAt } from '../../connections/connection.schedule';
import { CONSOLIDATED_HORIZON_DAYS, plural, shortDate } from '../consolidated.constants';
import { CreateScheduleDto, EndScheduleDto, UpdateScheduleDto } from '../dto/schedule.dto';
import { ConsolidatedAccessService } from './consolidated-access.service';
import {
  AuditActor, CONSOLIDATED_ACTION, ConsolidatedAuditService, RequestContext, SYSTEM_ACTOR,
} from './consolidated-audit.service';
import { ConsolidatedNotifierService } from './consolidated-notifier.service';
import { ConsolidatedPreferredService, sameList } from './consolidated-preferred.service';
import { deriveOfferStage, describeChange, listByAt, seriesEditApplies } from './consolidated-preferred';
import { PreferredOutbox } from './preferred-outbox';
import {
  NormalisedSchedule, assertTodayListByAhead, occurrenceDates, resolveOccurrence, toLocalDate, validateScheduleInput,
} from './consolidated-schedule';

const RECURRENCE_WORDS: Record<string, string> = {
  DAILY: 'daily',
  WEEKLY: 'weekly',
  SELECTED_WEEKDAYS: 'regular',
  CUSTOM_DATES: '',
};

/** "Scheduled one pickup for 4 Dec." / "Scheduled weekly pickups from 4 Dec (3 set up so far)." */
function scheduledSummary(recurrence: string, startDate: Date, groupName: string, created: number): string {
  const from = shortDate(new Date(startDate));
  if (recurrence === 'ONE_OFF') return `Scheduled one pickup for ${from} ("${groupName}").`;
  const kind = RECURRENCE_WORDS[recurrence] ?? '';
  const soFar = created ? ` (${plural(created, 'pickup')} set up so far)` : '';
  return `Scheduled ${kind ? `${kind} ` : ''}pickups from ${from} ("${groupName}")${soFar}.`;
}

const DAY_MS = 86_400_000;

type Db = PrismaService | Prisma.TransactionClient;

/**
 * Schedules, and the occurrences they materialise.
 *
 * Collections are real rows rather than computed on the fly, because each one
 * accumulates its own contributions, receipts and status. The sweep keeps a
 * rolling horizon ahead of today (A4).
 */
@Injectable()
export class ConsolidatedScheduleService {
  private readonly logger = new Logger(ConsolidatedScheduleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ConsolidatedAccessService,
    private readonly audit: ConsolidatedAuditService,
    private readonly notifier: ConsolidatedNotifierService,
    private readonly preferred: ConsolidatedPreferredService,
  ) {}

  // ─── Create ────────────────────────────────────────────────────────────────

  async create(caller: Jwtpayload, groupId: number, dto: CreateScheduleDto, req?: RequestContext) {
    const group = await this.access.assertManager(caller, groupId);

    const point = await this.prisma.consolidatedCollectionPoint.findFirst({
      where: { id: dto.collectionPointId, groupId, isActive: true },
    });
    if (!point) throw new NotFoundException('Collection point not found in this group.');

    // Invited sites take part only once they have accepted (Canva CM1).
    const activeSiteIds = acceptedSiteIds(group.sites);
    const participating = this.resolveParticipants(dto.participatingSiteIds, activeSiteIds);

    const normalised = validateScheduleInput({
      timezone: group.timezone,
      recurrence: dto.recurrence,
      startDate: new Date(dto.startDate),
      endDate: dto.endDate ? new Date(dto.endDate) : null,
      daysOfWeek: dto.daysOfWeek,
      customDates: dto.customDates?.map((d) => new Date(d)),
      opensDaysBefore: dto.opensDaysBefore,
      submissionsCloseTime: dto.submissionsCloseTime,
      handoverStartTime: dto.handoverStartTime,
      handoverEndTime: dto.handoverEndTime,
      pickupStartTime: dto.pickupStartTime,
      pickupEndTime: dto.pickupEndTime,
    });
    assertTodayListByAhead(normalised);

    // Preferred charities (SPEC §9.2): BR1–BR3, checked for this point before anything is written.
    const collectorMode = dto.collectorMode ?? ConsolidatedCollectorMode.ANY_NEARBY;
    const chosen = await this.preferred.validateSelection(
      { lat: point.lat, lng: point.lng }, collectorMode, dto.preferredCharitySiteIds,
    );
    const remember = this.preferred.rememberUpdate(collectorMode, dto.preferredCharitySiteIds, dto.rememberForGroup);

    const actor = await this.audit.actorFrom(caller, req);
    const outbox = new PreferredOutbox();

    const result = await this.prisma.$transaction(async (tx) => {
      const schedule = await tx.consolidatedSchedule.create({
        data: {
          groupId,
          collectionPointId: point.id,
          method: dto.method,
          recurrence: normalised.recurrence,
          timezone: normalised.timezone,
          startDate: normalised.startDate,
          endDate: normalised.endDate,
          daysOfWeek: normalised.daysOfWeek,
          customDates: normalised.customDates,
          opensDaysBefore: normalised.opensDaysBefore,
          submissionsCloseMinutes: normalised.submissionsCloseMinutes,
          handoverStartMinutes: normalised.handoverStartMinutes,
          handoverEndMinutes: normalised.handoverEndMinutes,
          pickupStartMinutes: normalised.pickupStartMinutes,
          pickupEndMinutes: normalised.pickupEndMinutes,
          contactName: dto.contactName,
          contactPhone: dto.contactPhone,
          instructions: dto.instructions,
          suitabilityNotes: dto.suitabilityNotes,
          participatingSiteIds: participating,
          createdByUserId: caller.sub,
          collectorMode,
          preferredCharitySiteIds: chosen.map((c) => c.siteId),
        },
      });

      // BR12: remember (or forget) the list on the group.
      if (remember) await tx.consolidatedGroup.update({ where: { id: groupId }, data: remember });

      // BR4: invitations are created in this same transaction, with the collections.
      const created = await this.generate(tx, schedule.id, new Date(), outbox, actor);

      await this.audit.log(tx, actor, {
        organisationId: group.organisationId,
        action: CONSOLIDATED_ACTION.SCHEDULE_CREATED,
        entityType: 'ConsolidatedSchedule',
        entityId: schedule.id,
        entityLabel: group.name,
        newValue: {
          recurrence: schedule.recurrence,
          startDate: schedule.startDate,
          participatingSiteIds: participating,
        },
        summary: scheduledSummary(schedule.recurrence, schedule.startDate, group.name, created),
      });

      return { schedule, collectionsCreated: created };
    });

    // Tell the participating sites now, not only when listing opens on the day: they
    // can list as soon as it is scheduled. Just the next date, not every recurrence.
    const next = await this.prisma.consolidatedCollection.findFirst({
      where: {
        scheduleId: result.schedule.id,
        status: { in: [ConsolidatedCollectionStatus.SCHEDULED, ConsolidatedCollectionStatus.OPEN] },
      },
      orderBy: { scheduledDate: 'asc' },
      select: { id: true },
    });
    if (next) await this.notifier.collectionsScheduled([next.id]).catch(() => undefined);
    // After commit: the invitations exist for certain before anyone is told (AC4).
    await outbox.flush(this.logger);
    return result;
  }

  // ─── Generation ────────────────────────────────────────────────────────────

  /**
   * Materialises occurrences up to the horizon.
   *
   * Idempotent on two counts: existing dates are skipped, and the unique index
   * on (scheduleId, scheduledDate) stops a concurrent sweep duplicating a row.
   */
  async generate(
    db: Db,
    scheduleId: number,
    now: Date = new Date(),
    outbox: PreferredOutbox = new PreferredOutbox(),
    actor: AuditActor = SYSTEM_ACTOR,
  ): Promise<number> {
    const schedule = await db.consolidatedSchedule.findUnique({
      where: { id: scheduleId },
      include: { group: { select: { organisationId: true } } },
    });
    if (!schedule || schedule.status !== ConsolidatedScheduleStatus.ACTIVE) return 0;

    const today = localDateAt(schedule.timezone, now);
    const horizonEnd = new Date(today.getTime() + CONSOLIDATED_HORIZON_DAYS * DAY_MS);

    const dates = occurrenceDates(
      {
        recurrence: schedule.recurrence,
        startDate: toLocalDate(schedule.startDate),
        endDate: schedule.endDate ? toLocalDate(schedule.endDate) : null,
        daysOfWeek: schedule.daysOfWeek,
        customDates: schedule.customDates.map(toLocalDate),
      },
      today,
      horizonEnd,
    );
    if (dates.length === 0) {
      await this.markGenerated(db, scheduleId, horizonEnd);
      return 0;
    }

    const existing = await db.consolidatedCollection.findMany({
      where: { scheduleId, scheduledDate: { in: dates } },
      select: { scheduledDate: true },
    });
    const have = new Set(existing.map((e) => e.scheduledDate.getTime()));
    const missing = dates.filter((d) => !have.has(d.getTime()));
    if (missing.length === 0) {
      await this.markGenerated(db, scheduleId, horizonEnd);
      return 0;
    }

    const point = await db.consolidatedCollectionPoint.findUnique({
      where: { id: schedule.collectionPointId },
    });
    if (!point) return 0;

    const windowFor = (date: Date) =>
      resolveOccurrence(schedule as unknown as NormalisedSchedule, date);

    const result = await db.consolidatedCollection.createMany({
      data: missing.map((date) => {
        const w = windowFor(date);
        return {
          organisationId: schedule.group.organisationId,
          groupId: schedule.groupId,
          scheduleId: schedule.id,
          collectionPointId: point.id,
          // Snapshot: editing the point later must not rewrite history.
          pointName: point.name,
          pointAddress: point.address,
          pointPostcode: point.postcode,
          pointLat: point.lat,
          pointLng: point.lng,
          pointDirections: point.directions,
          method: schedule.method,
          status:
            w.opensAt <= now
              ? ConsolidatedCollectionStatus.OPEN
              : ConsolidatedCollectionStatus.SCHEDULED,
          openedAt: w.opensAt <= now ? now : null,
          timezone: schedule.timezone,
          scheduledDate: date,
          opensAt: w.opensAt,
          submissionsCloseAt: w.submissionsCloseAt,
          handoverStartAt: w.handoverStartAt,
          handoverEndAt: w.handoverEndAt,
          pickupStartAt: w.pickupStartAt,
          pickupEndAt: w.pickupEndAt,
          contactName: schedule.contactName,
          contactPhone: schedule.contactPhone,
          instructions: schedule.instructions,
          suitabilityNotes: schedule.suitabilityNotes,
          participatingSiteIds: schedule.participatingSiteIds,
          // Preferred charities: each date gets its own invitations (BR4, AC12).
          collectorMode: schedule.collectorMode,
          preferredCharitySiteIds:
            schedule.collectorMode === ConsolidatedCollectorMode.PREFERRED_FIRST
              ? schedule.preferredCharitySiteIds
              : [],
        };
      }),
      skipDuplicates: true,
    });

    if (schedule.collectorMode === ConsolidatedCollectorMode.PREFERRED_FIRST && result.count > 0) {
      // Only rows nobody has invited for yet, so a concurrent sweep cannot double up.
      const fresh = await db.consolidatedCollection.findMany({
        where: { scheduleId, scheduledDate: { in: missing }, preferredStatus: null },
        select: { id: true },
      });
      await this.preferred.inviteForNewCollections(
        db as Prisma.TransactionClient, fresh.map((c) => c.id), outbox, actor, now,
      );
    }

    await this.markGenerated(db, scheduleId, horizonEnd);
    return result.count;
  }

  private markGenerated(db: Db, scheduleId: number, until: Date) {
    return db.consolidatedSchedule.update({
      where: { id: scheduleId },
      data: { generatedUntil: until },
    });
  }

  // ─── Update ────────────────────────────────────────────────────────────────

  /**
   * Edits the series. Only occurrences that have not opened and have not been
   * edited individually are rewritten — a detached occurrence is deliberately
   * left alone (A4).
   */
  async update(caller: Jwtpayload, scheduleId: number, dto: UpdateScheduleDto, req?: RequestContext) {
    const existing = await this.prisma.consolidatedSchedule.findUnique({
      where: { id: scheduleId },
      include: { group: true },
    });
    if (!existing) throw new NotFoundException('Schedule not found.');
    const group = await this.access.assertManager(caller, existing.groupId);

    const pointId = dto.collectionPointId ?? existing.collectionPointId;
    const point = await this.prisma.consolidatedCollectionPoint.findFirst({
      where: { id: pointId, groupId: existing.groupId, isActive: true },
    });
    if (!point) throw new NotFoundException('Collection point not found in this group.');

    const time = (next: string | undefined, current: number) =>
      next ?? `${String(Math.floor(current / 60)).padStart(2, '0')}:${String(current % 60).padStart(2, '0')}`;

    const normalised = validateScheduleInput(
      {
        timezone: group.timezone,
        recurrence: dto.recurrence ?? existing.recurrence,
        startDate: dto.startDate ? new Date(dto.startDate) : existing.startDate,
        endDate: dto.endDate ? new Date(dto.endDate) : existing.endDate,
        daysOfWeek: dto.daysOfWeek ?? existing.daysOfWeek,
        customDates: dto.customDates?.map((d) => new Date(d)) ?? existing.customDates,
        opensDaysBefore: dto.opensDaysBefore ?? existing.opensDaysBefore,
        submissionsCloseTime: time(dto.submissionsCloseTime, existing.submissionsCloseMinutes),
        handoverStartTime: time(dto.handoverStartTime, existing.handoverStartMinutes),
        handoverEndTime: time(dto.handoverEndTime, existing.handoverEndMinutes),
        pickupStartTime: time(dto.pickupStartTime, existing.pickupStartMinutes),
        pickupEndTime: time(dto.pickupEndTime, existing.pickupEndMinutes),
      },
      // The start date is already in the past for a running series; validating
      // against it rather than today keeps an edit from being rejected for it.
      existing.startDate < new Date() ? existing.startDate : new Date(),
    );

    const participating = this.resolveParticipants(
      dto.participatingSiteIds ?? existing.participatingSiteIds,
      acceptedSiteIds(group.sites),
    );

    // Preferred charities (SPEC §9.2, §6.4 series edits).
    const location = { lat: point.lat, lng: point.lng };
    const targetMode = dto.collectorMode ?? existing.collectorMode;
    const newChoice =
      (dto.collectorMode !== undefined && dto.collectorMode !== existing.collectorMode) ||
      (dto.preferredCharitySiteIds !== undefined &&
        !sameList(dto.preferredCharitySiteIds, existing.preferredCharitySiteIds));
    let targetList: number[] = [];
    if (targetMode === ConsolidatedCollectorMode.PREFERRED_FIRST) {
      const requested = dto.preferredCharitySiteIds ?? existing.preferredCharitySiteIds;
      targetList = newChoice
        ? (await this.preferred.validateSelection(location, targetMode, requested)).map((c) => c.siteId)
        // Unchanged list at a new point: keep the ones still in range (BR10 re-check).
        : await this.preferred.eligibleSubset(location, requested);
    }
    const remember = this.preferred.rememberUpdate(targetMode, targetList, dto.rememberForGroup);
    const whatChanged = describeChange({
      pickupWindow:
        normalised.pickupStartMinutes !== existing.pickupStartMinutes ||
        normalised.pickupEndMinutes !== existing.pickupEndMinutes
          ? formatWindowRange(normalised.pickupStartMinutes, normalised.pickupEndMinutes)
          : null,
      pointName: point.id !== existing.collectionPointId ? point.name : null,
    });

    const actor = await this.audit.actorFrom(caller, req);
    const outbox = new PreferredOutbox();

    const result = await this.prisma.$transaction(async (tx) => {
      if (remember) await tx.consolidatedGroup.update({ where: { id: existing.groupId }, data: remember });

      const schedule = await tx.consolidatedSchedule.update({
        where: { id: scheduleId },
        data: {
          collectionPointId: point.id,
          method: dto.method ?? existing.method,
          recurrence: normalised.recurrence,
          startDate: normalised.startDate,
          endDate: normalised.endDate,
          daysOfWeek: normalised.daysOfWeek,
          customDates: normalised.customDates,
          opensDaysBefore: normalised.opensDaysBefore,
          submissionsCloseMinutes: normalised.submissionsCloseMinutes,
          handoverStartMinutes: normalised.handoverStartMinutes,
          handoverEndMinutes: normalised.handoverEndMinutes,
          pickupStartMinutes: normalised.pickupStartMinutes,
          pickupEndMinutes: normalised.pickupEndMinutes,
          contactName: dto.contactName ?? existing.contactName,
          contactPhone: dto.contactPhone ?? existing.contactPhone,
          instructions: dto.instructions ?? existing.instructions,
          suitabilityNotes: dto.suitabilityNotes ?? existing.suitabilityNotes,
          participatingSiteIds: participating,
          collectorMode: targetMode,
          preferredCharitySiteIds: targetList,
          // Re-generation re-fills the horizon under the new rule.
          generatedUntil: null,
        },
      });

      const now = new Date();
      const future = await tx.consolidatedCollection.findMany({
        where: {
          scheduleId,
          isDetached: false,
          status: { in: [ConsolidatedCollectionStatus.SCHEDULED, ConsolidatedCollectionStatus.OPEN] },
          scheduledDate: { gte: localDateAt(group.timezone, now) },
        },
        select: {
          id: true, scheduledDate: true, status: true, collectionPointId: true,
          pickupStartAt: true, pickupEndAt: true, reopenedUntil: true, submissionsCloseAt: true,
          collectorMode: true, preferredStatus: true, masterListingId: true, exclusiveReleasedAt: true,
          _count: { select: { contributions: true, charityInvitations: true } },
        },
      });
      const cancelledIds: number[] = [];

      const stillValid = new Set(
        occurrenceDates(normalised, localDateAt(group.timezone, now),
          new Date(localDateAt(group.timezone, now).getTime() + CONSOLIDATED_HORIZON_DAYS * DAY_MS))
          .map((d) => d.getTime()),
      );

      for (const row of future) {
        if (stillValid.has(row.scheduledDate.getTime())) {
          const w = resolveOccurrence(normalised, row.scheduledDate);
          await tx.consolidatedCollection.update({
            where: { id: row.id },
            data: {
              collectionPointId: point.id,
              pointName: point.name,
              pointAddress: point.address,
              pointPostcode: point.postcode,
              pointLat: point.lat,
              pointLng: point.lng,
              pointDirections: point.directions,
              method: schedule.method,
              opensAt: w.opensAt,
              submissionsCloseAt: w.submissionsCloseAt,
              handoverStartAt: w.handoverStartAt,
              handoverEndAt: w.handoverEndAt,
              pickupStartAt: w.pickupStartAt,
              pickupEndAt: w.pickupEndAt,
              contactName: schedule.contactName,
              contactPhone: schedule.contactPhone,
              instructions: schedule.instructions,
              suitabilityNotes: schedule.suitabilityNotes,
              participatingSiteIds: participating,
            },
          });

          // SPEC §6.4: the series change reaches occurrences still ANY_NEARBY
          // (list-by ahead), WAITING or ACCEPTED. BR10 reissues on a time or point change.
          const detailsChanged =
            row.collectionPointId !== point.id ||
            row.pickupStartAt.getTime() !== w.pickupStartAt.getTime() ||
            row.pickupEndAt.getTime() !== w.pickupEndAt.getTime();
          const stage = deriveOfferStage(row);
          const listByPassed = listByAt({ reopenedUntil: row.reopenedUntil, submissionsCloseAt: w.submissionsCloseAt }) <= now;
          const touchesPreferred =
            newChoice ||
            (detailsChanged && row.collectorMode === ConsolidatedCollectorMode.PREFERRED_FIRST) ||
            (row.collectorMode !== targetMode);
          if (touchesPreferred && seriesEditApplies(stage, listByPassed)) {
            await this.preferred.applyEdit(tx, row.id, {
              // An unchanged choice is re-checked per occurrence, so dropped
              // charities are reported to the host (BR10).
              mode: newChoice ? targetMode : undefined,
              siteIds: newChoice && targetMode === ConsolidatedCollectorMode.PREFERRED_FIRST ? targetList : undefined,
              detailsChanged,
              whatChanged,
              point: location,
            }, outbox, actor, now);
          }
          continue;
        }

        // No longer part of the series. Empty ones are removed outright; ones
        // sites have already acted on — or charities were asked about — are
        // cancelled so the history survives and the charities can be told.
        if (row._count.contributions === 0 && row._count.charityInvitations === 0) {
          await tx.consolidatedCollection.delete({ where: { id: row.id } });
        } else {
          cancelledIds.push(row.id);
          await tx.consolidatedCollection.update({
            where: { id: row.id },
            data: {
              status: ConsolidatedCollectionStatus.CANCELLED,
              cancelledAt: now,
              cancelledByUserId: caller.sub,
              cancelReason: 'Schedule changed',
            },
          });
        }
      }

      await this.preferred.closeForCancellation(tx, cancelledIds, outbox, actor, now);
      const created = await this.generate(tx, scheduleId, now, outbox, actor);

      await this.audit.log(tx, actor, {
        organisationId: group.organisationId,
        action: CONSOLIDATED_ACTION.SCHEDULE_UPDATED,
        entityType: 'ConsolidatedSchedule',
        entityId: scheduleId,
        entityLabel: group.name,
        previousValue: {
          recurrence: existing.recurrence,
          pickupStartMinutes: existing.pickupStartMinutes,
        },
        newValue: {
          recurrence: schedule.recurrence,
          pickupStartMinutes: schedule.pickupStartMinutes,
        },
        summary: `Updated the collection schedule for "${group.name}".`,
      });

      return { schedule, collectionsCreated: created };
    });
    await outbox.flush(this.logger);
    return result;
  }

  // ─── End ───────────────────────────────────────────────────────────────────

  async end(caller: Jwtpayload, scheduleId: number, dto: EndScheduleDto, req?: RequestContext) {
    const existing = await this.prisma.consolidatedSchedule.findUnique({
      where: { id: scheduleId },
      include: { group: true },
    });
    if (!existing) throw new NotFoundException('Schedule not found.');
    const group = await this.access.assertManager(caller, existing.groupId);

    const from = toLocalDate(new Date(dto.fromDate));
    if (Number.isNaN(from.getTime())) throw new BadRequestException('Invalid date.');

    const actor = await this.audit.actorFrom(caller, req);
    const now = new Date();
    const outbox = new PreferredOutbox();

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.consolidatedSchedule.update({
        where: { id: scheduleId },
        data: {
          status: ConsolidatedScheduleStatus.ENDED,
          endDate: new Date(from.getTime() - DAY_MS),
        },
      });

      const ending = {
        scheduleId,
        scheduledDate: { gte: from },
        status: { in: [ConsolidatedCollectionStatus.SCHEDULED, ConsolidatedCollectionStatus.OPEN] },
      };
      const endingIds = (await tx.consolidatedCollection.findMany({ where: ending, select: { id: true } }))
        .map((c) => c.id);
      const cancelled = await tx.consolidatedCollection.updateMany({
        where: { id: { in: endingIds } },
        data: {
          status: ConsolidatedCollectionStatus.CANCELLED,
          cancelledAt: now,
          cancelledByUserId: caller.sub,
          cancelReason: 'Schedule ended',
        },
      });

      await this.audit.log(tx, actor, {
        organisationId: group.organisationId,
        action: CONSOLIDATED_ACTION.SCHEDULE_ENDED,
        entityType: 'ConsolidatedSchedule',
        entityId: scheduleId,
        entityLabel: group.name,
        summary:
          `Ended the collection schedule for "${group.name}". ` +
          `${cancelled.count} upcoming collection(s) cancelled.`,
      });

      // §8: invited and accepted charities are told the collection is off.
      await this.preferred.closeForCancellation(tx, endingIds, outbox, actor, now);

      return { ended: true, cancelledCollections: cancelled.count };
    });
    await outbox.flush(this.logger);
    return result;
  }

  // ─── Read ──────────────────────────────────────────────────────────────────

  async listForGroup(caller: Jwtpayload, groupId: number) {
    await this.access.assertReceiver(caller, groupId);
    return this.prisma.consolidatedSchedule.findMany({
      where: { groupId },
      orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
    });
  }

  // ─── Helpers ───────────────────────────────────────────────────────────────

  /** Empty means every active site in the group (SPEC §7.3). */
  private resolveParticipants(requested: number[] | undefined, activeSiteIds: number[]): number[] {
    if (activeSiteIds.length === 0) {
      throw new BadRequestException(
        'No site has accepted this group yet. Sites can take part once they accept their invitation.',
      );
    }
    if (!requested || requested.length === 0) return activeSiteIds;

    const active = new Set(activeSiteIds);
    const outside = requested.filter((id) => !active.has(id));
    if (outside.length > 0) {
      throw new BadRequestException(
        `Site ${outside[0]} is not taking part in this group — it may not have accepted its invitation yet.`,
      );
    }
    return [...new Set(requested)];
  }
}

/** Sites still in the group that have accepted their invitation. */
function acceptedSiteIds(sites: { siteId: number; invitationStatus: ConsolidatedSiteInvitationStatus }[]): number[] {
  return sites
    .filter((s) => s.invitationStatus === ConsolidatedSiteInvitationStatus.ACCEPTED)
    .map((s) => s.siteId);
}
