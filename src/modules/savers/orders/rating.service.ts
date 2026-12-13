import { Injectable, NotFoundException } from '@nestjs/common';
import { Consumer, SaversOrderStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { foodRecipientId } from '../collections/redemption.service';
import { ratingNotAllowed } from '../savers.errors';

/** CONTRACT §C C.8 rating response. */
export interface LineRating {
  lineId: string;
  score: number;
}

/**
 * Five-fork rating (SPEC §8.7 R-PST-02, S10b): one per collected order line per food recipient, editable (upsert on
 * `(orderLineId, consumerId)`). Only the food recipient of a COLLECTED order (the accepted gift recipient, else the
 * purchaser) may rate; nominees and a gift's purchaser get 403 SAVERS_RATING_NOT_ALLOWED. Internal aggregates only.
 */
@Injectable()
export class RatingService {
  constructor(private readonly prisma: PrismaService) {}

  async rate(consumer: Consumer, linePublicId: string, score: number): Promise<LineRating> {
    const line = await this.prisma.saversOrderLine.findUnique({
      where: { publicId: linePublicId },
      select: { id: true, publicId: true, order: { include: { authorisations: true } } },
    });
    const order = line?.order;
    const related = !!order && (order.purchaserId === consumer.id || order.authorisations.some((a) => a.consumerId === consumer.id));
    if (!line || !order || !related) throw new NotFoundException('Order line not found');
    if (order.status !== SaversOrderStatus.COLLECTED || foodRecipientId(order, order.authorisations) !== consumer.id) throw ratingNotAllowed();

    await this.prisma.itemRating.upsert({
      where: { orderLineId_consumerId: { orderLineId: line.id, consumerId: consumer.id } },
      create: { orderLineId: line.id, consumerId: consumer.id, score },
      update: { score },
    });
    return { lineId: line.publicId, score };
  }
}
