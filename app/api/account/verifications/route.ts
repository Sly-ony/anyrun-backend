import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { submitVerificationSchema, companyRegion } from "@/lib/validation/verificationSubmit";
import { definitionsFor } from "@/lib/verificationRequirements";

// Submit (or resubmit) ONE checklist item. Pending items are corrected in place;
// approved, unexpired items can't be replaced; rejected/expired ones open a new review.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const d = submitVerificationSchema.parse(body);

    const def = definitionsFor(auth.accountKind).find((x) => x.submitType === d.type);
    if (!def) throw new ApiError(400, "That document is not required for your account type.");

    const latest = await prisma.verification.findFirst({
      where: { accountProfileId: auth.accountProfileId, type: { in: def.types } },
      orderBy: { submittedAt: "desc" },
    });
    const liveApproved =
      latest?.status === "APPROVED" && (!latest.expiresAt || latest.expiresAt.getTime() > Date.now());
    if (liveApproved) throw new ApiError(409, "This item is already approved.");

    const data = {
      documents: d.documents,
      documentType: d.documentType ?? null,
      expiresAt: d.expiresAt ?? null,
      notes: d.notes ?? null,
    };

    const verification = await prisma.$transaction(async (tx) => {
      if (d.type === "COMPANY_REGISTRATION") {
        const clash = await tx.accountProfile.findFirst({
          where: { companyRegistrationNumber: d.companyRegistrationNumber, id: { not: auth.accountProfileId } },
          select: { id: true },
        });
        if (clash) throw new ApiError(409, "That company registration number is already registered.");
        await tx.accountProfile.update({
          where: { id: auth.accountProfileId },
          data: { companyRegistrationNumber: d.companyRegistrationNumber, ...(d.vatNumber ? { vatNumber: d.vatNumber } : {}) },
        });
      }
      return latest?.status === "PENDING"
        ? tx.verification.update({ where: { id: latest.id }, data: { ...data, submittedAt: new Date() } })
        : tx.verification.create({
            data: { accountProfileId: auth.accountProfileId, type: d.type, status: "PENDING", ...data },
          });
    });

    return NextResponse.json(
      {
        verification,
        ...(d.companyRegistrationNumber ? { registeredIn: companyRegion(d.companyRegistrationNumber) } : {}),
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
