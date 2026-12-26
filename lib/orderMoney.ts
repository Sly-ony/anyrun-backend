import type { OrderTx } from "@prisma/client";
import prisma from "./prisma";

const round = (n: number) => Math.round(n * 100) / 100;

/** Include this when loading orders that will be passed to the helpers below. */
export const MONEY_INCLUDE = {
  sourceErrand: { select: { isCleaning: true, cleaningWork: { select: { price: true, subcontractorId: true } } } },
} as const;

export type OrderWithCleaning = OrderTx & {
  sourceErrand: { isCleaning: boolean; cleaningWork: { price: number; subcontractorId: string | null } | null } | null;
};

/**
 * Who gets the money and how much. null = not known yet (cleaning job not published).
 * For cleaning, payeeId is the company; the person actually paid is the subcontractor.
 */
export function orderMoney(o: OrderWithCleaning) {
  const isCleaning = !!o.sourceErrand?.isCleaning;
  const work = o.sourceErrand?.cleaningWork ?? null;
  const providerId = isCleaning ? (work?.subcontractorId ?? null) : o.payeeId;
  let providerReceives: number | null;
  let platformEarns: number | null;

  if (o.escrowStatus === "REFUNDED") {
    providerReceives = 0;
    platformEarns = 0;
  } else if (o.escrowStatus === "RELEASED" || !isCleaning) {
    platformEarns = o.commissionAmount;
    providerReceives = round(o.amount - o.refundedAmount - o.commissionAmount);
  } else {
    providerReceives = work?.price ?? null;
    platformEarns = work ? round(o.amount - work.price) : null;
  }
  return { isCleaning, providerId, providerReceives, platformEarns };
}

/** Adds isCleaning, providerId, providerName, providerReceives and platformEarns to each order. */
export async function withMoney(orders: OrderWithCleaning[]) {
  const rows = orders.map((o) => {
    const { sourceErrand, ...order } = o;
    void sourceErrand;
    return { ...order, ...orderMoney(o) };
  });
  const people = await prisma.accountProfile.findMany({
    where: { id: { in: rows.map((r) => r.providerId).filter((id): id is string => !!id) } },
    select: { id: true, user: { select: { name: true } } },
  });
  const names = new Map(people.map((p) => [p.id, p.user.name]));
  return rows.map((r) => ({ ...r, providerName: r.providerId ? (names.get(r.providerId) ?? null) : null }));
}
