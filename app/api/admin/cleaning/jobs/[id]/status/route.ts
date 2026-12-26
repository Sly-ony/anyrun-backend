import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { requireAdminCapability } from "@/lib/adminPermissions";
import { ApiError, handleApiError } from "@/lib/apiError";
import { logAdminAction } from "@/lib/auditLog";
import { loadCleaningErrand } from "@/lib/cleaning";
import { assertNoOpenErrandDispute } from "@/lib/disputeRules";
import { refundEscrow } from "@/lib/escrow";

interface Params {
  params: Promise<{ id: string }>;
}

const schema = z.object({ status: z.enum(["IN_PROGRESS", "DELIVERED", "CANCELLED"]) });

const ALLOWED_FROM = {
  IN_PROGRESS: ["ACCEPTED"],
  DELIVERED: ["IN_PROGRESS"],
  CANCELLED: ["OPEN", "ACCEPTED", "IN_PROGRESS"],
};

// The admin moves the job along. The customer still confirms COMPLETED, which pays the subcontractor.
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    requireAdminCapability(auth, "MANAGE_CLEANING");
    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const { status } = schema.parse(body);
    const errand = await loadCleaningErrand(id);
    await assertNoOpenErrandDispute(id);
    if (!ALLOWED_FROM[status].includes(errand.status)) {
      throw new ApiError(409, `Cannot move a job from ${errand.status} to ${status}.`);
    }
    if (status === "IN_PROGRESS") {
      const order = await prisma.orderTx.findUnique({ where: { sourceErrandId: id } });
      if (order?.escrowStatus !== "HELD") throw new ApiError(409, "The customer has not paid yet.");
      if (!errand.cleaningWork?.subcontractorId) throw new ApiError(409, "Choose a subcontractor first.");
    }

    await prisma.$transaction(async (tx) => {
      const changed = await tx.errandRequest.updateMany({
        where: { id, status: errand.status },
        data: { status, ...(status === "DELIVERED" ? { deliveredAt: new Date() } : {}) },
      });
      if (changed.count === 0) throw new ApiError(409, "This job was just changed. Refresh and try again.");
      await tx.errandEvent.create({
        data: { errandId: id, actorId: auth.accountProfileId, fromStatus: errand.status, toStatus: status },
      });
      if (status === "CANCELLED") {
        await tx.cleaningWork.updateMany({ where: { errandId: id }, data: { status: "CANCELLED" } });
      }
      await tx.notification.create({
        data: {
          recipientId: errand.customerId,
          type: "GENERAL",
          title: "Cleaning update",
          message:
            status === "DELIVERED" ? "Your cleaning is done. Please confirm it, or report a problem."
            : status === "CANCELLED" ? "Your cleaning request was cancelled."
            : "Your cleaning has started.",
          relatedErrandId: id,
        },
      });
    });

    let escrow: "REFUNDED" | "PENDING" | null = null;
    if (status === "CANCELLED") {
      try {
        escrow = (await refundEscrow(id)) ? "REFUNDED" : null;
      } catch (e) {
        console.error("Refund failed, will retry via cron:", id, e);
        escrow = "PENDING";
      }
    }

    await logAdminAction(auth.accountProfileId, "CLEANING_STATUS_CHANGED", "ErrandRequest", id, { status });
    return NextResponse.json({ errand: await prisma.errandRequest.findUnique({ where: { id } }), escrow });
  } catch (err) {
    return handleApiError(err);
  }
}
