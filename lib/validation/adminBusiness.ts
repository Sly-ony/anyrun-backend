import { z } from "zod";
import { addressSchema, locationSchema, verificationDocumentSchema } from "./shared";
import { providerVerificationSchema } from "./onboarding";

const vatNumber = providerVerificationSchema.shape.vatNumber.optional();
const insuranceDocumentUrl = z.string().url("insuranceDocumentUrl must be a valid URL.").optional();

const companyRegistrationNumber = z
  .string()
  .transform((v) => v.replace(/\s+/g, "").toUpperCase())
  .refine(
    (v) => /^(\d{8}|[A-Z]{2}\d{6})$/.test(v),
    "Enter a valid UK company registration number, e.g. 12345678 or SC123456."
  );

// One admin form: basic details + business details.
export const createBusinessSchema = z.object({
  name: z.string().min(1, "Name is required."),
  email: z.string().email("Enter a valid email address."),
  phone: z.string().min(7).optional(),
  password: z.string().min(8, "Password must be at least 8 characters."),
  avatarUrl: z.string().url().optional(),
  address: addressSchema.optional(),
  businessName: z.string().min(1, "Business name is required."),
  businessAddress: addressSchema,
  companyRegistrationNumber, // required: the admin vouches for the company, so it is auto-approved
  serviceRegions: z.array(locationSchema).optional(),
  vatNumber,
  insuranceDocumentUrl,
  documents: z.array(verificationDocumentSchema).optional(),
  isCleaningProvider: z.boolean().default(false),
});

export const updateBusinessSchema = z
  .object({
    name: z.string().min(1).optional(),
    email: z.string().email().optional(),
    phone: z.string().min(7).optional(),
    password: z.string().min(8).optional(),
    avatarUrl: z.string().url().optional(),
    address: addressSchema.optional(),
    businessName: z.string().min(1).optional(),
    businessAddress: addressSchema.optional(),
    serviceRegions: z.array(locationSchema).optional(),
    vatNumber,
    insuranceDocumentUrl,
    isCleaningProvider: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: "Send at least one field to update." });

export const addBusinessDocumentsSchema = z.object({
  documents: z.array(verificationDocumentSchema).min(1, "At least one document is required."),
  notes: z.string().optional(),
});
