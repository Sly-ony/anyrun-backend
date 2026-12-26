import { NextRequest } from "next/server";
import type { AccountType, AccountKind, AdminRole } from "@prisma/client";
import prisma from "./prisma";
import { ApiError } from "./apiError";
import { getAuthFromRequest } from "./session";

export interface AuthContext {
  userId: string;
  accountProfileId: string;
  roles: AccountType[];
  accountKind: AccountKind;
  adminRole: AdminRole | null;
}

/**
 * Verifies the request carries a valid session and returns the caller's identity.
 *
 *  401 "Authentication required."        no/invalid/expired token
 *  401 "Session is no longer valid."     account no longer exists (or was deleted)
 *  403 code ACCOUNT_SUSPENDED (+ reason) account was suspended by an admin
 */
export async function requireAuth(request: NextRequest): Promise<AuthContext> {
  const payload = getAuthFromRequest(request);
  if (!payload) {
    throw new ApiError(401, "Authentication required.");
  }

  // Re-check the profile on every request rather than trusting stale JWT claims.
  const profile = await prisma.accountProfile.findUnique({
    where: { id: payload.accountProfileId },
  });

  if (!profile || profile.deletedAt) {
    throw new ApiError(401, "Session is no longer valid.");
  }

  if (!profile.isActive) {
    throw new ApiError(403, "Your account has been suspended.", {
      code: "ACCOUNT_SUSPENDED",
      reason: profile.suspensionReason ?? null,
      suspendedAt: profile.suspendedAt ?? null,
    });
  }

  return {
    userId: payload.sub,
    accountProfileId: profile.id,
    roles: profile.roles,
    accountKind: profile.accountKind,
    adminRole: profile.adminRole,
  };
}

/** Throws ApiError(403) unless the caller holds at least one of `allowed` roles. */
export function requireRole(auth: AuthContext, allowed: AccountType[]): void {
  const hasRole = auth.roles.some((r) => allowed.includes(r));
  if (!hasRole) {
    throw new ApiError(403, "You do not have permission to perform this action.");
  }
}

/**
 * Like requireAuth, but returns null instead of throwing when there's no
 * valid session. For publicly browsable endpoints that tailor results when logged in.
 */
export async function getOptionalAuth(request: NextRequest): Promise<AuthContext | null> {
  try {
    return await requireAuth(request);
  } catch {
    return null;
  }
}

/**
 * Legacy check: providers with admin-approved VAT + insurance (PROVIDER_COMPLIANCE).
 * New code should use requireVerified() from lib/verificationRequirements.ts.
 */
export async function requireCanProvideServices(auth: AuthContext): Promise<void> {
  const profile = await prisma.accountProfile.findUnique({
    where: { id: auth.accountProfileId },
    select: { canProvideServices: true },
  });
  if (!profile?.canProvideServices) {
    throw new ApiError(
      403,
      "Your VAT number and business insurance must be submitted and approved before you can provide services."
    );
  }
}
