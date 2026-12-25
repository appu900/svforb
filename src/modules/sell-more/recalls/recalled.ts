import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { batchKey } from '../common/packaging';

export interface BatchAtSite {
  organisationId: number;
  productId: number;
  siteId: number;
  batchNumber: string;
}

/** Recalled food is never sold, moved or donated again; it can only be recorded as disposed of. */
export async function isRecalled(db: PrismaService | Prisma.TransactionClient, x: BatchAtSite): Promise<boolean> {
  const found = await db.sellMoreRecall.findFirst({
    where: { organisationId: x.organisationId, productId: x.productId, batchKey: batchKey(x.batchNumber), OR: [{ siteIds: { isEmpty: true } }, { siteIds: { has: x.siteId } }] },
    select: { id: true },
  });
  return found !== null;
}
