import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import * as nodemailer from 'nodemailer';
import Mail from 'nodemailer/lib/mailer';

const LOGO_CID = 'saveful-logo@saveful';

export type StaffInviteOrgKind = 'charity' | 'business' | 'farmer';

@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private readonly transporter: nodemailer.Transporter;
  private readonly from: string;
  private readonly logoPath: string | null;
  private readonly hostedLogoUrl: string;

  constructor(private readonly config: ConfigService) {
    this.from = this.config.get<string>('FROM_EMAIL', 'noreply@example.com');

    const explicitLogo = this.config.get<string>('EMAIL_LOGO_URL')?.trim();
    const frontendUrl = this.config
      .get<string>('FRONTEND_URL')
      ?.trim()
      .replace(/\/$/, '');
    this.hostedLogoUrl =
      explicitLogo || (frontendUrl ? `${frontendUrl}/logo.png` : '');

    this.logoPath = [
      path.join(__dirname, '..', 'assets', 'logo.png'),
      path.join(process.cwd(), 'public', 'logo.png'),
    ].find((candidate) => fs.existsSync(candidate)) ?? null;

    this.transporter = nodemailer.createTransport({
      host: this.config.get<string>('SMTP_HOST'),
      port: this.config.get<number>('SMTP_PORT', 587),
      secure: this.config.get<string>('SMTP_SECURE') === 'true',
      auth: {
        user: this.config.get<string>('SMTP_USER'),
        pass: this.config.get<string>('SMTP_PASS'),
      },
    });
  }

  /**
   * Gmail and most webmail clients block data-URI images. Prefer an inline CID
   * attachment (works without a public fetch). Fall back to a hosted HTTPS URL.
   */
  private logoMarkup(maxWidth = 180): string {
    const src = this.logoPath
      ? `cid:${LOGO_CID}`
      : this.hostedLogoUrl;
    if (!src) return '';
    return `<div style="text-align:center;margin-bottom:24px;"><img src="${src}" alt="Saveful for Business" width="${maxWidth}" style="max-width:${maxWidth}px;height:auto;border:0;display:block;margin:0 auto;" /></div>`;
  }

  private logoAttachments(): Mail.Attachment[] {
    if (!this.logoPath) return [];
    return [
      {
        filename: 'logo.png',
        path: this.logoPath,
        cid: LOGO_CID,
        contentDisposition: 'inline',
        contentType: 'image/png',
      },
    ];
  }

  async sendMail(options: Mail.Options): Promise<void> {
    try {
      await this.transporter.sendMail({
        from: this.from,
        ...options,
        attachments: [...this.logoAttachments(), ...(options.attachments ?? [])],
      });
      this.logger.log(`Email sent to ${String(options.to)}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to send email to ${String(options.to)}: ${message}`);
      throw error;
    }
  }

  async sendOtp(to: string, otp: string, name?: string): Promise<void> {
  await this.sendMail({
  to,
  subject: 'Your verification code',
  text: `Your OTP is ${otp}. It expires in 10 minutes.`,
  html: `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:20px;color:#333;">
      ${this.logoMarkup(180)}

      <p>${name ? `Hi ${name},` : 'Hi,'}</p>

      <p>Thanks for signing up to Saveful for Business. Please use the verification code below to complete your sign-in on the app:</p>

      <div style="font-size:28px;font-weight:bold;letter-spacing:6px;
                  background:#f6f6f6;padding:16px;text-align:center;
                  border-radius:6px;margin:20px 0;">
        ${otp}
      </div>

      <p style="margin:0;">This code will expire in 10 minutes.</p>

      <p style="margin-top:20px;font-size:12px;color:#777;">
        If you didn’t request this, you can ignore this email.
      </p>

      <hr style="margin:20px 0;border:none;border-top:1px solid #eee;" />

      <p style="font-size:12px;color:#999;">
        Saveful • Secure Authentication Service
      </p>

    </div>
  `,
});
  }

  async sendWelcome(to: string, name: string): Promise<void> {
    await this.sendMail({
      to,
      subject: `Welcome, ${name}!`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
          <h2 style="color:#333;">Welcome aboard, ${name}!</h2>
          <p>Your account has been successfully created.</p>
          <p>You can now log in and start using our platform.</p>
          <p style="color:#888;font-size:13px;">If you have any questions, feel free to reach out to our support team.</p>
        </div>
      `,
    });
  }

  async sendStaffInvite(
    to: string,
    name: string,
    email: string,
    password: string,
    siteName: string,
    role: string,
    orgKind?: StaffInviteOrgKind,
  ): Promise<void> {
    const isDriver = role.trim().toLowerCase() === 'driver';
    const appStoreUrl = isDriver
      ? 'https://apps.apple.com/us/app/saveful-for-business-driver/id6824013311'
      : 'https://apps.apple.com/in/app/saveful-for-business/id6805761562';
    const playStoreUrl = isDriver
      ? 'https://play.google.com/store/apps/details?id=com.saveful.driver.app'
      : 'https://play.google.com/store/apps/details?id=com.saveful.business.app';
    const businessUrl = 'https://www.saveful.com/business';
    const appName = isDriver ? 'Saveful for Business Driver' : 'Saveful for Business';

    const addedLine = isDriver
      ? `<strong>${siteName}</strong> has added you as a driver on their Saveful for Business team. Your account is ready.`
      : `<strong>${siteName}</strong> has added you to their Saveful for Business team. Your account is ready.`;

    const aboutLine =
      orgKind === 'charity'
        ? 'Saveful for Business connects your charity with local businesses offering surplus food, helping your team find and collect food for the people you support — all in one place. It’s free for charities to use.'
        : orgKind === 'farmer'
          ? 'Saveful for Business connects your farm with local businesses offering surplus food that isn’t fit for people — ideal for livestock feed and other agricultural re-use — all in one place.'
          : orgKind === 'business'
            ? 'Saveful for Business helps your business list surplus food for local charities and farmers to collect, and shows the impact you’re making — all in one place.'
            : 'Saveful for Business helps organisations recover more surplus food, connect with recovery partners and measure their environmental and social impact.';

    const logInHelp = isDriver
      ? 'Your account has already been created. On the welcome screen, tap <strong>Log in</strong>.'
      : 'Your account has already been created. On the welcome screen, tap <strong>Log in</strong>. <strong>Do not tap Create an Account.</strong>';

    const changePasswordPath = isDriver
      ? 'Profile &rarr; Change Password'
      : 'Account &rarr; Personal Details &rarr; Change Password';

    const stepTitle = 'margin:0 0 6px;font-weight:700;color:#1a1a1a;';

    const storeButtons = `
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto 28px;border-collapse:collapse;">
            <tr>
              <td valign="middle" height="48" style="height:48px;padding:0 5px;vertical-align:middle;">
                <a href="${appStoreUrl}"
                   style="display:block;box-sizing:border-box;width:156px;height:48px;background:#000000;
                          color:#ffffff;text-decoration:none;border-radius:8px;text-align:center;">
                  <span style="display:block;padding:7px 10px 0;font-size:9px;line-height:1;letter-spacing:0.2px;">Download on the</span>
                  <span style="display:block;padding:3px 10px 0;font-size:16px;line-height:1.1;font-weight:600;">App Store</span>
                </a>
              </td>
              <td valign="middle" height="48" style="height:48px;padding:0 5px;vertical-align:middle;">
                <a href="${playStoreUrl}"
                   style="display:block;box-sizing:border-box;width:156px;height:48px;background:#000000;
                          color:#ffffff;text-decoration:none;border-radius:8px;text-align:center;">
                  <span style="display:block;padding:7px 10px 0;font-size:9px;line-height:1;letter-spacing:0.2px;">GET IT ON</span>
                  <span style="display:block;padding:3px 10px 0;font-size:16px;line-height:1.1;font-weight:600;">Google Play</span>
                </a>
              </td>
            </tr>
          </table>`;

    await this.sendMail({
      to,
      subject: isDriver
        ? 'Welcome to Saveful for Business Driver - Your account is ready'
        : 'Welcome to Saveful for Business - Your account is ready',
      html: `
        <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#333;line-height:1.5;">
          ${this.logoMarkup(200)}

          <p style="margin:0 0 16px;">Hi ${name},</p>

          <h2 style="margin:0 0 12px;font-size:22px;font-weight:700;color:#1a1a1a;">
            Welcome to ${appName}
          </h2>

          <p style="margin:0 0 16px;">
            ${addedLine}
          </p>

          <p style="margin:0 0 20px;">
            ${aboutLine}
          </p>

          <p style="margin:0 0 16px;font-weight:700;">Follow these three steps:</p>

          <p style="${stepTitle}">1. Download the ${appName} app</p>

          ${storeButtons}

          <p style="${stepTitle}">2. Open the app and tap Log in</p>
          <p style="margin:0 0 20px;">
            ${logInHelp}
          </p>

          <p style="${stepTitle}">3. Enter these login details</p>
          <div style="background:#f4f4f4;padding:20px 24px;border-radius:8px;margin:0 0 16px;">
            <p style="margin:0 0 8px;"><strong>Email:</strong> ${email}</p>
            <p style="margin:0;"><strong>Temporary password:</strong> ${password}</p>
          </div>

          <p style="margin:0 0 16px;">
            Once you’re logged in, change your password under ${changePasswordPath}.
          </p>

          <p style="margin:0 0 20px;">
            Can’t log in? Contact the person at <strong>${siteName}</strong> who invited you.
          </p>

          <p style="margin:0 0 24px;font-weight:700;">
            Together, we’re helping good food go further.
          </p>

          <p style="margin:0 0 12px;font-weight:700;">Want to know more?</p>
          <div style="margin:0 0 8px;">
            <a href="${businessUrl}"
               style="display:inline-block;background:#1a1a1a;color:#ffffff;text-decoration:none;
                      padding:12px 22px;border-radius:6px;font-size:14px;font-weight:600;">
              Learn more about Saveful for Business &nbsp;&rsaquo;
            </a>
          </div>
        </div>
      `,
    });
  }

  /**
   * Enterprise account activation. Carries a time-limited link and never a
   * password — administrators do not create passwords on behalf of users.
   */
  async sendEnterpriseInvite(payload: {
    to: string;
    name: string;
    enterpriseName: string;
    role: string;
    activationUrl: string;
    expiresInHours: number;
    invitedByName?: string;
    siteName?: string;
    siteUser?: boolean;
  }): Promise<void> {
    const {
      to,
      name,
      enterpriseName,
      role,
      activationUrl,
      expiresInHours,
      invitedByName,
      siteName,
      siteUser,
    } = payload;
    const possessive = /s$/i.test(enterpriseName.trim())
      ? `${enterpriseName}'`
      : `${enterpriseName}'s`;
    const isSiteInvite = Boolean(siteName);
    const siteAction = siteUser ? 'join' : 'manage';
    const intro = isSiteInvite
      ? invitedByName
        ? `You've been invited by ${invitedByName} of ${possessive} Enterprise Account to ${siteAction} ${siteName}.`
        : `You've been invited to ${siteAction} ${siteName} for ${possessive} Enterprise Account.`
      : `You've been invited to manage ${possessive} Enterprise account.`;
    const subjectTarget = isSiteInvite ? siteName! : enterpriseName;
    const contextLabel = isSiteInvite ? 'Site' : 'Enterprise';
    const contextValue = isSiteInvite ? siteName! : enterpriseName;
    const cta = 'Activate your account';
    const appNote = isSiteInvite
      ? 'After you activate, sign in on the web to open your site. Download the Saveful app to list surplus and manage collections on site.'
      : '';

    await this.sendMail({
      to,
      subject: `You have been invited to ${subjectTarget} on Saveful for Business`,
      text:
        `Hello ${name},\n\n` +
        `${intro}\n\n` +
        `${contextLabel}: ${contextValue}\n` +
        `Your role: ${role}\n\n` +
        `${cta}:\n${activationUrl}\n\n` +
        (appNote ? `${appNote}\n\n` : '') +
        `This link expires in ${expiresInHours} hours. If it expires, ask your ` +
        `administrator to send a new invitation.\n\n` +
        `If you did not expect this invitation, you can safely ignore this email.`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
          ${this.logoMarkup(180)}
          <h2 style="color:#1a1a1a;margin-bottom:8px;">You&rsquo;ve been invited to Saveful for Business</h2>
          <p>Hello <strong>${name}</strong>,</p>
          <p>${
            isSiteInvite && invitedByName
              ? `You&rsquo;ve been invited by <strong>${invitedByName}</strong> of <strong>${possessive}</strong> Enterprise Account to ${siteUser ? 'join' : 'manage'} <strong>${siteName}</strong>.`
              : isSiteInvite
                ? `You&rsquo;ve been invited to ${siteUser ? 'join' : 'manage'} <strong>${siteName}</strong> for <strong>${possessive}</strong> Enterprise Account.`
                : `You&rsquo;ve been invited to manage <strong>${possessive}</strong> Enterprise account.`
          }</p>

          <table style="width:100%;border-collapse:collapse;margin:24px 0;background:#f6f8f6;border-radius:8px;">
            <tr>
              <td style="padding:16px 20px;border-bottom:1px solid #e6ebe6;">
                <div style="font-size:12px;color:#6b7d74;text-transform:uppercase;letter-spacing:.06em;">${contextLabel}</div>
                <div style="font-size:15px;color:#1a1a1a;font-weight:bold;">${contextValue}</div>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 20px;">
                <div style="font-size:12px;color:#6b7d74;text-transform:uppercase;letter-spacing:.06em;">Your role</div>
                <div style="font-size:15px;color:#1a1a1a;font-weight:bold;">${role}</div>
              </td>
            </tr>
          </table>

          <p>Set your own password to activate your account:</p>
          ${
            isSiteInvite
              ? `<p style="font-size:14px;color:#444;">After you activate, sign in on the web to open your site. Download the Saveful app to list surplus and manage collections on site.</p>`
              : ''
          }
          <div style="text-align:center;margin:28px 0;">
            <a href="${activationUrl}"
               style="background:#1f5c43;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:8px;font-weight:bold;display:inline-block;">
              ${cta}
            </a>
          </div>

          <p style="font-size:13px;color:#666;">
            This link expires in <strong>${expiresInHours} hours</strong>.
            If it expires, ask your administrator to send a new invitation.
          </p>
          <p style="font-size:12px;color:#999;word-break:break-all;">
            If the button doesn&rsquo;t work, paste this into your browser:<br />${activationUrl}
          </p>

          <hr style="margin:24px 0;border:none;border-top:1px solid #eee;" />

          <p style="font-size:12px;color:#999;">
            If you did not expect this invitation, you can safely ignore this email.<br />
            Saveful for Business
          </p>
        </div>
      `,
    });
  }

  /**
   * Sent when an existing member is given Site Admin on another site.
   * They already have a password, so this is a notification — not an activation.
   */
  /** A site user asks the organisation's admin to add a module (Make Food Count, Saveful Connect) to the plan. */
  async sendModuleRequest(payload: {
    to: string;
    adminName: string;
    requesterName: string;
    requesterEmail: string;
    siteName: string | null;
    moduleLabel: string;
    plansUrl: string;
  }): Promise<void> {
    const { to, adminName, requesterName, requesterEmail, siteName, moduleLabel, plansUrl } = payload;
    const where = siteName ? ` at ${siteName}` : '';
    const intro = `${requesterName}${where} would like to use ${moduleLabel} and has asked you to add it to your organisation's Saveful plan.`;
    await this.sendMail({
      to,
      subject: `${requesterName} would like to use ${moduleLabel}`,
      text:
        `Hello ${adminName},\n\n${intro}\n\n` +
        `You can add ${moduleLabel} from your plans page:\n${plansUrl}\n\n` +
        `You can reply to ${requesterName} at ${requesterEmail}.\n`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
          ${this.logoMarkup(180)}
          <h2 style="color:#1a1a1a;margin-bottom:8px;">${requesterName} would like to use ${moduleLabel}</h2>
          <p>Hello <strong>${adminName}</strong>,</p>
          <p>${intro}</p>
          <div style="text-align:center;margin:28px 0;">
            <a href="${plansUrl}"
               style="background:#1f5c43;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:8px;font-weight:bold;display:inline-block;">
              View plans &amp; pricing
            </a>
          </div>
          <p style="font-size:14px;color:#444;">You can reply to ${requesterName} at <a href="mailto:${requesterEmail}">${requesterEmail}</a>.</p>
          <hr style="margin:24px 0;border:none;border-top:1px solid #eee;" />
          <p style="font-size:12px;color:#999;">Saveful for Business</p>
        </div>
      `,
    });
  }

  /**
   * A charity reported a problem with a pickup; goes to Saveful support.
   * Laid out as: what's wrong (reason, their words, photos), then the pickup's facts.
   */
  async sendCollectionProblem(payload: {
    to: string;
    reportId: number;
    charityName: string;
    reporterName: string;
    reporterEmail: string | null;
    reporterPhone: string | null;
    /** e.g. "Mon 30 Nov, 12:41 pm", in the pickup's timezone. */
    reportedAt: string;
    pointName: string;
    pointAddress: string;
    /** e.g. "Mon 30 Nov, 12:30 pm – 1:30 pm". */
    pickupWhen: string;
    /** e.g. "30 Nov", for the subject. */
    pickupDay: string;
    reasonLabel: string;
    details: string | null;
    photoUrls: string[];
    food: { name: string; kg: number }[];
    totalKg: number;
    suppliers: { name: string; kg: number }[];
    businessContact: string;
    statusLabel: string;
    openUrl: string;
  }): Promise<void> {
    const esc = (value: string) =>
      value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const p = payload;
    const kg = (n: number) => `${Math.round(n * 100) / 100} kg`;
    const reporter = [p.reporterName, p.reporterPhone, p.reporterEmail].filter(Boolean).join(', ');
    const foodText = p.food.map((f) => `${f.name} ${kg(f.kg)}`).join(', ');
    const photos = p.photoUrls.length
      ? `${p.photoUrls.length} photo${p.photoUrls.length === 1 ? '' : 's'} attached`
      : null;

    // [label, plain text, html]
    const rows: [string, string, string][] = [
      ['Charity', p.charityName, esc(p.charityName)],
      ['Reported by', reporter, esc(reporter)],
      ['Reported at', p.reportedAt, esc(p.reportedAt)],
      [
        'Pickup',
        `${p.pointName}, ${p.pointAddress}\n${p.pickupWhen}`,
        `${esc(p.pointName)}, ${esc(p.pointAddress)}<br/>${esc(p.pickupWhen)}`,
      ],
      [
        'Food listed',
        `${foodText}\nTotal: about ${kg(p.totalKg)}`,
        `${esc(foodText)}<br/><strong>Total: about ${esc(kg(p.totalKg))}</strong>`,
      ],
      [
        'Supplied by',
        p.suppliers.map((x) => `${x.name}, ${kg(x.kg)}`).join('\n') || '—',
        p.suppliers.map((x) => `${esc(x.name)}, ${esc(kg(x.kg))}`).join('<br/>') || '—',
      ],
      ['Business contact', p.businessContact, esc(p.businessContact)],
      ['Pickup status', p.statusLabel, esc(p.statusLabel)],
    ];

    await this.sendMail({
      to: p.to,
      replyTo: p.reporterEmail ?? undefined,
      subject: `Pickup problem: ${p.charityName}, ${p.pointName}, ${p.pickupDay}`,
      text:
        `${p.reasonLabel}\n` +
        (p.details ? `"${p.details}"\n` : '') +
        (photos ? `${photos}\n` : '') +
        '\n' +
        rows.map(([label, text]) => `${label}: ${text}`).join('\n') +
        (p.photoUrls.length ? `\n\nPhotos:\n${p.photoUrls.join('\n')}` : '') +
        `\n\nOpen this pickup: ${p.openUrl}\n\nReport #${p.reportId}\n`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1a1a1a;">
          ${this.logoMarkup(160)}
          <h2 style="margin:16px 0 16px;font-size:22px;line-height:28px;">
            Pickup problem: ${esc(p.charityName)}, ${esc(p.pointName)}, ${esc(p.pickupDay)}
          </h2>
          <div style="background:#FBE9E2;border-radius:10px;padding:14px 16px;margin-bottom:20px;">
            <div style="font-weight:bold;color:#9A3412;margin-bottom:6px;">${esc(p.reasonLabel)}</div>
            ${p.details ? `<div style="margin-bottom:6px;">&ldquo;${esc(p.details)}&rdquo;</div>` : ''}
            ${
              photos
                ? `<div style="font-size:13px;color:#555;">${esc(photos)}: ` +
                  p.photoUrls.map((url, i) => `<a href="${esc(url)}" style="color:#4B2076;">photo ${i + 1}</a>`).join(', ') +
                  `</div>`
                : ''
            }
          </div>
          <table style="border-collapse:collapse;width:100%;font-size:14px;line-height:20px;">
            ${rows
              .map(
                ([label, , html]) =>
                  `<tr><td style="padding:10px 12px 10px 0;color:#555;vertical-align:top;width:130px;border-top:1px solid #eee;">${esc(label)}</td>` +
                  `<td style="padding:10px 0;vertical-align:top;border-top:1px solid #eee;">${html}</td></tr>`,
              )
              .join('')}
          </table>
          <div style="margin:24px 0;">
            <a href="${esc(p.openUrl)}"
               style="background:#4B2076;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:bold;display:inline-block;">
              Open this pickup
            </a>
          </div>
          <p style="font-size:12px;color:#999;">Saveful for Business &middot; report #${p.reportId}</p>
        </div>
      `,
    });
  }

  async sendSiteAdminAssigned(payload: {
    to: string;
    name: string;
    siteName: string;
    enterpriseName: string;
    signInUrl?: string;
    invitedByName?: string;
  }): Promise<void> {
    const frontendUrl = (
      this.config.get<string>('FRONTEND_URL') ||
      this.config.get<string>('APP_URL', 'http://localhost:3000')
    ).replace(/\/$/, '');
    const signInUrl = payload.signInUrl ?? `${frontendUrl}/login?portal=enterprise`;
    const { to, name, siteName, enterpriseName, invitedByName } = payload;
    const possessive = /s$/i.test(enterpriseName.trim())
      ? `${enterpriseName}'`
      : `${enterpriseName}'s`;
    const intro = invitedByName
      ? `${invitedByName} of ${possessive} Enterprise Account has added you as Site Admin for ${siteName}.`
      : `You have been added as Site Admin for ${siteName} on ${possessive} Enterprise Account.`;
    const appStoreUrl = 'https://apps.apple.com/in/app/saveful-for-business/id6805761562';
    const playStoreUrl = 'https://play.google.com/store/apps/details?id=com.saveful.business.app';

    await this.sendMail({
      to,
      subject: `You have been added to ${siteName} on Saveful for Business`,
      text:
        `Hello ${name},\n\n` +
        `${intro}\n\n` +
        `Sign in online with your existing credentials:\n${signInUrl}\n\n` +
        `You can also download the Saveful for Business app to list surplus and add other team members. ` +
        `Activity in the app is registered in the online portal and vice-versa.\n\n` +
        `App Store: ${appStoreUrl}\n` +
        `Google Play: ${playStoreUrl}\n`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
          ${this.logoMarkup(180)}
          <h2 style="color:#1a1a1a;margin-bottom:8px;">You&rsquo;ve been added to ${siteName}</h2>
          <p>Hello <strong>${name}</strong>,</p>
          <p>${intro}</p>
          <p>Sign in online with your existing credentials. You can continue to operate Saveful for Business via the portal.</p>
          <div style="text-align:center;margin:28px 0;">
            <a href="${signInUrl}"
               style="background:#1f5c43;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:8px;font-weight:bold;display:inline-block;">
              Sign in
            </a>
          </div>
          <p style="font-size:14px;color:#444;">
            You can also download the Saveful for Business app to list surplus and add other team members.
            Any activity via the app will be registered through the online portal and vice-versa.
          </p>
          <p style="font-size:13px;color:#666;">
            <a href="${appStoreUrl}">App Store</a>
            &nbsp;&middot;&nbsp;
            <a href="${playStoreUrl}">Google Play</a>
          </p>
          <hr style="margin:24px 0;border:none;border-top:1px solid #eee;" />
          <p style="font-size:12px;color:#999;">Saveful for Business</p>
        </div>
      `,
    });
  }

  async sendPasswordReset(
    to: string,
    otp: string,
    name?: string,
  ): Promise<void> {
    await this.sendMail({
      to,
      subject: 'Password Reset Code',
      text: `Your password reset code is ${otp}. It expires in 1 hour.`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
          ${this.logoMarkup(180)}
          <h2 style="color:#333;">Password Reset</h2>
          <p>${name ? `Hello <strong>${name}</strong>,` : 'Hello,'}</p>
          <p>Use the code below to reset your password:</p>
          <div style="background:#f4f4f4;padding:24px;text-align:center;border-radius:8px;margin:24px 0;">
            <h1 style="letter-spacing:12px;color:#1a1a1a;margin:0;">${otp}</h1>
          </div>
          <p>This code expires in <strong>1 hour</strong>.</p>
          <p style="color:#888;font-size:13px;">If you did not request a password reset, you can safely ignore this email.</p>

          <hr style="margin:20px 0;border:none;border-top:1px solid #eee;" />

          <p style="font-size:12px;color:#999;">
            Saveful &bull; Secure Authentication Service
          </p>
        </div>
      `,
    });
  }
}
