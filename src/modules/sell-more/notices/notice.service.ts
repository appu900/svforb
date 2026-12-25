import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Tx } from '../common/sell-more-tx';
import { NOTICE_KINDS, NoticeAudience, NoticeData, SellMoreNoticeType } from './notice-copy';

/** `sell_more_notices.payload`. */
export interface NoticePayload {
  title: string;
  body: string;
  audience: NoticeAudience;
  targetId: string | null;
  deepLink: string;
  portalPath: string;
  /** Set for one person only (saved searches) */
  userId?: number;
}

export interface NoticeInput<T extends SellMoreNoticeType> {
  type: T;
  organisationId: number;
  siteId: number | null;
  /** One per event: the same key twice is sent once. */
  dedupeKey: string;
  data: NoticeData<T>;
  /** Who gets it, for events that go to either side; defaults to the type's own audience. */
  audience?: NoticeAudience;
  userId?: number;
}

/**
 * Writes a push + email in the same transaction as the change it is about, so nothing is announced that didn't happen
 * and nothing that happened is lost. NoticeSender (SM10) sends it.
 */
@Injectable()
export class SellMoreNotices {
  async add<T extends SellMoreNoticeType>(tx: Tx, input: NoticeInput<T>): Promise<void> {
    // The map's value types line up with T, which TypeScript can't follow through the lookup.
    const kind = NOTICE_KINDS[input.type] as unknown as {
      audience: NoticeAudience;
      copy: (d: NoticeData<T>) => { title: string; body: string };
      app: (d: NoticeData<T>) => string;
      portal: (d: NoticeData<T>) => string;
    };
    const { title, body } = kind.copy(input.data);
    const link = kind.app(input.data);
    const payload: NoticePayload = {
      title,
      body,
      audience: input.audience ?? kind.audience,
      targetId: link.includes('/') ? link.split('/')[1] : null,
      deepLink: `savefulbusiness://sell-more/${link}`,
      portalPath: kind.portal(input.data),
      ...(input.userId ? { userId: input.userId } : {}),
    };
    await tx.sellMoreNotice.createMany({
      data: [{ dedupeKey: input.dedupeKey, type: input.type, organisationId: input.organisationId, siteId: input.siteId, payload: payload as unknown as Prisma.InputJsonValue }],
      skipDuplicates: true,
    });
  }
}
