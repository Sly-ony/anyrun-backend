import type { Prisma } from "@prisma/client";
import { asAddress } from "./json";

export const POST_INCLUDE = {
  category: { select: { id: true, name: true } },
  author: {
    select: {
      id: true,
      accountKind: true,
      businessName: true,
      businessAddress: true,
      user: { select: { name: true, avatarUrl: true } },
    },
  },
  // The job behind a NEED post (one post = one job).
  errands: {
    select: { id: true, status: true, budget: true, agreedPrice: true, runnerId: true },
    orderBy: { createdAt: "asc" as const },
    take: 1,
  },
  _count: { select: { conversations: true } },
} satisfies Prisma.PostInclude;

export type PostWithRelations = Prisma.PostGetPayload<{ include: typeof POST_INCLUDE }>;

/** Public-safe post shape: category name + author card (city/state only) + the job for NEED posts. */
export function shapePost(p: PostWithRelations) {
  const { author, category, _count, errands, ...rest } = p;
  const a = author.businessAddress ? asAddress(author.businessAddress) : null;
  return {
    ...rest,
    applicantCount: _count.conversations,
    category: { id: category.id, name: category.name },
    job: p.type === "NEED" ? (errands[0] ?? null) : null,
    author: {
      id: author.id,
      name: author.user.name,
      avatarUrl: author.user.avatarUrl,
      accountKind: author.accountKind,
      businessName: author.businessName,
      businessLocation: a ? { country: a.country, state: a.state, city: a.city } : null,
    },
  };
}
