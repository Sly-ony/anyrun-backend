import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/guard";
import { handleApiError } from "@/lib/apiError";
import { acceptJobAtPostedPrice } from "@/lib/jobAccept";

interface Params {
  params: Promise<{ id: string }>;
}

// Same as POST /api/posts/{postId}/accept, addressed by the job's id.
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    const errand = await acceptJobAtPostedPrice(auth, id);
    return NextResponse.json({ errand });
  } catch (err) {
    return handleApiError(err);
  }
}
