import prisma from "./prisma";
import { ApiError } from "./apiError";
import { findJobCategoryByName, hasApprovedCategoryVerification } from "./verificationRules";
import { requireVerified } from "./verificationRequirements";
import { assertWithinNewAccountLimit } from "./accountLimits";
import type { AuthContext } from "./guard";
import { isCleaningCompany } from "./cleaning";

/**
 * Accepting means agreeing to the customer's posted price (errand.budget).
 * To negotiate instead, start a chat on the post and propose a price.
 */
export async function acceptJobAtPostedPrice(auth: AuthContext, errandId: string) {
  await requireVerified(auth, "PROVIDER");

  const errand = await prisma.errandRequest.findUnique({ where: { id: errandId } });
  if (!errand) throw new ApiError(404, "Job not found.");
  if (errand.isCleaning && !(await isCleaningCompany(auth.accountProfileId))) {
    throw new ApiError(404, "Job not found.");
  }
  if (errand.status !== "OPEN") throw new ApiError(409, "This job is no longer open for acceptance.");
  if (errand.runnerId) throw new ApiError(409, "This job has already been accepted by someone else.");
  if (errand.customerId === auth.accountProfileId) throw new ApiError(400, "You cannot accept your own job.");
  if (errand.budget == null || errand.budget <= 0) {
    throw new ApiError(409, "This job has no price yet. Start a chat and agree a price first.", {
      code: "PRICE_NEGOTIATION_REQUIRED",
    });
  }

  const jobCategory = await findJobCategoryByName(errand.category);
  if (jobCategory?.requiresVerification) {
    const verified = await hasApprovedCategoryVerification(auth.accountProfileId, jobCategory.id);
    if (!verified) {
      throw new ApiError(
        403,
        `The "${jobCategory.name}" category requires verification before you can accept jobs in it. Submit via POST /api/account/job-categories.`,
        { code: "CATEGORY_VERIFICATION_REQUIRED", categoryId: jobCategory.id }
      );
    }
  }

  await assertWithinNewAccountLimit(auth.accountProfileId, errand.budget);

  const result = await prisma.errandRequest.updateMany({
    where: { id: errandId, status: "OPEN", runnerId: null },
    data: { status: "ACCEPTED", runnerId: auth.accountProfileId, agreedPrice: errand.budget },
  });
  if (result.count === 0) throw new ApiError(409, "This job was just accepted by someone else.");

  await prisma.errandEvent.create({
    data: {
      errandId,
      actorId: auth.accountProfileId,
      fromStatus: "OPEN",
      toStatus: "ACCEPTED",
      note: "Accepted at the posted price",
    },
  });

  // The post is filled: close it (NEED posts only).
  if (errand.sourcePostId) {
    await prisma.post.updateMany({ where: { id: errand.sourcePostId, type: "NEED" }, data: { status: "CLOSED" } });
  }

  return prisma.errandRequest.findUnique({ where: { id: errandId } });
}
