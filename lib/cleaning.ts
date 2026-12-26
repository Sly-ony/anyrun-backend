import prisma from "./prisma";
import { ApiError } from "./apiError";
import { asLocation, asLocationArray } from "./json";

/** The business account that stands for the owners on cleaning jobs (chat, job, payment records). */
export function getCleaningCompany() {
  return prisma.accountProfile.findFirst({
    where: { roles: { has: "CLEANING_PROVIDER" }, isActive: true, deletedAt: null },
    select: { id: true },
  });
}

export async function requireCleaningCompany() {
  const company = await getCleaningCompany();
  if (!company) throw new ApiError(503, "Set up the cleaning company first: POST /api/admin/cleaning-company.");
  return company;
}

export async function isCleaningCompany(accountProfileId: string): Promise<boolean> {
  const company = await getCleaningCompany();
  return company?.id === accountProfileId;
}

/** Ids of the cleaning and cleaning-related categories (companyManaged = true). */
export async function managedCategoryIds(): Promise<string[]> {
  const rows = await prisma.jobCategory.findMany({ where: { companyManaged: true }, select: { id: true } });
  return rows.map((r) => r.id);
}

/** A subcontractor is anyone who selected a cleaning category. */
export async function isSubcontractor(accountProfileId: string): Promise<boolean> {
  const [ids, profile] = await Promise.all([
    managedCategoryIds(),
    prisma.accountProfile.findUnique({ where: { id: accountProfileId }, select: { jobCategoryIds: true } }),
  ]);
  if (await isCleaningCompany(accountProfileId)) return false;
  return !!profile?.jobCategoryIds.some((id) => ids.includes(id));
}

/**
 * What one subcontractor may see: open work in their regions (all regions if they set none),
 * plus work given to them. The customer's identity is never included.
 */
export async function listSubcontractorWork(accountProfileId: string) {
  const profile = await prisma.accountProfile.findUnique({
    where: { id: accountProfileId },
    select: { serviceRegions: true },
  });
  const states = asLocationArray(profile?.serviceRegions).map((r) => r.state);

  const works = await prisma.cleaningWork.findMany({
    where: { OR: [{ status: "OPEN" }, { subcontractorId: accountProfileId }] },
    include: { errand: true, interests: { where: { subcontractorId: accountProfileId } } },
    orderBy: { createdAt: "desc" },
    take: 500,
  });

  return works
    .filter((w) => w.errand.customerId !== accountProfileId)
    .filter((w) =>
      w.subcontractorId === accountProfileId ||
      states.length === 0 ||
      states.includes(asLocation(w.errand.location).state))
    .map((w) => {
      const mine = w.subcontractorId === accountProfileId;
      const l = asLocation(w.errand.location);
      return {
        id: w.id,
        status: w.status,
        price: w.price,
        details: w.details,
        cleaningType: w.errand.cleaningType,
        deadline: w.errand.deadline,
        area: { state: l.state, city: l.city, postcodeArea: l.postalCode ? l.postalCode.trim().split(/\s+/)[0] : null },
        address: mine && w.status !== "CANCELLED" ? w.errand.serviceAddress : null,
        interested: w.interests.length > 0,
        assignedToMe: mine,
      };
    });
}

/** Loads a cleaning request for the admin routes. */
export async function loadCleaningErrand(errandId: string) {
  const errand = await prisma.errandRequest.findUnique({
    where: { id: errandId },
    include: { cleaningWork: { include: { interests: true } } },
  });
  if (!errand || !errand.isCleaning) throw new ApiError(404, "Cleaning request not found.");
  return errand;
}

/** The one private chat between the customer and the company about a request. */
export function findCleaningChat(errandId: string, customerId: string, companyId: string) {
  return prisma.conversation.findFirst({ where: { errandId, customerId, providerId: companyId } });
}
