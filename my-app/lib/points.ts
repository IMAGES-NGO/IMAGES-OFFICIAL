import type { Prisma } from "@prisma/client";

/**
 * Takes back the attendance points an event awarded, for some users or for everyone.
 * Reverses exactly what the ledger recorded, not the event type's current value
 * (which may have changed or been deleted since).
 */
export async function reverseEventPoints(
  tx: Prisma.TransactionClient,
  eventId: string,
  userIds?: string[]
) {
  const where = { eventId, ...(userIds && { userId: { in: userIds } }) };
  const awarded = await tx.pointTransaction.groupBy({
    by: ["userId"],
    where,
    _sum: { amount: true },
  });
  await tx.pointTransaction.deleteMany({ where });
  for (const row of awarded) {
    const total = row._sum.amount ?? 0;
    if (total !== 0) {
      await tx.user.update({ where: { id: row.userId }, data: { points: { decrement: total } } });
    }
  }
}
