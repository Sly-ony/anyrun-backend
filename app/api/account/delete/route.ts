import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { del } from "@vercel/blob";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { verifyPassword } from "@/lib/password";
import { clearSessionCookie } from "@/lib/session";
import { stripe } from "@/lib/payments/stripe";

const schema = z.object({
  password: z.string().min(1, "Enter your password."),
  confirm: z.literal("DELETE", { message: 'Type "DELETE" to confirm.' }),
});

const ACTIVE = ["ACCEPTED", "IN_PROGRESS", "DELIVERED"] as const;

// POST /api/account/delete  { password, confirm: "DELETE" }
// Personal data and documents are removed. Job, payment and dispute records are kept,
// no longer linked to a name, email or phone. Cannot be undone.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const me = auth.accountProfileId;

    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const { password } = schema.parse(body);

    const user = await prisma.user.findUnique({ where: { id: auth.userId } });
    const profile = await prisma.accountProfile.findUnique({ where: { id: me } });
    if (!user || !profile) throw new ApiError(404, "Account not found.");
    if (!user.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
      throw new ApiError(400, "Password is incorrect.");
    }
    if (auth.adminRole) throw new ApiError(409, "Admin accounts cannot be deleted here.");
    if (auth.roles.includes("CLEANING_PROVIDER")) {
      throw new ApiError(409, "The cleaning company account cannot be deleted here.");
    }

    // Nothing with money or work still pending may be left behind.
    const [jobs, held, disputes, deliveries, cleaning] = await Promise.all([
      prisma.errandRequest.count({
        where: { status: { in: [...ACTIVE] }, OR: [{ customerId: me }, { runnerId: me }] },
      }),
      prisma.orderTx.count({ where: { escrowStatus: "HELD", OR: [{ payerId: me }, { payeeId: me }] } }),
      prisma.dispute.count({
        where: { status: { in: ["OPEN", "IN_REVIEW"] }, OR: [{ raisedById: me }, { againstId: me }] },
      }),
      prisma.deliveryJob.count({
        where: { assigneeId: me, status: { in: ["ASSIGNED", "PICKED_UP", "IN_TRANSIT"] } },
      }),
      prisma.cleaningWork.count({ where: { subcontractorId: me, status: "ASSIGNED" } }),
    ]);
    const pending = [
      jobs && "unfinished jobs",
      held && "payments still being held",
      disputes && "open disputes",
      deliveries && "unfinished deliveries",
      cleaning && "assigned cleaning work",
    ].filter(Boolean);
    if (pending.length > 0) {
      throw new ApiError(409, `You can delete your account once these are finished: ${pending.join(", ")}.`, {
        code: "ACCOUNT_HAS_PENDING_ACTIVITY",
      });
    }

    const verifications = await prisma.verification.findMany({
      where: { accountProfileId: me },
      select: { documents: true },
    });

    await prisma.$transaction(async (tx) => {
      await tx.errandRequest.updateMany({ where: { customerId: me, status: "OPEN" }, data: { status: "CANCELLED" } });
      await tx.errandRequest.updateMany({ where: { customerId: me }, data: { serviceAddress: Prisma.DbNull } });
      await tx.cleaningWork.updateMany({
        where: { status: "OPEN", errand: { customerId: me } },
        data: { status: "CANCELLED" },
      });
      await tx.cleaningInterest.deleteMany({ where: { subcontractorId: me } });
      await tx.post.updateMany({ where: { authorId: me }, data: { status: "CLOSED" } });
      await tx.message.updateMany({
        where: {
          type: "PRICE_PROPOSAL",
          proposalStatus: "PENDING",
          conversation: { OR: [{ customerId: me }, { providerId: me }] },
        },
        data: { proposalStatus: "CANCELLED" },
      });
      await tx.verification.deleteMany({ where: { accountProfileId: me } });
      await tx.notification.deleteMany({ where: { recipientId: me } });
      await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });

      await tx.accountProfile.update({
        where: { id: me },
        data: {
          isActive: false,
          deletedAt: new Date(),
          bio: null,
          address: Prisma.DbNull,
          businessName: null,
          businessAddress: Prisma.DbNull,
          companyRegistrationNumber: null,
          vatNumber: null,
          vatRegistered: false,
          insuranceDocumentUrl: null,
          serviceRegions: [],
          jobCategoryIds: [],
          stripeAccountId: null,
          stripePayoutsEnabled: false,
          stripeDetailsSubmitted: false,
        },
      });
      // Frees the email and phone so the person can register again.
      await tx.user.update({
        where: { id: user.id },
        data: {
          email: `deleted_${user.id}@deleted.invalid`,
          phone: null,
          passwordHash: null,
          oauthProvider: null,
          oauthId: null,
          name: "Deleted user",
          avatarUrl: null,
        },
      });
    });

    // Best effort, after the database change: remove uploaded files and the Stripe account.
    const documentUrls = verifications.flatMap((v) =>
      ((v.documents ?? []) as { url?: string }[]).map((d) => d.url).filter((u): u is string => !!u)
    );
    for (const url of documentUrls) {
      try {
        await del(url);
      } catch (e) {
        console.error("Delete account: could not remove document", me, e);
      }
    }
    if (user.avatarUrl) {
      try {
        await del(user.avatarUrl, { token: process.env.PUBLIC_READ_WRITE_TOKEN });
      } catch (e) {
        console.error("Delete account: could not remove avatar", me, e);
      }
    }
    if (profile.stripeAccountId) {
      try {
        await stripe().accounts.del(profile.stripeAccountId);
      } catch (e) {
        console.error("Delete account: could not remove Stripe account", profile.stripeAccountId, e);
      }
    }

    const response = NextResponse.json({ message: "Your account has been deleted." });
    clearSessionCookie(response);
    return response;
  } catch (err) {
    return handleApiError(err);
  }
}
