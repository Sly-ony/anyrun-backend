import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { requireAdminCapability } from "@/lib/adminPermissions";
import { ApiError, handleApiError } from "@/lib/apiError";
import { reviewVerificationSchema } from "@/lib/validation/verification";
import { notifyVerificationReviewed } from "@/lib/notificationService";
import { logAdminAction } from "@/lib/auditLog";

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    requireAdminCapability(auth, "MANAGE_VERIFICATIONS");

    const verification = await prisma.verification.findUnique({ where: { id } });
    if (!verification) throw new ApiError(404, "Verification not found.");
    if (verification.status !== "PENDING") {
      throw new ApiError(409, "Only a PENDING verification can be reviewed.");
    }

    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const { decision, rejectionReason } = reviewVerificationSchema.parse(body);

    const updated = await prisma.$transaction(async (tx) => {
      const updated = await tx.verification.update({
        where: { id },
        data: {
          status: decision,
          rejectionReason: decision === "REJECTED" ? rejectionReason : null,
          reviewedBy: auth.accountProfileId,
          reviewedAt: new Date(),
        },
      });
      if (verification.type === "PROVIDER_COMPLIANCE") {
        await tx.accountProfile.update({
          where: { id: verification.accountProfileId },
          data: { canProvideServices: decision === "APPROVED" },
        });
      }
      return updated;
    });

    let label = "job category";
    if (verification.type === "BUSINESS") label = "business";
    else if (verification.type === "PROVIDER_COMPLIANCE") label = "VAT and insurance";
    else if (verification.jobCategoryId) {
      label =
        (await prisma.jobCategory.findUnique({ where: { id: verification.jobCategoryId } }))
          ?.name ?? label;
    }

    try {
      await notifyVerificationReviewed(
        verification.accountProfileId,
        decision === "APPROVED",
        label
      );
    } catch (e) {
      console.error("Failed to notify submitter of verification decision:", e);
    }

    await logAdminAction(auth.accountProfileId, "VERIFICATION_REVIEWED", "Verification", id, {
      decision,
      rejectionReason: rejectionReason ?? null,
    });

    return NextResponse.json({ verification: updated });
  } catch (err) {
    return handleApiError(err);
  }
}