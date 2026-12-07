import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { hasCapability } from "@/lib/adminPermissions";
import { ApiError, handleApiError } from "@/lib/apiError";
import { createDisputeSchema } from "@/lib/validation/dispute";
import { parsePagination } from "@/lib/pagination";
import { resolveDeliveryRequesterId } from "@/lib/deliveryAuth";
import { notifyDisputeUpdate } from "@/lib/notificationService";
import type { Prisma } from "@prisma/client";

// Either side of a job (the one who hired and the one who does the work) can report a problem.
// For jobs and deliveries the server checks you are a party and works out the other party itself.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const me = auth.accountProfileId;

    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const data = createDisputeSchema.parse(body);

    let againstId: string | undefined = data.againstId;

    if (data.relatedType === "ERRAND") {
      const errand = await prisma.errandRequest.findUnique({ where: { id: data.relatedId! } });
      if (!errand) throw new ApiError(404, "Job not found.");
      const isCustomer = errand.customerId === me;
      const isRunner = errand.runnerId === me;
      if (!isCustomer && !isRunner) throw new ApiError(403, "You are not a party to this job.");
      if (!errand.runnerId) throw new ApiError(409, "This job has no other party yet.");
      againstId = isCustomer ? errand.runnerId : errand.customerId;
    } else if (data.relatedType === "DELIVERY_JOB") {
      const job = await prisma.deliveryJob.findUnique({ where: { id: data.relatedId! } });
      if (!job) throw new ApiError(404, "Delivery job not found.");
      const requesterId = await resolveDeliveryRequesterId(job);
      const isRequester = requesterId === me;
      const isAssignee = job.assigneeId === me;
      if (!isRequester && !isAssignee) throw new ApiError(403, "You are not a party to this delivery job.");
      if (!job.assigneeId) throw new ApiError(409, "This delivery job has no other party yet.");
      againstId = isRequester ? job.assigneeId : requesterId;
    } else if (againstId) {
      const exists = await prisma.accountProfile.findUnique({ where: { id: againstId }, select: { id: true } });
      if (!exists) throw new ApiError(404, "The account you are reporting does not exist.");
    }

    if (data.relatedId) {
      const mineOpen = await prisma.dispute.findFirst({
        where: {
          relatedType: data.relatedType,
          relatedId: data.relatedId,
          raisedById: me,
          status: { in: ["OPEN", "IN_REVIEW"] },
        },
        select: { id: true },
      });
      if (mineOpen) throw new ApiError(409, "You already have an open dispute on this.");
    }

    const dispute = await prisma.dispute.create({
      data: {
        raisedById: me,
        againstId,
        relatedType: data.relatedType,
        relatedId: data.relatedId,
        subject: data.subject,
        description: data.description,
        evidenceUrls: data.evidenceUrls ?? [],
        status: "OPEN",
      },
    });

    if (againstId) {
      try {
        await notifyDisputeUpdate(
          againstId,
          "A problem was reported on something you are part of. It is paused while our team reviews it."
        );
      } catch (e) {
        console.error("Failed to notify the other party of the dispute:", e);
      }
    }

    return NextResponse.json({ dispute }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const { searchParams } = new URL(request.url);
    const { skip, take, page, pageSize } = parsePagination(searchParams);
    const statusParam = searchParams.get("status") ?? undefined;

    const canManage = hasCapability(auth.adminRole, "MANAGE_DISPUTES");

    const where: Prisma.DisputeWhereInput = {
      ...(canManage ? {} : { OR: [{ raisedById: auth.accountProfileId }, { againstId: auth.accountProfileId }] }),
      ...(statusParam ? { status: statusParam as Prisma.EnumDisputeStatusFilter["equals"] } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.dispute.findMany({ where, orderBy: { createdAt: "desc" }, skip, take }),
      prisma.dispute.count({ where }),
    ]);

    return NextResponse.json({ items, page, pageSize, total });
  } catch (err) {
    return handleApiError(err);
  }
}
