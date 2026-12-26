import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, handleApiError } from "@/lib/apiError";
import { HELP_ARTICLES } from "@/lib/helpArticles";

const schema = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(1000) }))
    .min(1)
    .max(10),
});

// Simple per-server-instance limit to protect the AI bill. For strict limits use a shared store.
const hits = new Map<string, { count: number; resetAt: number }>();
function rateLimit(ip: string) {
  const now = Date.now();
  if (hits.size > 5000) hits.clear();
  const h = hits.get(ip);
  if (!h || h.resetAt < now) hits.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
  else if (++h.count > 20) throw new ApiError(429, "Too many questions. Please try again in a few minutes.");
}

// Public (people who forgot their password need it). No database access: help articles only.
export async function POST(request: NextRequest) {
  try {
    rateLimit(request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown");
    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const { messages } = schema.parse(body);
    if (messages[messages.length - 1].role !== "user") {
      throw new ApiError(400, "The last message must be from the user.");
    }

    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) throw new ApiError(503, "The assistant is not available right now.");
    const support = process.env.SUPPORT_EMAIL ?? "the support email";

    const system = `You are the Anyrun help assistant. Answer only questions about using Anyrun, briefly and in plain English, using only the articles below. You cannot see accounts, jobs or payments and cannot take actions. If the articles do not cover it, say so and give ${support}. Never ask for passwords, card details or documents.
When an article helps, finish with a line "ARTICLES: id1,id2".

${HELP_ARTICLES.map((a) => `[${a.id}] ${a.title}\n${a.body}`).join("\n\n")}`;

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: process.env.ASSISTANT_MODEL ?? "claude-haiku-5-5",
        max_tokens: 500,
        system,
        messages,
      }),
    });
    if (!res.ok) {
      console.error("Assistant request failed:", res.status, await res.text());
      throw new ApiError(502, "The assistant could not answer. Please try again.");
    }
    const data = (await res.json()) as { content?: { type: string; text?: string }[] };
    const text = (data.content ?? []).map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("").trim();

    const match = text.match(/\n?ARTICLES:\s*([\w\-, ]+)\s*$/);
    const ids = match ? match[1].split(",").map((s) => s.trim()) : [];
    const articles = HELP_ARTICLES.filter((a) => ids.includes(a.id));
    const reply = match ? text.slice(0, match.index).trim() : text;

    return NextResponse.json({ reply, articles });
  } catch (err) {
    return handleApiError(err);
  }
}
