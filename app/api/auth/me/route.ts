import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { handleApiError, ApiError } from "@/lib/apiError";
import { sanitizeUser } from "@/lib/user";
import { getRequirements } from "@/lib/verificationRequirements";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);

    const user = await prisma.user.findUnique({
      where: { id: auth.userId },
      include: { accountProfile: true },
    });
    if (!user || !user.accountProfile) {
      throw new ApiError(401, "Session is no longer valid.");
    }
    const profile = user.accountProfile;
    const isBusiness = profile.accountKind === "BUSINESS";
    const jobCategoryIds: string[] = profile.jobCategoryIds ?? [];

    const [verification, categoryRows] = await Promise.all([
      getRequirements(profile.id, profile.accountKind),
      jobCategoryIds.length > 0
        ? prisma.jobCategory.findMany({ where: { id: { in: jobCategoryIds } } })
        : [],
    ]);

    const byId = new Map(categoryRows.map((c) => [c.id, c]));
    const jobCategories = jobCategoryIds
      .map((id) => byId.get(id))
      .filter((c): c is NonNullable<typeof c> => !!c);

    const missing: string[] = [];
    if (!user.avatarUrl) missing.push("profilePicture");
    if (isBusiness && !profile.businessName) missing.push("businessDetails");
    for (const item of verification.items) {
      if (item.required && item.status !== "APPROVED") missing.push(item.key);
    }

    return NextResponse.json({
      user: sanitizeUser(user),
      profile,
      jobCategories,
      account: {
        kind: profile.accountKind,
        providesServices: true, // every account can provide; verification decides
        canProvideServices: verification.provider.complete,
        canPostJobs: verification.basic.complete,
        isAdmin: !!profile.adminRole,
      },
      onboarding: {
        missing,
        nextStep: missing[0] ?? null,
        // Drives the dashboard modal/loader and the verification page.
        verification,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
