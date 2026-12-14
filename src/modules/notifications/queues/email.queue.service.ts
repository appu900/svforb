import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
  EMAIL_QUEUE,
  EmailJobName,
  SendOtpPayload,
  SendPasswordResetPayload,
  SendEnterpriseInvitePayload,
  SendSiteAdminAssignedPayload,
  SendStaffInvitePayload,
  SendWelcomePayload,
} from '../types/email.types';
import { MailerService } from '../services/mailer.service';

const JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: { count: 100 },
  removeOnFail: { count: 50 },
};

@Injectable()
export class EmailQueueService {
  constructor(
    @InjectQueue(EMAIL_QUEUE) private readonly queue: Queue,
    private readonly mailer: MailerService,
  ) {}

  /** OTP is time-critical — send now, do not wait for the BullMQ worker. */
  async sendOtp(payload: SendOtpPayload): Promise<void> {
    await this.mailer.sendOtp(payload.to, payload.otp, payload.name);
  }

  async sendWelcome(payload: SendWelcomePayload): Promise<void> {
    await this.queue.add(EmailJobName.SEND_WELCOME, payload, JOB_OPTIONS);
  }

  async sendPasswordReset(payload: SendPasswordResetPayload): Promise<void> {
    await this.mailer.sendPasswordReset(
      payload.to,
      payload.resetToken,
      payload.name,
    );
  }

  async sendStaffInvite(payload: SendStaffInvitePayload): Promise<void> {
    await this.queue.add(EmailJobName.SEND_STAFF_INVITE, payload, JOB_OPTIONS);
  }

  /** Invites are time-critical — send now so a Redis worker delay cannot drop them. */
  async sendEnterpriseInvite(
    payload: SendEnterpriseInvitePayload,
  ): Promise<void> {
    await this.mailer.sendEnterpriseInvite(payload);
  }

  async sendSiteAdminAssigned(
    payload: SendSiteAdminAssignedPayload,
  ): Promise<void> {
    await this.mailer.sendSiteAdminAssigned(payload);
  }

  /** Support needs this now; a Redis worker delay must not hold up a pickup problem. */
  async sendCollectionProblem(
    payload: Parameters<MailerService['sendCollectionProblem']>[0],
  ): Promise<void> {
    await this.mailer.sendCollectionProblem(payload);
  }

  /**
   * Saveful Savers monthly statement (S13, R-PAY-07) with its CSV attached. Sent now: the statement job retries a
   * failed send on its next hourly run, so a Redis worker is not needed.
   */
  async sendSaversStatement(payload: {
    to: string;
    subject: string;
    text: string;
    html: string;
    attachment: { filename: string; content: string };
  }): Promise<void> {
    await this.mailer.sendMail({
      to: payload.to,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
      attachments: [{ filename: payload.attachment.filename, content: payload.attachment.content, contentType: 'text/csv; charset=utf-8' }],
    });
  }

  /** S14c: a Savers business notification for users who chose EMAIL or BOTH (CONTRACT B.9). */
  async sendSaversNotification(payload: { to: string; subject: string; text: string; html: string }): Promise<void> {
    await this.mailer.sendMail({ to: payload.to, subject: payload.subject, text: payload.text, html: payload.html });
  }

  async sendModuleRequest(
    payload: Parameters<MailerService['sendModuleRequest']>[0],
  ): Promise<void> {
    await this.mailer.sendModuleRequest(payload);
  }
}
