import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { requireAdminCapability } from "@/lib/adminPermissions";
import { ApiError, handleApiError } from "@/lib/apiError";
import { releaseEscrow, refundEscrow } from "@/lib/escrow";
import { notifyDisputeUpdate } from "@/lib/notificationService";
import { logAdminAction } from "@/lib/auditLog";

interface Params {
  params: Promise<{ id: string }>;
}

const schema = z
  .object({
    outcome: z.enum(["RELEASE_TO_PROVIDER", "REFUND_CUSTOMER", "SPLIT"]),
    providerShare: z.number().positive().optional(), // gross £ for the provider when outcome = SPLIT
    resolutionNotes: z.string().trim().min(3, "resolutionNotes is required."),
  })
  .refine((d) => d.outcome !== "SPLIT" || d.providerShare !== undefined, {
    message: "providerShare is required for a SPLIT outcome.",
    path: ["providerShare"],
  });

const OPEN = ["OPEN", "IN_REVIEW"] as const;

// Settles a disputed job AND moves the money in one step:
//   RELEASE_TO_PROVIDER -> job COMPLETED, provider paid (minus commission)
//   REFUND_CUSTOMER     -> job CANCELLED, customer refunded in full
//   SPLIT               -> job COMPLETED, provider paid providerShare (minus commission), rest refunded
// Stripe is called first; if it fails nothing is changed and the admin can retry.
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    requireAdminCapability(auth, "MANAGE_DISPUTES");

    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const { outcome, providerShare, resolutionNotes } = schema.parse(body);

    const errand = await prisma.errandRequest.findUnique({ where: { id } });
    if (!errand) throw new ApiError(404, "Errand request not found.");
    if (!["ACCEPTED", "IN_PROGRESS", "DELIVERED"].includes(errand.status)) {
      throw new ApiError(409, `This job is already ${errand.status}.`);
    }

    const disputes = await prisma.dispute.findMany({
      where: { relatedType: "ERRAND", relatedId: id, status: { in: [...OPEN] } },
    });
    if (disputes.length === 0) throw new ApiError(409, "There is no open dispute on this job.");

    const order = await prisma.orderTx.findUnique({ where: { sourceErrandId: id } });
    const held = order?.escrowStatus === "HELD";

    if (outcome === "SPLIT") {
      if (!order || !held) throw new ApiError(409, "A split needs held money, and this job has none.");
      if (providerShare! >= order.amount) {
        throw new ApiError(400, "providerShare must be less than the job price. Use RELEASE_TO_PROVIDER instead.");
      }
    }

    let escrow: unknown = null;
    if (held) {
      try {
        if (outcome === "REFUND_CUSTOMER") escrow = await refundEscrow(id);
        else escrow = await releaseEscrow(id, outcome === "SPLIT" ? providerShare : undefined);
      } catch (e) {
        if (e instanceof ApiError) throw e;
        throw new ApiError(
          502,
          `Stripe could not move the money (${e instanceof Error ? e.message : "unknown error"}). Nothing was changed, so you can try again.`
        );
      }
    }

    const toStatus = outcome === "REFUND_CUSTOMER" ? "CANCELLED" : "COMPLETED";
    const resolved = await prisma.$transaction(async (tx) => {
      const changed = await tx.errandRequest.updateMany({
        where: { id, status: errand.status },
        data: { status: toStatus },
      });
      if (changed.count === 0) throw new ApiError(409, "This job was just changed. Refresh and try again.");
      await tx.errandEvent.create({
        data: {
          errandId: id,
          actorId: auth.accountProfileId,
          fromStatus: errand.status,
          toStatus,
          note: `Dispute resolved by admin (${outcome}): ${resolutionNotes}`,
        },
      });
      await tx.dispute.updateMany({
        where: { id: { in: disputes.map((d) => d.id) } },
        data: { status: "RESOLVED", resolutionNotes, resolvedAt: new Date() },
      });
      return tx.dispute.findMany({ where: { id: { in: disputes.map((d) => d.id) } } });
    });

    const message = `The dispute on your job was resolved (${
      outcome === "REFUND_CUSTOMER" ? "customer refunded" : outcome === "SPLIT" ? "payment split" : "provider paid"
    }): ${resolutionNotes}`;
    for (const recipient of [errand.customerId, errand.runnerId]) {
      if (!recipient) continue;
      try {
        await notifyDisputeUpdate(recipient, message);
      } catch (e) {
        console.error("Failed to notify dispute party:", e);
      }
    }

    await logAdminAction(auth.accountProfileId, "DISPUTE_ESCROW_RESOLVED", "ErrandRequest", id, {
      outcome,
      providerShare: providerShare ?? null,
      resolutionNotes,
      disputeIds: disputes.map((d) => d.id),
    });

    const updated = await prisma.errandRequest.findUnique({ where: { id } });
    return NextResponse.json({ errand: updated, disputes: resolved, escrow });
  } catch (err) {
    return handleApiError(err);
  }
}
