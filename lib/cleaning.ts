import prisma from "./prisma";

/** The one cleaning company (marked by a super admin) holds the CLEANING_PROVIDER role. */
export function getCleaningCompany() {
  return prisma.accountProfile.findFirst({
    where: { roles: { has: "CLEANING_PROVIDER" }, isActive: true, deletedAt: null },
    select: { id: true },
  });
}

export async function isCleaningCompany(accountProfileId: string): Promise<boolean> {
  const company = await getCleaningCompany();
  return company?.id === accountProfileId;
}

/** Ids of the categories whose jobs are handled only by the cleaning company. */
export async function managedCategoryIds(): Promise<string[]> {
  const rows = await prisma.jobCategory.findMany({ where: { companyManaged: true }, select: { id: true } });
  return rows.map((r) => r.id);
}
