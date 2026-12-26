import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { requireVerified } from "@/lib/verificationRequirements";
import { resolveDeliveryRequesterId } from "@/lib/deliveryAuth";
import { notifyDeliveryUpdate } from "@/lib/notificationService";

interface Params {
  params: Promise<{ id: string }>;
}

// A verified provider (provider tier: identity/right to work/insurance/payout account)
// claims an open delivery job. Find open jobs with GET /api/delivery-jobs?available=true.
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    await requireVerified(auth, "PROVIDER");

    const job = await prisma.deliveryJob.findUnique({ where: { id } });
    if (!job) throw new ApiError(404, "Delivery job not found.");
    if (job.status !== "REQUESTED") {
      throw new ApiError(409, "This delivery job is no longer available for assignment.");
    }
    if (job.assigneeId) {
      throw new ApiError(409, "This delivery job has already been assigned.");
    }

    const requesterId = await resolveDeliveryRequesterId(job);
    if (requesterId === auth.accountProfileId) {
      throw new ApiError(400, "You cannot take your own delivery job.");
    }

    const result = await prisma.deliveryJob.updateMany({
      where: { id, status: "REQUESTED", assigneeId: null },
      data: { status: "ASSIGNED", assigneeId: auth.accountProfileId },
    });
    if (result.count === 0) {
      throw new ApiError(409, "This delivery job was just assigned to someone else.");
    }

    const updated = await prisma.deliveryJob.findUnique({ where: { id } });
    if (updated) {
      try {
        await notifyDeliveryUpdate(updated, requesterId, "A runner has been assigned to your delivery.");
      } catch (e) {
        console.error("Failed to notify requester of delivery assignment:", e);
      }
    }
    return NextResponse.json({ job: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
