import Stripe from "stripe";

let client: Stripe | null = null;

/** Lazily created so `next build` works without the secret in the environment. */
export function stripe(): Stripe {
  if (!client) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error("STRIPE_SECRET_KEY environment variable is not set.");
    client = new Stripe(key);
  }
  return client;
}

export const toPence = (amount: number) => Math.round(amount * 100);

export function appUrl(path: string): string {
  const base = (process.env.APP_URL ?? "https://app.anyrun.co.uk").replace(/\/$/, "");
  return `${base}${path}`;
}

export async function createCheckout(params: {
  amountPence: number;
  description: string;
  customerEmail: string;
  transferGroup: string;
  metadata: Record<string, string>;
  successUrl: string;
  cancelUrl: string;
}) {
  return stripe().checkout.sessions.create({
    mode: "payment",
    customer_email: params.customerEmail,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "gbp",
          unit_amount: params.amountPence,
          product_data: { name: params.description },
        },
      },
    ],
    payment_intent_data: { transfer_group: params.transferGroup, metadata: params.metadata },
    metadata: params.metadata,
    success_url: params.successUrl,
    cancel_url: params.cancelUrl,
  });
}

/** Moves money from the platform balance to a provider's connected account. */
export async function transferToProvider(params: {
  amountPence: number;
  destinationAccountId: string;
  transferGroup: string;
  sourceChargeId?: string | null;
  idempotencyKey: string;
  metadata?: Record<string, string>;
}) {
  return stripe().transfers.create(
    {
      amount: params.amountPence,
      currency: "gbp",
      destination: params.destinationAccountId,
      transfer_group: params.transferGroup,
      ...(params.sourceChargeId ? { source_transaction: params.sourceChargeId } : {}),
      metadata: params.metadata,
    },
    { idempotencyKey: params.idempotencyKey }
  );
}

export async function refundPayment(params: {
  paymentIntentId: string;
  amountPence?: number;
  idempotencyKey: string;
}) {
  return stripe().refunds.create(
    {
      payment_intent: params.paymentIntentId,
      ...(params.amountPence ? { amount: params.amountPence } : {}),
    },
    { idempotencyKey: params.idempotencyKey }
  );
}

export function idOf(v: string | { id: string } | null | undefined): string | null {
  if (!v) return null;
  return typeof v === "string" ? v : v.id;
}
