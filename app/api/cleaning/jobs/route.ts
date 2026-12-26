import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { isCleaningCompany, managedCategoryIds } from "@/lib/cleaning";
import { asLocation, asLocationArray } from "@/lib/json";
import { matchesAnyState } from "@/lib/region";
import { parsePagination } from "@/lib/pagination";

const offerSchema = z.object({
  errandId: z.string().min(1),
  price: z.number().positive("Enter what the cleaner will be paid.").max(1_000_000),
  details: z.string().trim().max(2000).optional(),
});

// Company only: pass an agreed customer job to the cleaners (or change the offer while it is open).
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!(await isCleaningCompany(auth.accountProfileId))) {
      throw new ApiError(403, "Only the cleaning company can do this.");
    }
    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const d = offerSchema.parse(body);

    const errand = await prisma.errandRequest.findUnique({
      where: { id: d.errandId },
      include: { cleaningWork: true },
    });
    if (!errand || !errand.isCleaning || errand.runnerId !== auth.accountProfileId) {
      throw new ApiError(404, "Cleaning job not found.");
    }
    if (errand.status !== "ACCEPTED" || errand.agreedPrice == null) {
      throw new ApiError(409, "Agree the price with the customer first.");
    }
    if (d.price > errand.agreedPrice) {
      throw new ApiError(400, "The cleaner's pay cannot be more than the customer's price.");
    }
    if (errand.cleaningWork && errand.cleaningWork.status !== "OPEN") {
      throw new ApiError(409, "A cleaner has already been chosen for this job.");
    }

    const work = await prisma.cleaningWork.upsert({
      where: { errandId: errand.id },
      create: { errandId: errand.id, price: d.price, details: d.details },
      update: { price: d.price, details: d.details },
    });

    // Tell cleaners in the job's county/region.
    try {
      const categoryIds = await managedCategoryIds();
      const state = asLocation(errand.location).state;
      const cleaners = await prisma.accountProfile.findMany({
        where: {
          jobCategoryIds: { hasSome: categoryIds },
          isActive: true,
          deletedAt: null,
          id: { not: auth.accountProfileId },
        },
        select: { id: true, serviceRegions: true },
      });
      const nearby = cleaners.filter((c) => matchesAnyState(asLocationArray(c.serviceRegions), [state]));
      if (nearby.length > 0) {
        await prisma.notification.createMany({
          data: nearby.map((c) => ({
            recipientId: c.id,
            type: "GENERAL" as const,
            title: "New cleaning work near you",
            message: `Cleaning work in ${asLocation(errand.location).city}: £${d.price.toFixed(2)}.`,
          })),
        });
      }
    } catch (e) {
      console.error("Failed to notify cleaners:", e);
    }

    return NextResponse.json({ work }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

// Company: every job it has offered, with who is interested.
// Cleaner: open work in their region(s) plus work assigned to them.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const me = auth.accountProfileId;
    const { searchParams } = new URL(request.url);
    const { skip, take, page, pageSize } = parsePagination(searchParams);

    if (await isCleaningCompany(me)) {
      const [works, total] = await Promise.all([
        prisma.cleaningWork.findMany({
          include: { errand: true, interests: true },
          orderBy: { createdAt: "desc" },
          skip,
          take,
        }),
        prisma.cleaningWork.count(),
      ]);
      const ids = [...new Set(works.flatMap((w) => w.interests.map((i) => i.subcontractorId)))];
      const people = await prisma.accountProfile.findMany({
        where: { id: { in: ids } },
        select: { id: true, serviceRegions: true, user: { select: { name: true, phone: true, email: true } } },
      });
      const byId = new Map(people.map((p) => [p.id, p]));
      const items = works.map((w) => ({
        ...w,
        interests: w.interests.map((i) => {
          const p = byId.get(i.subcontractorId);
          return {
            subcontractorId: i.subcontractorId,
            name: p?.user.name ?? null,
            phone: p?.user.phone ?? null,
            email: p?.user.email ?? null,
            serviceRegions: asLocationArray(p?.serviceRegions),
            createdAt: i.createdAt,
          };
        }),
      }));
      return NextResponse.json({ role: "COMPANY", items, page, pageSize, total });
    }

    const profile = await prisma.accountProfile.findUnique({
      where: { id: me },
      select: { jobCategoryIds: true, serviceRegions: true },
    });
    const categoryIds = await managedCategoryIds();
    if (!profile?.jobCategoryIds.some((id) => categoryIds.includes(id))) {
      throw new ApiError(403, "Select the cleaning category to see cleaning work.");
    }
    const states = asLocationArray(profile.serviceRegions).map((r) => r.state);

    const works = await prisma.cleaningWork.findMany({
      where: { OR: [{ status: "OPEN" }, { subcontractorId: me }] },
      include: { errand: true, interests: { where: { subcontractorId: me } } },
      orderBy: { createdAt: "desc" },
      take: 500,
    });
    const visible = works.filter(
      (w) => w.subcontractorId === me || states.includes(asLocation(w.errand.location).state)
    );
    const items = visible.slice(skip, skip + take).map((w) => {
      const mine = w.subcontractorId === me;
      const l = asLocation(w.errand.location);
      return {
        id: w.id,
        status: w.status,
        price: w.price,
        details: w.details,
        cleaningType: w.errand.cleaningType,
        deadline: w.errand.deadline,
        area: {
          state: l.state,
          city: l.city,
          postcodeArea: l.postalCode ? l.postalCode.trim().split(/\s+/)[0] : null,
        },
        // Street address only once chosen. The customer's identity is never shared.
        address: mine ? w.errand.serviceAddress : null,
        interested: w.interests.length > 0,
        assignedToMe: mine,
      };
    });
    return NextResponse.json({ role: "SUBCONTRACTOR", items, page, pageSize, total: visible.length });
  } catch (err) {
    return handleApiError(err);
  }
}
