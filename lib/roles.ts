import type { AccountType, AccountKind } from "@prisma/client";

// Kept for existing imports.
export const ERRAND_CUSTOMER_ROLES: AccountType[] = ["INDIVIDUAL_CUSTOMER", "BUSINESS_BUYER"];
export const RUNNER_ROLE: AccountType = "RUNNER";
export const RFQ_BUYER_ROLES: AccountType[] = ["BUSINESS_BUYER"];
export const SUPPLIER_ROLE: AccountType = "BUSINESS_SUPPLIER";

export type ServiceIntent = "PROVIDE_SERVICE" | "NEED_SERVICE";

/**
 * Every account can both need and provide services. Roles no longer decide
 * what a user may do: verification does (see lib/verificationRequirements.ts).
 * `intent` is accepted for backwards compatibility and ignored.
 */
export function deriveRoles(accountKind: AccountKind, intent?: ServiceIntent): AccountType[] {
  void intent;
  return accountKind === "BUSINESS" ? ["BUSINESS_BUYER", "RUNNER"] : ["INDIVIDUAL_CUSTOMER", "RUNNER"];
}
