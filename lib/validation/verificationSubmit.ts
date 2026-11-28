import { z } from "zod";
import { verificationDocumentSchema } from "./shared";

// UK company number: 8 digits, or 2 letters + 6 digits (SC, NI, OC, ...).
const companyNumber = z
  .string()
  .transform((v) => v.replace(/\s+/g, "").toUpperCase())
  .refine((v) => /^(\d{8}|[A-Z]{2}\d{6})$/.test(v), "Enter a valid UK company registration number, e.g. 12345678 or SC123456.");

const vatNumber = z
  .string()
  .transform((v) => v.replace(/\s+/g, "").toUpperCase())
  .refine((v) => /^GB(\d{9}|\d{12})$/.test(v), "Enter a valid UK VAT number, e.g. GB123456789.");

export const submitVerificationSchema = z
  .object({
    type: z.enum(["IDENTITY_DOCUMENT", "RIGHT_TO_WORK", "PUBLIC_LIABILITY_INSURANCE", "COMPANY_REGISTRATION"]),
    documents: z.array(verificationDocumentSchema).min(1, "Upload at least one document."),
    documentType: z.enum(["PASSPORT", "DRIVING_LICENCE", "IMMIGRATION_RESIDENCY"]).optional(),
    companyRegistrationNumber: companyNumber.optional(),
    vatNumber: vatNumber.optional(),
    expiresAt: z.coerce.date().optional(), // insurance only
    notes: z.string().max(1000).optional(),
  })
  .superRefine((d, ctx) => {
    if (d.type === "IDENTITY_DOCUMENT" && !d.documentType)
      ctx.addIssue({ code: "custom", path: ["documentType"], message: "Choose passport, driving licence or immigration & residency document." });
    if (d.type === "COMPANY_REGISTRATION" && !d.companyRegistrationNumber)
      ctx.addIssue({ code: "custom", path: ["companyRegistrationNumber"], message: "Company registration number is required." });
    if (d.expiresAt && d.type !== "PUBLIC_LIABILITY_INSURANCE")
      ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "Only insurance can have an expiry date." });
    if (d.expiresAt && d.expiresAt.getTime() <= Date.now())
      ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "This insurance has already expired." });
  });

/** SC/SO = Scotland, NI/NC = Northern Ireland, anything else = England & Wales. */
export function companyRegion(num: string): string {
  const p = num.slice(0, 2);
  if (p === "SC" || p === "SO") return "Scotland";
  if (p === "NI" || p === "NC") return "Northern Ireland";
  return "England & Wales";
}
