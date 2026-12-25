import { Injectable } from '@nestjs/common';

export type NotificationChannelKey = 'PUSH' | 'EMAIL' | 'BOTH' | 'OFF';

export interface ExtraNotificationType {
  type: string;
  label: string;
  /** Can't be switched off: always push and email */
  locked: boolean;
  /** Without a stored choice */
  fallback: NotificationChannelKey;
}

export interface ExtraNotificationGroup {
  group: 'SELL_MORE';
  /** The types this person can get; empty = the group isn't shown to them. */
  typesFor(caller: { userId: number; organisationId: number; isHeadOffice: boolean; viewOnly: boolean }): Promise<ExtraNotificationType[]>;
}

/** Savers never imports Sell More, so Sell More hands its notification types to the shared preferences endpoint here. */
@Injectable()
export class NotificationTypesRegistry {
  private extra: ExtraNotificationGroup | null = null;

  register(group: ExtraNotificationGroup): void {
    this.extra = group;
  }

  async typesFor(caller: Parameters<ExtraNotificationGroup['typesFor']>[0]): Promise<ExtraNotificationType[]> {
    return this.extra ? this.extra.typesFor(caller) : [];
  }
}
