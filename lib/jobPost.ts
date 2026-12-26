import prisma from "./prisma";
import { ApiError } from "./apiError";
import { notifyNewErrandRequest } from "./notificationService";
import { getCleaningCompany } from "./cleaning";
import type { AuthContext } from "./guard";
import type { LocationInput, AddressInput } from "./validation/shared";

export interface JobPostInput {
  categoryId: string;
  title: string;
  description: string;
  tags?: string[];
  location: LocationInput;
  budget: number;
  photos?: string[];
  deadline?: Date;
  cleaningType?: "DOMESTIC" | "COMMERCIAL" | "OTHER";
  serviceAddress?: AddressInput;
}

/**
 * One job post = a NEED post + its job (errand), created together.
 * Cleaning is different: NO public post is created. The job is private and only the
 * cleaning company is told about it.
 */
export async function createJobPost(auth: AuthContext, d: JobPostInput) {
  const category = await prisma.jobCategory.findUnique({ where: { id: d.categoryId } });
  if (!category || !category.isActive) throw new ApiError(400, "Invalid or inactive categoryId.");

  const jobData = {
    customerId: auth.accountProfileId,
    description: `${d.title}\n\n${d.description}`,
    category: category.name,
    location: d.location,
    budget: d.budget,
    photos: d.photos ?? [],
    deadline: d.deadline,
    status: "OPEN" as const,
  };

  if (category.companyManaged) {
    if (!d.serviceAddress) throw new ApiError(400, "Enter the street address to be cleaned (serviceAddress).");
    const company = await getCleaningCompany();
    if (!company) throw new ApiError(503, "Cleaning bookings are not available yet. Please try again later.");

    const errand = await prisma.errandRequest.create({
      data: { ...jobData, isCleaning: true, cleaningType: d.cleaningType ?? "OTHER", serviceAddress: d.serviceAddress },
    });
    try {
      await prisma.notification.create({
        data: {
          recipientId: company.id,
          type: "NEW_ERRAND_REQUEST",
          title: "New cleaning request",
          message: `A new cleaning request was made in ${d.location.city}.`,
          relatedErrandId: errand.id,
        },
      });
    } catch (e) {
      console.error("Failed to notify the cleaning company:", e);
    }
    return { post: null, errand };
  }

  const { post, errand } = await prisma.$transaction(async (tx) => {
    const post = await tx.post.create({
      data: {
        type: "NEED",
        authorId: auth.accountProfileId,
        categoryId: d.categoryId,
        title: d.title,
        description: d.description,
        tags: d.tags ?? [],
        location: d.location,
        status: "OPEN",
      },
    });
    const errand = await tx.errandRequest.create({ data: { ...jobData, sourcePostId: post.id } });
    return { post, errand };
  });

  try {
    await notifyNewErrandRequest(errand);
  } catch (e) {
    console.error("Failed to notify providers of new job:", e);
  }
  return { post, errand };
}

/** The job behind a NEED post (null for OFFER posts and for older posts that never had one). */
export function findPostJob(postId: string) {
  return prisma.errandRequest.findFirst({ where: { sourcePostId: postId }, orderBy: { createdAt: "asc" } });
}
