import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import prisma from "@/lib/prisma";
import { stripe } from "@/lib/payments/stripe";
import { confirmFunding } from "@/lib/escrow";
import { confirmDeliveryPayment } from "@/lib/deliveryPaymentService";

// Add this exact URL in Stripe (Developers > Webhooks) for the events:
//   checkout.session.completed, checkout.session.async_payment_succeeded, account.updated
// Local testing: stripe listen --forward-to localhost:3000/api/webhooks/stripe
export async function POST(request: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const signature = request.headers.get("stripe-signature");
  if (!secret || !signature) {
    return NextResponse.json({ error: "Webhook not configured." }, { status: 400 });
  }

  const rawBody = await request.text(); // must be the raw, unparsed body
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.metadata?.kind === "errand_funding") await confirmFunding(session);
      else if (session.metadata?.kind === "delivery_fee") await confirmDeliveryPayment(session);
    } else if (event.type === "account.updated") {
      const acct = event.data.object as Stripe.Account;
      await prisma.accountProfile.updateMany({
        where: { stripeAccountId: acct.id },
        data: {
          stripePayoutsEnabled: !!acct.payouts_enabled,
          stripeDetailsSubmitted: !!acct.details_submitted,
        },
      });
    }
  } catch (err) {
    // Non-2xx makes Stripe retry. Every handler above is idempotent, so retrying is safe.
    console.error("Error processing Stripe webhook:", event.type, err);
    return NextResponse.json({ error: "Processing failed." }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
