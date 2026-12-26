import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { isSubcontractor, listSubcontractorWork } from "@/lib/cleaning";
import { parsePagination } from "@/lib/pagination";

// Subcontractor dashboard. Publishing and choosing now happen under /api/admin/cleaning.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!(await isSubcontractor(auth.accountProfileId))) {
      throw new ApiError(403, "Select the cleaning category to see cleaning work.");
    }
    const { skip, take, page, pageSize } = parsePagination(new URL(request.url).searchParams);
    const all = await listSubcontractorWork(auth.accountProfileId);
    return NextResponse.json({ items: all.slice(skip, skip + take), page, pageSize, total: all.length });
  } catch (err) {
    return handleApiError(err);
  }
}
