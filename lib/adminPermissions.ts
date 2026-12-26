import type { AdminRole } from "@prisma/client";
import { ApiError } from "./apiError";
import type { AuthContext } from "./guard";

export type AdminCapability =
  | "MANAGE_ADMINS"
  | "VIEW_COMMISSION_RATES"
  | "MANAGE_COMMISSION_RATES" // SUPER_ADMIN only
  | "MANAGE_CONTENT"
  | "MANAGE_USERS"
  | "MANAGE_DISPUTES"
  | "MANAGE_JOB_CATEGORIES"
  | "MANAGE_VERIFICATIONS"
  | "MANAGE_CLEANING" // cleaning requests and subcontractors
  | "VIEW_PLATFORM_DATA"
  | "VIEW_AUDIT_LOG"
  | "MANAGE_WITHDRAWALS";

// SUPER_ADMIN is not listed: it can do everything.
const ROLE_CAPABILITIES: Record<Exclude<AdminRole, "SUPER_ADMIN">, AdminCapability[]> = {
  DEVELOPER: [
    "VIEW_COMMISSION_RATES", "MANAGE_CONTENT", "MANAGE_USERS", "MANAGE_DISPUTES", "MANAGE_JOB_CATEGORIES",
    "MANAGE_VERIFICATIONS", "MANAGE_CLEANING", "VIEW_PLATFORM_DATA", "VIEW_AUDIT_LOG", "MANAGE_WITHDRAWALS",
  ],
  EDITOR: ["MANAGE_CONTENT"],
  SUPPORT: ["MANAGE_USERS", "MANAGE_DISPUTES", "MANAGE_CLEANING", "VIEW_PLATFORM_DATA", "MANAGE_WITHDRAWALS"],
};

export function hasCapability(role: AdminRole | null, capability: AdminCapability): boolean {
  if (!role) return false;
  if (role === "SUPER_ADMIN") return true;
  return ROLE_CAPABILITIES[role].includes(capability);
}

/** Throws ApiError(403) unless the caller's admin role grants `capability`. */
export function requireAdminCapability(auth: AuthContext, capability: AdminCapability): void {
  if (!hasCapability(auth.adminRole, capability)) {
    throw new ApiError(403, `This action requires the ${capability} admin capability.`);
  }
}

/** Throws ApiError(403) unless the caller is specifically a SUPER_ADMIN. */
export function requireSuperAdmin(auth: AuthContext): void {
  if (auth.adminRole !== "SUPER_ADMIN") {
    throw new ApiError(403, "This action requires the super admin role.");
  }
}
