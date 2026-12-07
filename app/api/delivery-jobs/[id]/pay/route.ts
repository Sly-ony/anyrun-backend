import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { resolveDeliveryRequesterId } from "@/lib/deliveryAuth";
import { createDeliveryCheckout } from "@/lib/deliveryPaymentService";
import { readReturnUrl } from "@/lib/returnUrl";

interface Params {
  params: Promise<{ id: string }>;
}

// Returns a Stripe Checkout URL. The payment is recorded when Stripe's webhook confirms it.
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    const returnUrl = await readReturnUrl(request);

    const job = await prisma.deliveryJob.findUnique({ where: { id } });
    if (!job) throw new ApiError(404, "Delivery job not found.");

    const requesterId = await resolveDeliveryRequesterId(job);
    if (requesterId !== auth.accountProfileId) {
      throw new ApiError(403, "Only the requester of this delivery job can pay for it.");
    }
    if (!job.assigneeId) {
      throw new ApiError(409, "This delivery job has no assigned runner to pay yet.");
    }

    const user = await prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user) throw new ApiError(404, "User not found.");

    const { checkoutUrl, sessionId } = await createDeliveryCheckout(job.id, user.email, job.assigneeId, returnUrl);
    return NextResponse.json({ checkoutUrl, sessionId }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
