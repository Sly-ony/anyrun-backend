import { ApiError } from "./apiError";

/**
 * Lets a mobile app choose where Stripe sends the user back to (an https universal/app link).
 * Allowed values are set in ALLOWED_RETURN_URLS (comma-separated prefixes), e.g.
 *   ALLOWED_RETURN_URLS="https://app.anyrun.co.uk,https://anyrun.page.link"
 * A value only matches at a boundary, so "https://app.anyrun.co.uk.evil.com" never matches.
 * Only https is accepted (http only for localhost, for development).
 */
export function parseReturnUrl(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") throw new ApiError(400, "returnUrl must be a string.");

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiError(400, "returnUrl must be a valid URL.");
  }
  const okProtocol = url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost");
  if (!okProtocol) throw new ApiError(400, "returnUrl must be an https link.");

  const allowed = (process.env.ALLOWED_RETURN_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const matches = allowed.some((prefix) => {
    if (!raw.startsWith(prefix)) return false;
    const next = raw.charAt(prefix.length);
    return next === "" || next === "/" || next === "?" || next === "#";
  });
  if (!matches) throw new ApiError(400, "returnUrl is not an allowed link.");
  return raw;
}

export function withParams(base: string, params: Record<string, string>): string {
  const url = new URL(base);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

/** Reads an optional { returnUrl } JSON body without failing when there is no body. */
export async function readReturnUrl(request: Request): Promise<string | null> {
  const text = await request.text();
  if (!text.trim()) return null;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ApiError(400, "Request body must be valid JSON.");
  }
  return parseReturnUrl((body as { returnUrl?: unknown } | null)?.returnUrl);
}
