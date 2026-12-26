import { z } from "zod";
import { locationSchema, addressSchema } from "./shared";

const money = z
  .number("Enter the amount as a number.")
  .positive("The amount must be greater than zero.")
  .max(1_000_000);

export const createPostSchema = z
  .object({
    type: z.enum(["NEED", "OFFER"]),
    categoryId: z.string().min(1, "categoryId is required."),
    title: z.string().min(1, "Title is required."),
    description: z.string().min(1, "Description is required."),
    tags: z.array(z.string().min(1)).optional(),
    location: locationSchema,
    // NEED posts are jobs: the price offered is required. OFFER posts ignore these.
    budget: money.optional(),
    photos: z.array(z.string().url()).max(10).optional(),
    deadline: z.coerce.date().optional(),
    serviceAddress: addressSchema.optional(), // required for cleaning jobs
    cleaningType: z.enum(["DOMESTIC", "COMMERCIAL", "OTHER"]).optional(), // cleaning jobs only
  })
  .superRefine((d, ctx) => {
    if (d.type === "NEED" && d.budget === undefined) {
      ctx.addIssue({ code: "custom", path: ["budget"], message: "Enter the amount you will pay for this job." });
    }
  });
export type CreatePostInput = z.infer<typeof createPostSchema>;

export const updatePostSchema = z.object({
  title: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  tags: z.array(z.string().min(1)).optional(),
  location: locationSchema.optional(),
  budget: money.optional(), // NEED posts only; synced to the job
  status: z.enum(["OPEN", "CLOSED"]).optional(),
});
export type UpdatePostInput = z.infer<typeof updatePostSchema>;
