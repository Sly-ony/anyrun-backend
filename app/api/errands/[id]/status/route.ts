import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { errandStatusChangeSchema } from "@/lib/validation/errand";
import { checkErrandTransition } from "@/lib/errandStateMachine";
import { assertNoOpenErrandDispute } from "@/lib/disputeRules";
import { releaseEscrow, refundEscrow } from "@/lib/escrow";

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);

    const errand = await prisma.errandRequest.findUnique({ where: { id } });
    if (!errand) throw new ApiError(404, "Errand request not found.");

    const isCustomer = errand.customerId === auth.accountProfileId;
    const isProvider = errand.runnerId === auth.accountProfileId;
    if (!isCustomer && !isProvider) {
      throw new ApiError(403, "You are not a party to this job.");
    }

    await assertNoOpenErrandDispute(id);

    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const { status: nextStatus } = errandStatusChangeSchema.parse(body);

    const actor: "customer" | "provider" = isCustomer ? "customer" : "provider";
    const error = checkErrandTransition(errand.status, nextStatus, actor);
    if (error) throw new ApiError(409, error);

    // Jobs agreed in chat must be funded (money held) before work can start.
    if (errand.status === "ACCEPTED" && nextStatus === "IN_PROGRESS" && errand.agreedPrice != null) {
      const order = await prisma.orderTx.findUnique({ where: { sourceErrandId: id } });
      if (!order || order.escrowStatus !== "HELD") {
        throw new ApiError(
          409,
          "The customer has not paid yet. Wait until the payment is held before you start work."
        );
      }
    }

    if (errand.isCleaning && nextStatus === "IN_PROGRESS") {
      const work = await prisma.cleaningWork.findUnique({ where: { errandId: id } });
      if (!work?.subcontractorId) throw new ApiError(409, "Choose a cleaner before starting this job.");
    }

    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.errandRequest.updateMany({
        where: { id, status: errand.status },
        data: {
          status: nextStatus,
          ...(nextStatus === "DELIVERED" ? { deliveredAt: new Date() } : {}),
        },
      });
      if (changed.count === 0) {
        throw new ApiError(409, "This job was just changed. Refresh and try again.");
      }
      await tx.errandEvent.create({
        data: {
          errandId: id,
          actorId: auth.accountProfileId,
          fromStatus: errand.status,
          toStatus: nextStatus,
        },
      });
      return tx.errandRequest.findUnique({ where: { id } });
    });

    if (nextStatus === "CANCELLED" && errand.status === "OPEN" && errand.sourcePostId) {
      await prisma.post.updateMany({ where: { id: errand.sourcePostId, type: "NEED" }, data: { status: "CLOSED" } });
    }

    if (nextStatus === "CANCELLED") {
      await prisma.cleaningWork.updateMany({ where: { errandId: id }, data: { status: "CANCELLED" } });
    }

    // Money moves after the status change is saved. If Stripe is unavailable the job still
    // completes/cancels and the daily cron retries the money movement (escrow stays HELD).
    // escrow: "RELEASED" | "REFUNDED" | "PENDING" (will retry) | null (nothing held)
    let escrow: "RELEASED" | "REFUNDED" | "PENDING" | null = null;
    try {
      if (nextStatus === "COMPLETED") escrow = (await releaseEscrow(id)) ? "RELEASED" : null;
      else if (nextStatus === "CANCELLED") escrow = (await refundEscrow(id)) ? "REFUNDED" : null;
    } catch (e) {
      console.error("Escrow movement failed, will retry via cron:", id, e);
      escrow = "PENDING";
    }

    return NextResponse.json({ errand: updated, escrow });
  } catch (err) {
    return handleApiError(err);
  }
}
