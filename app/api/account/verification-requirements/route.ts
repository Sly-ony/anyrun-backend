import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/guard";
import { handleApiError } from "@/lib/apiError";
import { getRequirements } from "@/lib/verificationRequirements";

// Data for the dashboard modal + verification page.
// basic.percent = progress to post/hire; provider.percent = progress to provide work.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const r = await getRequirements(auth.accountProfileId, auth.accountKind);
    return NextResponse.json({ accountKind: auth.accountKind, ...r });
  } catch (err) {
    return handleApiError(err);
  }
}
