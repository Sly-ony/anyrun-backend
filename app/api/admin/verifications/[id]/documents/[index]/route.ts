import { NextRequest, NextResponse } from "next/server";
import { get } from "@vercel/blob";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { hasCapability } from "@/lib/adminPermissions";
import { ApiError, handleApiError } from "@/lib/apiError";
import { logAdminAction } from "@/lib/auditLog";
import { asVerificationDocuments } from "@/lib/json";

interface Params {
  params: Promise<{ id: string; index: string }>;
}

// Types that are safe to show in the browser. Anything else is downloaded.
const INLINE = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif"];

// GET /api/admin/verifications/{id}/documents/{index}   (index starts at 0)
export async function GET(request: NextRequest, { params }: Params) {
  const { id, index } = await params;
  try {
    const auth = await requireAuth(request);
    if (!hasCapability(auth.adminRole, "MANAGE_VERIFICATIONS") && !hasCapability(auth.adminRole, "MANAGE_CLEANING")) {
      throw new ApiError(403, "You do not have permission to view documents.");
    }

    const verification = await prisma.verification.findUnique({ where: { id } });
    const doc = verification ? asVerificationDocuments(verification.documents)[Number(index)] : undefined;
    if (!doc?.url) throw new ApiError(404, "Document not found.");

    // Users supply these URLs, so only ever read from Vercel Blob.
    const url = new URL(doc.url);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".blob.vercel-storage.com")) {
      throw new ApiError(400, "This document was not uploaded through Anyrun.");
    }

    let stream: ReadableStream;
    let type: string;
    if (url.hostname.endsWith(".private.blob.vercel-storage.com")) {
      const file = await get(doc.url, { access: "private" });
      if (file?.statusCode !== 200) throw new ApiError(404, "The file is no longer in storage.");
      stream = file.stream;
      type = file.blob.contentType;
    } else {
      // Uploaded without kind=document, so it is in the public store.
      const res = await fetch(url, { redirect: "error" });
      if (!res.ok || !res.body) throw new ApiError(404, "The file is no longer in storage.");
      stream = res.body;
      type = res.headers.get("content-type") ?? "application/octet-stream";
    }

    await logAdminAction(auth.accountProfileId, "VERIFICATION_DOCUMENT_VIEWED", "Verification", id, {
      index: Number(index),
    });

    const name = (url.pathname.split("/").pop() || "document").replace(/[^a-zA-Z0-9._-]/g, "_");
    return new NextResponse(stream, {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `${INLINE.includes(type) ? "inline" : "attachment"}; filename="${name}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
