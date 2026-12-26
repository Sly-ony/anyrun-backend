import { z } from "zod";
import { locationSchema, addressSchema } from "./shared";

export const createErrandSchema = z.object({
  description: z.string().min(1, "Description is required."),
  category: z.string().min(1, "Category is required."),
  location: locationSchema,
  // The price the customer offers. A provider can accept it as is, or negotiate in chat.
  budget: z
    .number("Enter the amount you will pay for this job.")
    .positive("The amount must be greater than zero.")
    .max(1_000_000),
  photos: z.array(z.string().url()).optional(),
  deadline: z.coerce.date().optional(),
  serviceAddress: addressSchema.optional(), // required for cleaning jobs
  cleaningType: z.enum(["DOMESTIC", "COMMERCIAL", "OTHER"]).optional(), // cleaning jobs only
});
export type CreateErrandInput = z.infer<typeof createErrandSchema>;

// Same fields, all optional: used for PATCH while the request is still OPEN.
export const updateErrandSchema = createErrandSchema.omit({ cleaningType: true, serviceAddress: true }).partial();
export type UpdateErrandInput = z.infer<typeof updateErrandSchema>;

export const ERRAND_MANUAL_STATUSES = ["IN_PROGRESS", "DELIVERED", "COMPLETED", "CANCELLED"] as const;

export const errandStatusChangeSchema = z.object({
  status: z.enum(ERRAND_MANUAL_STATUSES),
});
