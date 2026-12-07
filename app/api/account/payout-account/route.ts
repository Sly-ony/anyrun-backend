import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { stripe, appUrl } from "@/lib/payments/stripe";
import { readReturnUrl, withParams } from "@/lib/returnUrl";

// POST: start (or resume) Stripe's hosted onboarding where the user enters their bank details.
// Returns { url }: redirect the browser there. Stripe sends them back to the return URL.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const returnUrl = await readReturnUrl(request);
    const [profile, user] = await Promise.all([
      prisma.accountProfile.findUnique({ where: { id: auth.accountProfileId } }),
      prisma.user.findUnique({ where: { id: auth.userId } }),
    ]);
    if (!profile || !user) throw new ApiError(404, "Account not found.");

    let accountId = profile.stripeAccountId;
    if (!accountId) {
      const account = await stripe().accounts.create({
        type: "express",
        country: "GB",
        email: user.email,
        business_type: profile.accountKind === "BUSINESS" ? "company" : "individual",
        capabilities: { transfers: { requested: true } },
        metadata: { accountProfileId: profile.id },
      });
      accountId = account.id;
      await prisma.accountProfile.update({
        where: { id: profile.id },
        data: { stripeAccountId: accountId },
      });
    }

    const link = await stripe().accountLinks.create({
      account: accountId,
      type: "account_onboarding",
      refresh_url: returnUrl ? withParams(returnUrl, { stripe: "refresh" }) : appUrl("/settings/payouts?stripe=refresh"),
      return_url: returnUrl ? withParams(returnUrl, { stripe: "return" }) : appUrl("/settings/payouts?stripe=return"),
    });
    return NextResponse.json({ url: link.url });
  } catch (err) {
    return handleApiError(err);
  }
}

// GET: current payout status, refreshed from Stripe (call this when the user returns from onboarding).
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const profile = await prisma.accountProfile.findUnique({ where: { id: auth.accountProfileId } });
    if (!profile) throw new ApiError(404, "Account not found.");
    if (!profile.stripeAccountId) {
      return NextResponse.json({ status: "NOT_STARTED", payoutsEnabled: false, detailsSubmitted: false });
    }

    const account = await stripe().accounts.retrieve(profile.stripeAccountId);
    await prisma.accountProfile.update({
      where: { id: profile.id },
      data: {
        stripePayoutsEnabled: !!account.payouts_enabled,
        stripeDetailsSubmitted: !!account.details_submitted,
      },
    });

    return NextResponse.json({
      status: account.payouts_enabled ? "ACTIVE" : account.details_submitted ? "PENDING" : "INCOMPLETE",
      payoutsEnabled: !!account.payouts_enabled,
      detailsSubmitted: !!account.details_submitted,
      requirementsDue: account.requirements?.currently_due ?? [],
    });
  } catch (err) {
    return handleApiError(err);
  }
}
