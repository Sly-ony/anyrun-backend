import type Stripe from "stripe";
import prisma from "./prisma";
import { ApiError } from "./apiError";
import { withParams } from "./returnUrl";
import { stripe, toPence, appUrl, idOf, createCheckout, transferToProvider } from "./payments/stripe";

/** Requester pays the delivery fee via Stripe Checkout. No commission: it all goes to the assignee. */
export async function createDeliveryCheckout(jobId: string, requesterEmail: string, assigneeId: string, returnUrl?: string | null) {
  const job = await prisma.deliveryJob.findUnique({ where: { id: jobId } });
  if (!job) throw new ApiError(404, "Delivery job not found.");

  const existing = await prisma.payment.findUnique({ where: { deliveryJobId: job.id } });
  if (existing) throw new ApiError(409, "This delivery job has already been charged.");

  const assignee = await prisma.accountProfile.findUnique({
    where: { id: assigneeId },
    select: { stripeAccountId: true },
  });
  if (!assignee?.stripeAccountId) {
    throw new ApiError(409, "The assigned runner has not set up their payout account yet.", {
      code: "PROVIDER_PAYOUT_ACCOUNT_REQUIRED",
    });
  }

  const session = await createCheckout({
    amountPence: toPence(job.deliveryFee),
    description: `Delivery fee for job ${job.id}`,
    customerEmail: requesterEmail,
    transferGroup: `delivery_${job.id}`,
    metadata: { kind: "delivery_fee", deliveryJobId: job.id },
    successUrl: returnUrl
      ? withParams(returnUrl, { payment: "success", deliveryJobId: job.id })
      : appUrl(`/delivery/${job.id}?payment=success`),
    cancelUrl: returnUrl
      ? withParams(returnUrl, { payment: "cancelled", deliveryJobId: job.id })
      : appUrl(`/delivery/${job.id}?payment=cancelled`),
  });
  return { checkoutUrl: session.url, sessionId: session.id };
}

/** Webhook: fee paid -> pay the assignee straight away and record it. Idempotent. */
export async function confirmDeliveryPayment(session: Stripe.Checkout.Session) {
  if (session.payment_status !== "paid") return null;
  const jobId = session.metadata?.deliveryJobId;
  if (!jobId) return null;

  const job = await prisma.deliveryJob.findUnique({ where: { id: jobId } });
  if (!job || !job.assigneeId) {
    console.error("Delivery payment for unknown/unassigned job — needs manual review:", jobId);
    return null;
  }
  const existing = await prisma.payment.findUnique({ where: { deliveryJobId: job.id } });
  if (existing) return existing;

  const assignee = await prisma.accountProfile.findUnique({
    where: { id: job.assigneeId },
    select: { stripeAccountId: true },
  });
  // Throwing makes Stripe retry the webhook until the assignee has a payout account.
  if (!assignee?.stripeAccountId) throw new Error(`Assignee for delivery ${jobId} has no Stripe account.`);

  const paymentIntentId = idOf(session.payment_intent as string | { id: string } | null);
  if (!paymentIntentId) return null;
  const pi = await stripe().paymentIntents.retrieve(paymentIntentId);
  const chargeId = idOf(pi.latest_charge as string | { id: string } | null);

  const transfer = await transferToProvider({
    amountPence: toPence(job.deliveryFee),
    destinationAccountId: assignee.stripeAccountId,
    transferGroup: `delivery_${job.id}`,
    sourceChargeId: chargeId,
    idempotencyKey: `delivery_${job.id}`,
    metadata: { deliveryJobId: job.id },
  });

  try {
    return await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          sourceType: "DELIVERY_JOB",
          deliveryJobId: job.id,
          amount: job.deliveryFee,
          deliveryFee: job.deliveryFee,
          status: "PAID",
          provider: "stripe",
          providerRef: paymentIntentId,
          stripeTransferId: transfer.id,
          paidAt: new Date(),
        },
      });
      await tx.notification.create({
        data: {
          recipientId: job.assigneeId!,
          type: "DELIVERY_UPDATE",
          title: "Delivery fee paid",
          message: `£${job.deliveryFee.toFixed(2)} is on its way to your bank account.`,
        },
      });
      return payment;
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return null;
    throw e;
  }
}
