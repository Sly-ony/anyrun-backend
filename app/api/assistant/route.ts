import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, handleApiError } from "@/lib/apiError";
import { searchHelp, isGreeting } from "@/lib/helpSearch";

const schema = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(1000) }))
    .min(1)
    .max(10),
});

// Public. Answers from our own help articles by keyword: no AI service, no database.
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const { messages } = schema.parse(body);
    const last = messages[messages.length - 1];
    if (last.role !== "user") throw new ApiError(400, "The last message must be from the user.");

    if (isGreeting(last.content)) {
      return NextResponse.json({ reply: "Hello! Ask me about accounts, verification, jobs, cleaning or payments.", articles: [] });
    }

    const articles = searchHelp(last.content);
    const support = process.env.SUPPORT_EMAIL ?? "our support team";
    const reply = articles[0]?.body
      ?? `Sorry, I don't have an answer to that. Try words like "password", "verification", "post a job", "cleaning" or "payment", or contact ${support}.`;

    return NextResponse.json({ reply, articles });
  } catch (err) {
    return handleApiError(err);
  }
}
