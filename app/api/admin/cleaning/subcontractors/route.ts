import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { requireAdminCapability } from "@/lib/adminPermissions";
import { handleApiError } from "@/lib/apiError";
import { parsePagination } from "@/lib/pagination";
import { managedCategoryIds, getCleaningCompany } from "@/lib/cleaning";
import { asLocationArray } from "@/lib/json";

// The "Subcontractors" page: everyone who selected a cleaning category.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    requireAdminCapability(auth, "MANAGE_CLEANING");
    const { searchParams } = new URL(request.url);
    const { skip, take, page, pageSize } = parsePagination(searchParams);
    const q = searchParams.get("q")?.trim();

    const [categoryIds, company] = await Promise.all([managedCategoryIds(), getCleaningCompany()]);
    const where: Prisma.AccountProfileWhereInput = {
      jobCategoryIds: { hasSome: categoryIds },
      deletedAt: null,
      ...(company ? { id: { not: company.id } } : {}),
      ...(q
        ? { user: { is: { OR: [
            { name: { contains: q, mode: "insensitive" } },
            { email: { contains: q, mode: "insensitive" } },
            { phone: { contains: q } },
          ] } } }
        : {}),
    };

    const [profiles, total, categories] = await Promise.all([
      prisma.accountProfile.findMany({
        where,
        include: { user: true, verifications: { where: { type: "JOB_CATEGORY" }, orderBy: { submittedAt: "desc" } } },
        orderBy: { createdAt: "desc" },
        skip,
        take,
      }),
      prisma.accountProfile.count({ where }),
      prisma.jobCategory.findMany({ where: { id: { in: categoryIds } } }),
    ]);

    const jobCounts = await prisma.cleaningWork.groupBy({
      by: ["subcontractorId", "status"],
      where: { subcontractorId: { in: profiles.map((p) => p.id) } },
      _count: { _all: true },
    });
    const count = (id: string, status: string) =>
      jobCounts.find((c) => c.subcontractorId === id && c.status === status)?._count._all ?? 0;

    const items = profiles.map((p) => ({
      id: p.id,
      name: p.user.name,
      email: p.user.email,
      phone: p.user.phone,
      avatarUrl: p.user.avatarUrl,
      accountKind: p.accountKind,
      businessName: p.businessName,
      isActive: p.isActive,
      serviceRegions: asLocationArray(p.serviceRegions),
      payoutsEnabled: p.stripePayoutsEnabled,
      categories: categories
        .filter((c) => p.jobCategoryIds.includes(c.id))
        .map((c) => ({
          id: c.id,
          name: c.name,
          verification: !c.requiresVerification
            ? "NOT_REQUIRED"
            : p.verifications.find((v) => v.jobCategoryId === c.id)?.status ?? "NOT_SUBMITTED",
        })),
      jobs: { assigned: count(p.id, "ASSIGNED"), completed: count(p.id, "COMPLETED") },
      createdAt: p.createdAt,
    }));

    return NextResponse.json({ items, page, pageSize, total });
  } catch (err) {
    return handleApiError(err);
  }
}
