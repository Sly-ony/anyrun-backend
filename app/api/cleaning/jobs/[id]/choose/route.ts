import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { isCleaningCompany } from "@/lib/cleaning";

interface Params {
  params: Promise<{ id: string }>;
}

const schema = z.object({ subcontractorId: z.string().min(1) });

// Company picks one interested cleaner. The customer must have paid first.
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    if (!(await isCleaningCompany(auth.accountProfileId))) {
      throw new ApiError(403, "Only the cleaning company can do this.");
    }
    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const { subcontractorId } = schema.parse(body);

    const work = await prisma.cleaningWork.findUnique({
      where: { id },
      include: { errand: true, interests: true },
    });
    if (!work) throw new ApiError(404, "Cleaning work not found.");
    if (work.errand.status !== "ACCEPTED" || work.status === "COMPLETED" || work.status === "CANCELLED") {
      throw new ApiError(409, "A cleaner can only be chosen before the work starts.");
    }
    if (!work.interests.some((i) => i.subcontractorId === subcontractorId)) {
      throw new ApiError(400, "That cleaner has not shown interest in this work.");
    }
    const order = await prisma.orderTx.findUnique({ where: { sourceErrandId: work.errandId } });
    if (order?.escrowStatus !== "HELD") {
      throw new ApiError(409, "The customer has not paid yet.");
    }
    const cleaner = await prisma.accountProfile.findUnique({
      where: { id: subcontractorId },
      select: { isActive: true, stripeAccountId: true },
    });
    if (!cleaner?.isActive || !cleaner.stripeAccountId) {
      throw new ApiError(409, "That cleaner cannot be paid or is no longer active.");
    }

    const updated = await prisma.cleaningWork.update({
      where: { id },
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
    return NextResponse.json({ work: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
