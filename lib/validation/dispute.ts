import { z } from "zod";

// Only live features can be disputed. (The database enum still has older values.)
export const DISPUTE_RELATED_TYPES = ["ERRAND", "DELIVERY_JOB", "OTHER"] as const;

export const createDisputeSchema = z
  .object({
    relatedType: z.enum(DISPUTE_RELATED_TYPES),
    relatedId: z.string().optional(), // required for ERRAND and DELIVERY_JOB
    againstId: z.string().optional(), // only used for OTHER; derived by the server otherwise
    subject: z.string().trim().min(3, "Give the problem a short title.").max(150),
    description: z.string().trim().min(10, "Describe what happened.").max(4000),
    evidenceUrls: z.array(z.string().url()).max(10).optional(),
  })
  .superRefine((d, ctx) => {
    if (d.relatedType !== "OTHER" && !d.relatedId) {
      ctx.addIssue({ code: "custom", path: ["relatedId"], message: "relatedId is required for this dispute type." });
    }
  });
export type CreateDisputeInput = z.infer<typeof createDisputeSchema>;

export const manageDisputeSchema = z.object({
  status: z.enum(["IN_REVIEW", "RESOLVED", "DISMISSED"]),
  resolutionNotes: z.string().optional(),
  assignedToId: z.string().optional(),
});
export type ManageDisputeInput = z.infer<typeof manageDisputeSchema>;
