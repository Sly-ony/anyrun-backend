import prisma from "./prisma";
import { ApiError } from "./apiError";
import { notifyNewErrandRequest } from "./notificationService";
import type { AuthContext } from "./guard";
import type { LocationInput } from "./validation/shared";

export interface JobPostInput {
  categoryId: string;
  title: string;
  description: string;
  tags?: string[];
  location: LocationInput;
  budget: number;
  photos?: string[];
  deadline?: Date;
}

/**
 * One job post = a NEED post + its job (errand), created together.
 * The post is what people browse and chat on; the errand carries status, funding, disputes and reviews.
 */
export async function createJobPost(auth: AuthContext, d: JobPostInput) {
  const category = await prisma.jobCategory.findUnique({ where: { id: d.categoryId } });
  if (!category || !category.isActive) throw new ApiError(400, "Invalid or inactive categoryId.");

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
    const errand = await tx.errandRequest.create({
      data: {
        customerId: auth.accountProfileId,
        description: `${d.title}\n\n${d.description}`,
        category: category.name,
        location: d.location,
        budget: d.budget,
        photos: d.photos ?? [],
        deadline: d.deadline,
        status: "OPEN",
        sourcePostId: post.id,
      },
    });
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
