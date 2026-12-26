import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { requireVerified } from "@/lib/verificationRequirements";
import { isCleaningCompany, managedCategoryIds } from "@/lib/cleaning";

interface Params {
  params: Promise<{ id: string }>;
}

// A cleaner says "I'm interested" at the company's price. No negotiation.
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    const me = auth.accountProfileId;
    if (await isCleaningCompany(me)) throw new ApiError(400, "The company cannot apply for its own work.");
    await requireVerified(auth, "PROVIDER");

    const [profile, categoryIds, work] = await Promise.all([
      prisma.accountProfile.findUnique({ where: { id: me }, select: { jobCategoryIds: true } }),
      managedCategoryIds(),
      prisma.cleaningWork.findUnique({ where: { id } }),
    ]);
    if (!profile?.jobCategoryIds.some((c) => categoryIds.includes(c))) {
      throw new ApiError(403, "Select the cleaning category first.");
    }
    if (!work) throw new ApiError(404, "Cleaning work not found.");
    if (work.status !== "OPEN") throw new ApiError(409, "This work is no longer open.");

    const interest = await prisma.cleaningInterest.upsert({
      where: { workId_subcontractorId: { workId: id, subcontractorId: me } },
      create: { workId: id, subcontractorId: me },
      update: {},
    });
    return NextResponse.json({ interest }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
