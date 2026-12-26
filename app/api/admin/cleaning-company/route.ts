import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { requireSuperAdmin } from "@/lib/adminPermissions";
import { ApiError, handleApiError } from "@/lib/apiError";
import { assertNoOtherCleaningProvider } from "@/lib/adminBusinesses";
import { getCleaningCompany } from "@/lib/cleaning";
import { logAdminAction } from "@/lib/auditLog";

const schema = z.object({ accountProfileId: z.string().min(1) });

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    requireSuperAdmin(auth);
    return NextResponse.json({ company: await getCleaningCompany() });
  } catch (err) {
    return handleApiError(err);
  }
}

// Appoint the one business that handles all cleaning (create it first with POST /api/admin/businesses).
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    requireSuperAdmin(auth);
    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const { accountProfileId } = schema.parse(body);

    const profile = await prisma.accountProfile.findFirst({
      where: { id: accountProfileId, accountKind: "BUSINESS", isActive: true, deletedAt: null },
    });
    if (!profile) throw new ApiError(404, "Business not found.");
    await assertNoOtherCleaningProvider(profile.id);

    if (!profile.roles.includes("CLEANING_PROVIDER")) {
      await prisma.accountProfile.update({
        where: { id: profile.id },
        data: { roles: { set: [...profile.roles, "CLEANING_PROVIDER"] } },
      });
    }
    await logAdminAction(auth.accountProfileId, "CLEANING_COMPANY_SET", "AccountProfile", profile.id);
    return NextResponse.json({ company: { id: profile.id } });
  } catch (err) {
    return handleApiError(err);
  }
}
