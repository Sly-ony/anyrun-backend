import type Stripe from "stripe";
import prisma from "./prisma";
import { ApiError } from "./apiError";
import { calculateCommission } from "./commission";
import { withParams } from "./returnUrl";
import {
  stripe,
  toPence,
  appUrl,
  idOf,
  createCheckout,
  transferToProvider,
  refundPayment,
} from "./payments/stripe";

const round = (n: number) => Math.round(n * 100) / 100;

interface FundableErrand {
  id: string;
  customerId: string;
  runnerId: string | null;
  agreedPrice: number | null;
  isCleaning: boolean;
}

/**
 * Step 1: customer pays. Creates a Stripe Checkout session; the money lands in the
 * platform's Stripe balance. Nothing is recorded as HELD until Stripe's webhook
 * confirms the payment (see confirmFunding).
 */
export async function createFundingSession(errand: FundableErrand, customerEmail: string, returnUrl?: string | null) {
  if (!errand.runnerId) throw new ApiError(409, "This job has no provider yet.");
  if (errand.agreedPrice == null || errand.agreedPrice <= 0) {
    throw new ApiError(409, "This job has no agreed price to pay.");
  }

  const existing = await prisma.orderTx.findUnique({ where: { sourceErrandId: errand.id } });
  if (existing) throw new ApiError(409, "This job has already been paid for.");

  const provider = await prisma.accountProfile.findUnique({
    where: { id: errand.runnerId },
    select: { stripeAccountId: true },
  });
  if (!errand.isCleaning && !provider?.stripeAccountId) {
    throw new ApiError(409, "The provider has not set up their payout account yet.", {
      code: "PROVIDER_PAYOUT_ACCOUNT_REQUIRED",
    });
  }

  const session = await createCheckout({
    amountPence: toPence(errand.agreedPrice),
    description: `Anyrun job ${errand.id}`,
    customerEmail,
    transferGroup: `errand_${errand.id}`,
    metadata: { kind: "errand_funding", errandId: errand.id, customerId: errand.customerId },
    successUrl: returnUrl
      ? withParams(returnUrl, { payment: "success", errandId: errand.id })
      : appUrl(`/jobs/${errand.id}?payment=success`),
    cancelUrl: returnUrl
      ? withParams(returnUrl, { payment: "cancelled", errandId: errand.id })
      : appUrl(`/jobs/${errand.id}?payment=cancelled`),
  });
  return { checkoutUrl: session.url, sessionId: session.id };
}

/** Step 2 (webhook): payment confirmed -> record the money as HELD. Idempotent. */
export async function confirmFunding(session: Stripe.Checkout.Session) {
  if (session.payment_status !== "paid") return null;
  const errandId = session.metadata?.errandId;
  if (!errandId) return null;

  const errand = await prisma.errandRequest.findUnique({ where: { id: errandId } });
  if (!errand || !errand.runnerId || errand.agreedPrice == null) {
    console.error("Stripe funding for unknown/invalid errand — needs manual review:", errandId);
    return null;
  }

  const existing = await prisma.orderTx.findUnique({ where: { sourceErrandId: errandId } });
  if (existing) return existing;

  if (session.amount_total !== toPence(errand.agreedPrice)) {
    console.error("Stripe funding amount mismatch — needs manual review:", errandId, session.amount_total);
    return null;
  }

  const paymentIntentId = idOf(session.payment_intent as string | { id: string } | null);
  if (!paymentIntentId) return null;
  const pi = await stripe().paymentIntents.retrieve(paymentIntentId);
  const chargeId = idOf(pi.latest_charge as string | { id: string } | null);

  const amount = errand.agreedPrice;
  // Cleaning has no percentage: the company keeps the difference, worked out at release.
  const { rate, commissionAmount } = errand.isCleaning
    ? { rate: 0, commissionAmount: 0 }
    : await calculateCommission(amount, "ERRAND");

  try {
    return await prisma.$transaction(async (tx) => {
      const order = await tx.orderTx.create({
        data: {
          sourceType: "ERRAND",
          sourceErrandId: errand.id,
          amount,
          commissionRate: rate,
          commissionAmount,
          payerId: errand.customerId,
          payeeId: errand.runnerId!,
          paymentStatus: "PAID",
          escrowStatus: "HELD",
          stripePaymentIntentId: paymentIntentId,
          stripeChargeId: chargeId,
        },
      });
      await tx.payment.create({
        data: {
          sourceType: "ORDER",
          orderId: order.id,
          amount,
          commissionAmount,
          status: "PAID",
          provider: "stripe",
          providerRef: paymentIntentId,
          paidAt: new Date(),
        },
      });
      await tx.notification.create({
        data: {
          recipientId: errand.runnerId!,
          type: "GENERAL",
          title: "Job funded",
          message: "The customer has paid and the money is held safely. You can start work.",
          relatedErrandId: errand.id,
        },
      });
      return order;
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return null; // webhook delivered twice
    throw e;
  }
}

/**
 * Step 3: job completed -> transfer the provider's share (minus commission) to their
 * Stripe account. `providerShare` (gross) pays only part and refunds the rest.
 * Safe to retry: Stripe calls use idempotency keys and the DB is updated afterwards.
 * Returns null when nothing is held.
 */
export async function releaseEscrow(errandId: string, providerShare?: number) {
  const order = await prisma.orderTx.findUnique({ where: { sourceErrandId: errandId } });
  if (!order || order.escrowStatus !== "HELD") return null;

  const share = providerShare ?? order.amount;
  if (share <= 0 || share > order.amount) {
    throw new ApiError(400, "The provider's share must be more than 0 and no more than the job price.");
  }
  const errand = await prisma.errandRequest.findUnique({
    where: { id: errandId },
    include: { cleaningWork: true },
  });

  let recipientId = order.payeeId;
  let net: number;
  if (errand?.isCleaning) {
    const work = errand.cleaningWork;
    if (!work?.subcontractorId) {
      throw new ApiError(409, "No cleaner has been chosen for this job, so the money cannot be released.");
    }
    recipientId = work.subcontractorId;
    // The cleaner gets their price (scaled down if a dispute pays only part of the job).
    net = round(work.price * (share / order.amount));
  } else {
    net = round(share - round(share * order.commissionRate));
  }
  const commission = round(share - net); // platform commission, or the company's margin for cleaning
  const refund = round(order.amount - share);

  const provider = await prisma.accountProfile.findUnique({
    where: { id: recipientId },
    select: { stripeAccountId: true },
  });
  if (!provider?.stripeAccountId) {
    throw new ApiError(409, "The provider has no payout account, so the money cannot be released yet.");
  }

  const transfer =
    net > 0
      ? await transferToProvider({
          amountPence: toPence(net),
          destinationAccountId: provider.stripeAccountId,
          transferGroup: `errand_${errandId}`,
          sourceChargeId: order.stripeChargeId,
          idempotencyKey: `release_${order.id}`,
          metadata: { errandId, orderId: order.id },
        })
      : null;

  if (refund > 0 && order.stripePaymentIntentId) {
    await refundPayment({
      paymentIntentId: order.stripePaymentIntentId,
      amountPence: toPence(refund),
      idempotencyKey: `release_refund_${order.id}`,
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.orderTx.update({
      where: { id: order.id },
      data: {
        escrowStatus: "RELEASED",
        commissionAmount: commission,
        refundedAmount: refund,
        stripeTransferId: transfer?.id ?? null,
      },
    });
    await tx.cleaningWork.updateMany({ where: { errandId }, data: { status: "COMPLETED" } });
    await tx.payment.updateMany({ where: { orderId: order.id }, data: { commissionAmount: commission } });
    await tx.notification.create({
      data: {
        recipientId,
        type: "ORDER_PAID",
        title: "Payment released",
        message: `£${net.toFixed(2)} is on its way to your bank account.`,
        relatedErrandId: errandId,
      },
    });
    if (refund > 0) {
      await tx.notification.create({
        data: {
          recipientId: order.payerId,
          type: "GENERAL",
          title: "Part of your payment was returned",
          message: `£${refund.toFixed(2)} of your payment was returned after review.`,
          relatedErrandId: errandId,
        },
      });
    }
  });
  return { net, commission, refund };
}

/** Cancelled / resolved for the customer -> full refund to their card. */
export async function refundEscrow(errandId: string) {
  const order = await prisma.orderTx.findUnique({ where: { sourceErrandId: errandId } });
  if (!order || order.escrowStatus !== "HELD") return null;

  if (order.stripePaymentIntentId) {
    await refundPayment({
      paymentIntentId: order.stripePaymentIntentId,
      idempotencyKey: `refund_${order.id}`,
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.orderTx.update({
      where: { id: order.id },
      data: {
        escrowStatus: "REFUNDED",
        paymentStatus: "REFUNDED",
        refundedAmount: order.amount,
        commissionAmount: 0,
      },
    });
    await tx.cleaningWork.updateMany({ where: { errandId }, data: { status: "CANCELLED" } });
    await tx.payment.updateMany({
      where: { orderId: order.id },
      data: { status: "REFUNDED", commissionAmount: 0 },
    });
    await tx.notification.create({
      data: {
        recipientId: order.payerId,
        type: "GENERAL",
        title: "Payment refunded",
        message: `£${order.amount.toFixed(2)} is being returned to your card.`,
        relatedErrandId: errandId,
      },
    });
  });
  return { refunded: order.amount };
}
