import type { VerificationType } from "@prisma/client";
import prisma from "./prisma";
import { ApiError } from "./apiError";
import type { AuthContext } from "./guard";

export type Tier = "BASIC" | "PROVIDER";
export type ItemStatus = "NOT_SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";

interface Def {
  key: string;
  label: string;
  tier: Tier;
  required: boolean;
  types: VerificationType[]; // any of these types satisfies the item
  submitType: VerificationType;
}

export interface RequirementItem {
  key: string;
  label: string;
  tier: Tier;
  required: boolean;
  submitType: string;
  action: string | null; // set for items completed outside the documents endpoint
  status: ItemStatus;
  verificationId: string | null;
  documentType: string | null;
  expiresAt: Date | null;
  rejectionReason: string | null;
}

const INSURANCE: Def = {
  key: "PUBLIC_LIABILITY_INSURANCE",
  label: "Public liability insurance",
  tier: "PROVIDER",
  required: true,
  types: ["PUBLIC_LIABILITY_INSURANCE", "PROVIDER_COMPLIANCE"],
  submitType: "PUBLIC_LIABILITY_INSURANCE",
};

const INDIVIDUAL: Def[] = [
  {
    key: "IDENTITY_DOCUMENT",
    label: "Identity document (passport, driving licence or immigration & residency document)",
    tier: "BASIC",
    required: true,
    types: ["IDENTITY_DOCUMENT"],
    submitType: "IDENTITY_DOCUMENT",
  },
  {
    key: "RIGHT_TO_WORK",
    label: "Right to work",
    tier: "PROVIDER",
    required: true,
    types: ["RIGHT_TO_WORK"],
    submitType: "RIGHT_TO_WORK",
  },
  INSURANCE,
];

const BUSINESS: Def[] = [
  {
    key: "COMPANY_REGISTRATION",
    label: "Company registration number and document",
    tier: "BASIC",
    required: true,
    types: ["COMPANY_REGISTRATION"],
    submitType: "COMPANY_REGISTRATION",
  },
  INSURANCE,
];

/** Document-based items only (the payout account is handled separately below). */
export function definitionsFor(kind: "INDIVIDUAL" | "BUSINESS"): Def[] {
  return kind === "BUSINESS" ? BUSINESS : INDIVIDUAL;
}

const pct = (a: number, t: number) => (t === 0 ? 100 : Math.round((a / t) * 100));

export async function getRequirements(accountProfileId: string, kind: "INDIVIDUAL" | "BUSINESS") {
  const defs = definitionsFor(kind);
  const [rows, payout] = await Promise.all([
    prisma.verification.findMany({
      where: { accountProfileId, type: { in: defs.flatMap((d) => d.types) } },
      orderBy: { submittedAt: "desc" },
    }),
    prisma.accountProfile.findUnique({
      where: { id: accountProfileId },
      select: { stripeAccountId: true, stripePayoutsEnabled: true, stripeDetailsSubmitted: true },
    }),
  ]);
  const now = Date.now();

  const items: RequirementItem[] = defs.map((d) => {
    const candidates = rows.filter((r) => d.types.includes(r.type));
    const live = candidates.find(
      (r) => r.status === "APPROVED" && (!r.expiresAt || r.expiresAt.getTime() > now)
    );
    const latest = candidates[0];
    let status: ItemStatus;
    if (live) status = "APPROVED";
    else if (!latest) status = "NOT_SUBMITTED";
    else if (latest.status === "APPROVED") status = "EXPIRED";
    else status = latest.status;

    const shown = live ?? latest;
    return {
      key: d.key,
      label: d.label,
      tier: d.tier,
      required: d.required,
      submitType: d.submitType,
      action: null,
      status,
      verificationId: shown?.id ?? null,
      documentType: shown?.documentType ?? null,
      expiresAt: shown?.expiresAt ?? null,
      rejectionReason: status === "REJECTED" ? (latest?.rejectionReason ?? null) : null,
    };
  });

  // Payout account (Stripe): status comes from Stripe, not from an admin.
  items.push({
    key: "PAYOUT_ACCOUNT",
    label: "Payout account (bank details, set up through Stripe)",
    tier: "PROVIDER",
    required: true,
    submitType: "STRIPE_ONBOARDING",
    action: "POST /api/account/payout-account",
    status: payout?.stripePayoutsEnabled
      ? "APPROVED"
      : payout?.stripeAccountId && payout.stripeDetailsSubmitted
        ? "PENDING"
        : "NOT_SUBMITTED",
    verificationId: null,
    documentType: null,
    expiresAt: null,
    rejectionReason: null,
  });

  const count = (tiers: Tier[]) => {
    const req = items.filter((i) => i.required && tiers.includes(i.tier));
    return { approved: req.filter((i) => i.status === "APPROVED").length, total: req.length };
  };
  const basic = count(["BASIC"]);
  const all = count(["BASIC", "PROVIDER"]);

  return {
    items,
    basic: { ...basic, percent: pct(basic.approved, basic.total), complete: basic.approved === basic.total },
    provider: { ...all, percent: pct(all.approved, all.total), complete: all.approved === all.total },
  };
}

/**
 * BASIC    -> post a job, start a chat, hire someone.
 * PROVIDER -> accept a job, comment on a job post, post an offer (needs BASIC too).
 */
export async function requireVerified(auth: AuthContext, tier: Tier): Promise<void> {
  const r = await getRequirements(auth.accountProfileId, auth.accountKind);
  const needed = tier === "PROVIDER" ? ["BASIC", "PROVIDER"] : ["BASIC"];
  const missing = r.items
    .filter((i) => i.required && needed.includes(i.tier) && i.status !== "APPROVED")
    .map((i) => ({ key: i.key, label: i.label, status: i.status, tier: i.tier, action: i.action }));

  if (missing.length > 0) {
    throw new ApiError(403, "Verify your account to continue.", {
      code: "VERIFICATION_REQUIRED",
      tier,
      missing,
    });
  }
}
