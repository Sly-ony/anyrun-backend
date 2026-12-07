import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { acceptJobAtPostedPrice } from "@/lib/jobAccept";
import { findPostJob } from "@/lib/jobPost";

interface Params {
  params: Promise<{ id: string }>;
}

// Accept a job post at its posted price. (To negotiate, start a chat on the post instead.)
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);

    const post = await prisma.post.findUnique({ where: { id } });
    if (!post) throw new ApiError(404, "Post not found.");
    if (post.type !== "NEED") {
      throw new ApiError(400, "Only a job post can be accepted. For an offer, start a chat and agree a price.");
    }
    const job = await findPostJob(id);
    if (!job) {
      throw new ApiError(409, "This post has no price yet. Start a chat and agree a price first.", {
        code: "PRICE_NEGOTIATION_REQUIRED",
      });
    }

    const errand = await acceptJobAtPostedPrice(auth, job.id);
    const updatedPost = await prisma.post.findUnique({ where: { id } });
    return NextResponse.json({ post: updatedPost, errand });
  } catch (err) {
    return handleApiError(err);
  }
}
