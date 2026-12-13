import { Injectable } from '@nestjs/common';
import { Consumer, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';

/** `consumerRef` = "usr_" + sv1 user ObjectId (ARCHITECTURE §4). */
export const CONSUMER_REF = /^usr_[0-9a-f]{24}$/;
const MAX_NAME = 80;

/** `X-Saveful-Consumer-Name`: URI-encoded first name. Undecodable or blank → null (the name is optional). */
export function decodeConsumerName(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const name = decodeURIComponent(raw).trim();
    return name ? name.slice(0, MAX_NAME) : null;
  } catch {
    return null;
  }
}

/**
 * The consumer behind a consumer-scoped internal call (R-SEC-01: ref and first name only). Created on first sight;
 * the display name follows sv1 (gifts show it) unless the consumer was anonymised (R-SEC-02).
 */
@Injectable()
export class ConsumerContextService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(consumerRef: string, displayName: string | null): Promise<Consumer> {
    const existing = await this.prisma.consumer.findUnique({ where: { consumerRef } });
    if (!existing) {
      try {
        return await this.prisma.consumer.create({ data: { consumerRef, displayName } });
      } catch (err) {
        // Two first calls at once: the other one created it.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          return this.prisma.consumer.findUniqueOrThrow({ where: { consumerRef } });
        }
        throw err;
      }
    }
    if (displayName && displayName !== existing.displayName && !existing.anonymisedAt) {
      return this.prisma.consumer.update({ where: { id: existing.id }, data: { displayName } });
    }
    return existing;
  }
}
