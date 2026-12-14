import { Prisma, SaversOrderLine } from '@prisma/client';
import { dateOnly } from '../listings/listing.rules';

type Tx = Prisma.TransactionClient;

/** CONTRACT §F order line, shared by `savers.order.paid` and `savers.order.collected`. */
export interface OrderEventLine {
  lineId: string;
  name: string;
  quantity: number;
  kind: string;
  foodType: string;
  categoryKey: string;
  referencePriceMinor: number;
  unitPriceMinor: number;
  netWeightKg: number | null;
  productId: string | null;
  foodDateType: string;
  foodDate: string | null;
}

/** The order's lines (oldest first) and their §F view; productId is the product's public id. */
export async function orderEventLines(tx: Tx, orderId: number): Promise<{ lines: SaversOrderLine[]; view: OrderEventLine[] }> {
  const lines = await tx.saversOrderLine.findMany({ where: { orderId }, orderBy: { id: 'asc' } });
  const productIds = lines.map((l) => l.productId).filter((id): id is number => id !== null);
  const products = productIds.length ? await tx.product.findMany({ where: { id: { in: productIds } }, select: { id: true, publicId: true } }) : [];
  const productRef = new Map(products.map((p) => [p.id, p.publicId]));
  const view = lines.map((l) => ({
    lineId: l.publicId,
    name: l.name,
    quantity: l.quantity,
    kind: l.kind,
    foodType: l.foodType,
    categoryKey: l.categoryKey,
    referencePriceMinor: l.referencePriceMinor,
    unitPriceMinor: l.unitPriceMinor,
    netWeightKg: l.netWeightKg === null ? null : Number(l.netWeightKg),
    productId: l.productId === null ? null : (productRef.get(l.productId) ?? null),
    foodDateType: l.foodDateType,
    foodDate: dateOnly(l.foodDate),
  }));
  return { lines, view };
}
