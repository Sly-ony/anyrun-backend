import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { ApiError, handleApiError } from "@/lib/apiError";
import { asLocationArray, asAddress } from "@/lib/json";
import { companyRegion } from "@/lib/validation/verificationSubmit";

interface Params {
  params: Promise<{ id: string }>;
}

// Public: no auth required. Never returns email, phone, street address or documents.
export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const profile = await prisma.accountProfile.findUnique({ where: { id } });
    if (!profile || !profile.isActive || profile.deletedAt) {
      throw new ApiError(404, "Account not found.");
    }

    const user = await prisma.user.findUnique({ where: { id: profile.userId } });
    if (!user) throw new ApiError(404, "Account not found.");

    const isBusiness = profile.accountKind === "BUSINESS";

    const [jobsCompleted, ratings, companyApproved] = await Promise.all([
      prisma.errandRequest.count({
        where: { status: "COMPLETED", OR: [{ customerId: id }, { runnerId: id }] },
      }),
      prisma.review.aggregate({
        where: { targetId: id },
        _avg: { rating: true },
        _count: { _all: true },
      }),
      isBusiness && profile.companyRegistrationNumber
        ? prisma.verification.findFirst({
            where: {
              accountProfileId: id,
              type: "COMPANY_REGISTRATION",
              status: "APPROVED",
            },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);

    // Company details are public only once an admin has approved them.
    const companyNumber = companyApproved ? profile.companyRegistrationNumber : null;

    return NextResponse.json({
      account: {
        id: profile.id,
        name: user.name,
        avatarUrl: user.avatarUrl,
        bio: profile.bio,
        roles: profile.roles,
        businessName: profile.businessName,
        source: profile.source,
        vatRegistered: profile.vatRegistered,
        companyRegistrationNumber: companyNumber,
        registeredIn: companyNumber ? companyRegion(companyNumber) : null,
        businessLocation:
          isBusiness && profile.businessAddress
            ? (() => {
                const a = asAddress(profile.businessAddress);
                return { country: a.country, state: a.state, city: a.city };
              })()
            : null,
        serviceRegions: asLocationArray(profile.serviceRegions).map((r) => ({
          country: r.country,
          state: r.state,
          city: r.city,
        })),
        stats: {
          jobsCompleted,
          ratingAverage: ratings._avg.rating ? Math.round(ratings._avg.rating * 10) / 10 : null,
          ratingCount: ratings._count._all,
        },
        createdAt: profile.createdAt,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
