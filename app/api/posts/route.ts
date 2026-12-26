import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { createPostSchema } from "@/lib/validation/post";
import { hasApprovedCategoryVerification } from "@/lib/verificationRules";
import { requireVerified } from "@/lib/verificationRequirements";
import { createJobPost } from "@/lib/jobPost";
import { parsePagination } from "@/lib/pagination";
import type { Prisma } from "@prisma/client";
import { POST_INCLUDE, shapePost } from "@/lib/postShape";

// NEED  = a job post: the job (errand) is created with it, with the price offered (budget).
// OFFER = "I provide this service" (an advert; a job is created when a price is agreed in chat).
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);

    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const data = createPostSchema.parse(body);

    await requireVerified(auth, data.type === "OFFER" ? "PROVIDER" : "BASIC");

    if (data.type === "NEED") {
      const { post, errand } = await createJobPost(auth, {
        categoryId: data.categoryId,
        title: data.title,
        description: data.description,
        tags: data.tags,
        location: data.location,
        budget: data.budget!,
        photos: data.photos,
        deadline: data.deadline,
        cleaningType: data.cleaningType,
        serviceAddress: data.serviceAddress,
      });
      return NextResponse.json({ post, errand }, { status: 201 });
    }

    const category = await prisma.jobCategory.findUnique({ where: { id: data.categoryId } });
    if (!category || !category.isActive) throw new ApiError(400, "Invalid or inactive categoryId.");

    if (category.companyManaged) {
      throw new ApiError(403, "Cleaning is arranged through the company, so cleaning offers cannot be posted.");
    }

    const profile = await prisma.accountProfile.findUnique({ where: { id: auth.accountProfileId } });
    if (!profile?.jobCategoryIds.includes(data.categoryId)) {
      throw new ApiError(
        403,
        "You can only post an OFFER for a category you've selected via POST /api/account/job-categories."
      );
    }
    if (category.requiresVerification) {
      const verified = await hasApprovedCategoryVerification(auth.accountProfileId, category.id);
      if (!verified) {
        throw new ApiError(
          403,
          `The "${category.name}" category requires verification before you can post an OFFER in it.`,
          { code: "CATEGORY_VERIFICATION_REQUIRED", categoryId: category.id }
        );
      }
    }

    const post = await prisma.post.create({
      data: {
        type: "OFFER",
        authorId: auth.accountProfileId,
        categoryId: data.categoryId,
        title: data.title,
        description: data.description,
        tags: data.tags ?? [],
        location: data.location,
        status: "OPEN",
      },
    });
    return NextResponse.json({ post }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const { searchParams } = new URL(request.url);
    const { skip, take, page, pageSize } = parsePagination(searchParams);

    const mine = searchParams.get("mine") === "true";
    const type = searchParams.get("type") ?? undefined;
    const categoryId = searchParams.get("categoryId") ?? undefined;
    const status = searchParams.get("status") ?? (mine ? undefined : "OPEN");
    const authorId = searchParams.get("authorId") ?? undefined;

    const clauses: Prisma.PostWhereInput[] = [];
    if (mine) clauses.push({ authorId: auth.accountProfileId });
    if (authorId) clauses.push({ authorId });
    if (type) clauses.push({ type: type as Prisma.EnumPostTypeFilter["equals"] });
    if (categoryId) clauses.push({ categoryId });
    if (status) clauses.push({ status: status as Prisma.EnumPostStatusFilter["equals"] });

    const where: Prisma.PostWhereInput = clauses.length ? { AND: clauses } : {};

    const [rows, total] = await Promise.all([
      prisma.post.findMany({ where, include: POST_INCLUDE, orderBy: { createdAt: "desc" }, skip, take }),
      prisma.post.count({ where }),
    ]);

    return NextResponse.json({ items: rows.map(shapePost), page, pageSize, total });
  } catch (err) {
    return handleApiError(err);
  }
}
