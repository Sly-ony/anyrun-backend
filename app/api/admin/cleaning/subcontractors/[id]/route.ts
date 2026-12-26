import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { requireAdminCapability } from "@/lib/adminPermissions";
import { ApiError, handleApiError } from "@/lib/apiError";
import { sanitizeUser } from "@/lib/user";
import { isSubcontractor } from "@/lib/cleaning";
import { getRequirements } from "@/lib/verificationRequirements";

interface Params {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    requireAdminCapability(auth, "MANAGE_CLEANING");

    const found = await prisma.accountProfile.findUnique({ where: { id }, include: { user: true } });
    if (!found || found.deletedAt || !(await isSubcontractor(id))) {
      throw new ApiError(404, "Subcontractor not found.");
    }
    const { user, ...profile } = found;

    const [verification, documents, work] = await Promise.all([
      getRequirements(id, profile.accountKind),
      prisma.verification.findMany({ where: { accountProfileId: id }, orderBy: { submittedAt: "desc" } }),
      prisma.cleaningWork.findMany({ where: { subcontractorId: id }, orderBy: { createdAt: "desc" } }),
    ]);

    return NextResponse.json({ user: sanitizeUser(user), profile, verification, documents, work });
  } catch (err) {
    return handleApiError(err);
  }
}
