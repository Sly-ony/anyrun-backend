import { NextRequest, NextResponse } from "next/server";
import { randomBytes, createHash } from "crypto";
import prisma from "@/lib/prisma";
import { ApiError, handleApiError } from "@/lib/apiError";
import { requestPasswordResetSchema } from "@/lib/validation/passwordReset";
import { sendEmail } from "@/lib/email";

const TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
const GENERIC = "If an account with that email exists, a password reset link has been sent.";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const { email } = requestPasswordResetSchema.parse(body);

    const user = await prisma.user.findUnique({ where: { email } });

    // Same response whether or not the email is registered, so accounts can't be enumerated.
    if (!user) return NextResponse.json({ message: GENERIC });

    const rawToken = randomBytes(32).toString("hex");
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");

    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash, expiresAt: new Date(Date.now() + TOKEN_TTL_MS) },
    });

    const resetUrl = `${process.env.PASSWORD_RESET_URL ?? "https://app.anyrun.co.uk/reset-password"}?token=${rawToken}`;
    try {
      await sendEmail({
        to: user.email,
        subject: "Reset your Anyrun password",
        text: `Reset your password: ${resetUrl}\n\nThis link expires in 1 hour. If you didn't request this, ignore this email.`,
      });
    } catch (e) {
      console.error("Failed to send password reset email:", e);
      // Still return the generic response: don't leak delivery failures.
    }

    // Local testing only: must be switched on explicitly and can never run in production.
    if (process.env.DEV_RETURN_RESET_TOKEN === "true" && process.env.NODE_ENV !== "production") {
      return NextResponse.json({ message: GENERIC, devOnlyToken: rawToken });
    }
    return NextResponse.json({ message: GENERIC });
  } catch (err) {
    return handleApiError(err);
  }
}
