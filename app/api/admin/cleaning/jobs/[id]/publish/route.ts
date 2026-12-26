import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { requireAdminCapability } from "@/lib/adminPermissions";
import { ApiError, handleApiError } from "@/lib/apiError";
import { logAdminAction } from "@/lib/auditLog";
import { loadCleaningErrand, managedCategoryIds, requireCleaningCompany } from "@/lib/cleaning";
import { asLocation, asLocationArray } from "@/lib/json";
import { matchesAnyState } from "@/lib/region";

interface Params {
  params: Promise<{ id: string }>;
}

const schema = z.object({
  price: z.number().positive("Enter what the subcontractor will be paid.").max(1_000_000),
  details: z.string().trim().max(2000).optional(), // shown to subcontractors: no customer details
});

// Post an agreed job to subcontractors (feed + dashboard). Call again to edit while it is open.
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    requireAdminCapability(auth, "MANAGE_CLEANING");
    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const d = schema.parse(body);
    const company = await requireCleaningCompany();
    const errand = await loadCleaningErrand(id);

    if (errand.status !== "ACCEPTED" || errand.agreedPrice == null) {
      throw new ApiError(409, "Agree the price with the customer first.");
    }
    if (d.price > errand.agreedPrice) {
      throw new ApiError(400, "The subcontractor's pay cannot be more than the customer's price.");
    }
    if (errand.cleaningWork && errand.cleaningWork.status !== "OPEN") {
      throw new ApiError(409, "A subcontractor has already been chosen for this job.");
    }

    const work = await prisma.cleaningWork.upsert({
      where: { errandId: id },
      create: { errandId: id, price: d.price, details: d.details },
      update: { price: d.price, details: d.details },
    });

    // Notify only on the first publish, not on edits.
    if (!errand.cleaningWork) {
      try {
        const categoryIds = await managedCategoryIds();
        const location = asLocation(errand.location);
        const all = await prisma.accountProfile.findMany({
          where: { jobCategoryIds: { hasSome: categoryIds }, isActive: true, deletedAt: null, id: { notIn: [company.id, errand.customerId] } },
          select: { id: true, serviceRegions: true },
        });
        const nearby = all.filter((c) => {
          const regions = asLocationArray(c.serviceRegions);
          return regions.length === 0 || matchesAnyState(regions, [location.state]);
        });
        await prisma.notification.createMany({
          data: nearby.map((c) => ({
            recipientId: c.id,
            type: "GENERAL" as const,
            title: "New cleaning work near you",
            message: `Cleaning work in ${location.city}: £${d.price.toFixed(2)}.`,
          })),
        });
      } catch (e) {
        console.error("Failed to notify subcontractors:", e);
      }
    }

    await logAdminAction(auth.accountProfileId, "CLEANING_PUBLISHED", "ErrandRequest", id, { price: d.price });
    return NextResponse.json({ work }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
