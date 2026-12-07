import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { createFundingSession } from "@/lib/escrow";
import { assertNoOpenErrandDispute } from "@/lib/disputeRules";
import { requireVerified } from "@/lib/verificationRequirements";
import { readReturnUrl } from "@/lib/returnUrl";

interface Params {
  params: Promise<{ id: string }>;
}

// Returns a Stripe Checkout URL. The job becomes funded (escrow HELD) when Stripe's webhook
// confirms the payment: poll GET /api/errands/{id} until escrowStatus is "HELD".
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    await requireVerified(auth, "BASIC");
    const returnUrl = await readReturnUrl(request); // optional { returnUrl } from a mobile app

    const errand = await prisma.errandRequest.findUnique({ where: { id } });
    if (!errand) throw new ApiError(404, "Job not found.");
    if (errand.customerId !== auth.accountProfileId) {
      throw new ApiError(403, "Only the customer can pay for this job.");
    }
    if (errand.status !== "ACCEPTED") {
      throw new ApiError(409, "A job can only be funded after the price is agreed and before work starts.");
    }

    await assertNoOpenErrandDispute(id);

    const user = await prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user) throw new ApiError(404, "User not found.");

    const { checkoutUrl, sessionId } = await createFundingSession(errand, user.email, returnUrl);
    return NextResponse.json({ checkoutUrl, sessionId }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
