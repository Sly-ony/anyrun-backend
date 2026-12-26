import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { requireAdminCapability } from "@/lib/adminPermissions";
import { ApiError, handleApiError } from "@/lib/apiError";
import { logAdminAction } from "@/lib/auditLog";
import { loadCleaningErrand } from "@/lib/cleaning";

interface Params {
  params: Promise<{ id: string }>;
}

const schema = z.object({ subcontractorId: z.string().min(1) });

// Choose one interested subcontractor. The customer must have paid.
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    requireAdminCapability(auth, "MANAGE_CLEANING");
    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const { subcontractorId } = schema.parse(body);
    const errand = await loadCleaningErrand(id);
    const work = errand.cleaningWork;

    if (!work) throw new ApiError(409, "Publish the job to subcontractors first.");
    if (errand.status !== "ACCEPTED" || work.status === "COMPLETED" || work.status === "CANCELLED") {
      throw new ApiError(409, "A subcontractor can only be chosen before the work starts.");
    }
    if (!work.interests.some((i) => i.subcontractorId === subcontractorId)) {
      throw new ApiError(400, "That subcontractor has not shown interest in this job.");
    }
    const order = await prisma.orderTx.findUnique({ where: { sourceErrandId: id } });
    if (order?.escrowStatus !== "HELD") throw new ApiError(409, "The customer has not paid yet.");

    const person = await prisma.accountProfile.findUnique({
      where: { id: subcontractorId },
      select: { isActive: true, stripeAccountId: true },
    });
    if (!person?.isActive || !person.stripeAccountId) {
      throw new ApiError(409, "That subcontractor cannot be paid or is no longer active.");
    }

    const updated = await prisma.cleaningWork.update({
      where: { id: work.id },
      data: { status: "ASSIGNED", subcontractorId, assignedAt: new Date() },
    });
    await prisma.notification.create({
      data: {
        recipientId: subcontractorId,
        type: "GENERAL",
        title: "You have been chosen",
        message: "You were chosen for a cleaning job. Open it to see the address.",
      },
    });
    await logAdminAction(auth.accountProfileId, "CLEANING_ASSIGNED", "ErrandRequest", id, { subcontractorId });
    return NextResponse.json({ work: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
