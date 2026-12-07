import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { updatePostSchema } from "@/lib/validation/post";
import { POST_INCLUDE, shapePost } from "@/lib/postShape";
import { findPostJob } from "@/lib/jobPost";

interface Params {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    await requireAuth(request);
    const post = await prisma.post.findUnique({ where: { id }, include: POST_INCLUDE });
    if (!post) throw new ApiError(404, "Post not found.");
    return NextResponse.json({ post: shapePost(post) });
  } catch (err) {
    return handleApiError(err);
  }
}

const IN_PROGRESS = ["ACCEPTED", "IN_PROGRESS", "DELIVERED"];

// Edits to a job post are applied to its job too, but only while the job is still OPEN.
export async function PATCH(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    const me = auth.accountProfileId;

    const post = await prisma.post.findUnique({ where: { id } });
    if (!post) throw new ApiError(404, "Post not found.");
    if (post.authorId !== me) throw new ApiError(403, "Only the author can edit this post.");

    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const data = updatePostSchema.parse(body);
    const { budget, ...postData } = data;

    const job = post.type === "NEED" ? await findPostJob(id) : null;
    if (budget !== undefined && !job) throw new ApiError(400, "Only a job post has a price.");

    const touchesJob =
      data.title !== undefined || data.description !== undefined || data.location !== undefined || budget !== undefined;
    if (job && job.status !== "OPEN" && (touchesJob || data.status === "CLOSED")) {
      throw new ApiError(409, "This job has already been taken, so it can no longer be changed or closed here.");
    }
    if (job && data.status === "OPEN" && post.status === "CLOSED") {
      throw new ApiError(409, "A closed job post cannot be reopened. Post a new one.");
    }

    const updated = await prisma.$transaction(async (tx) => {
      const updated = await tx.post.update({ where: { id }, data: postData });
      if (job && job.status === "OPEN") {
        if (data.status === "CLOSED") {
          await tx.errandRequest.update({ where: { id: job.id }, data: { status: "CANCELLED" } });
          await tx.errandEvent.create({
            data: { errandId: job.id, actorId: me, fromStatus: "OPEN", toStatus: "CANCELLED", note: "Post closed by the author" },
          });
        } else if (touchesJob) {
          await tx.errandRequest.update({
            where: { id: job.id },
            data: {
              ...(data.title !== undefined || data.description !== undefined
                ? { description: `${updated.title}\n\n${updated.description}` }
                : {}),
              ...(data.location !== undefined ? { location: data.location } : {}),
              ...(budget !== undefined ? { budget } : {}),
            },
          });
        }
      }
      return updated;
    });

    return NextResponse.json({ post: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

// Closes the post. For a job still OPEN this also cancels the job. A job in progress can't be closed here.
export async function DELETE(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    const me = auth.accountProfileId;

    const post = await prisma.post.findUnique({ where: { id } });
    if (!post) throw new ApiError(404, "Post not found.");
    if (post.authorId !== me) throw new ApiError(403, "Only the author can close this post.");

    const job = post.type === "NEED" ? await findPostJob(id) : null;
    if (job && IN_PROGRESS.includes(job.status)) {
      throw new ApiError(409, "This job is in progress. Use the job's status to cancel or complete it.");
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (job && job.status === "OPEN") {
        await tx.errandRequest.update({ where: { id: job.id }, data: { status: "CANCELLED" } });
        await tx.errandEvent.create({
          data: { errandId: job.id, actorId: me, fromStatus: "OPEN", toStatus: "CANCELLED", note: "Post closed by the author" },
        });
      }
      return tx.post.update({ where: { id }, data: { status: "CLOSED" } });
    });
    return NextResponse.json({ post: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
