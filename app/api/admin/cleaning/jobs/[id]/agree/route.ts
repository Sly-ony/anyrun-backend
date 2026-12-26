import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { requireAdminCapability } from "@/lib/adminPermissions";
import { ApiError, handleApiError } from "@/lib/apiError";
import { logAdminAction } from "@/lib/auditLog";
import { loadCleaningErrand, findCleaningChat, requireCleaningCompany } from "@/lib/cleaning";

interface Params {
  params: Promise<{ id: string }>;
}

const schema = z.object({ proposalMessageId: z.string().min(1).optional() });

// {}                      agree to the price the customer posted
// { proposalMessageId }   agree to a price the customer proposed in chat
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    requireAdminCapability(auth, "MANAGE_CLEANING");
    const { proposalMessageId } = schema.parse(await request.json().catch(() => ({})));
    const company = await requireCleaningCompany();
    const errand = await loadCleaningErrand(id);
    if (errand.status !== "OPEN") throw new ApiError(409, "This request is no longer open.");

    const chat = await findCleaningChat(id, errand.customerId, company.id);
    let price = errand.budget;
    if (proposalMessageId) {
      const proposal = chat
        ? await prisma.message.findFirst({
            where: {
              id: proposalMessageId, conversationId: chat.id, senderId: errand.customerId,
              type: "PRICE_PROPOSAL", proposalStatus: "PENDING",
            },
          })
        : null;
      if (!proposal) throw new ApiError(404, "No pending price from the customer with that id.");
      price = proposal.amount;
    }
    if (price == null || price <= 0) throw new ApiError(409, "There is no price to agree yet.");

    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.errandRequest.updateMany({
        where: { id, status: "OPEN" },
        data: { status: "ACCEPTED", runnerId: company.id, agreedPrice: price, conversationId: chat?.id },
      });
      if (changed.count === 0) throw new ApiError(409, "This request was just changed. Refresh and try again.");
      if (chat) {
        if (proposalMessageId) {
          await tx.message.update({ where: { id: proposalMessageId }, data: { proposalStatus: "ACCEPTED", errandId: id } });
        }
        await tx.message.updateMany({
          where: { conversationId: chat.id, type: "PRICE_PROPOSAL", proposalStatus: "PENDING" },
          data: { proposalStatus: "CANCELLED" },
        });
      }
      await tx.errandEvent.create({
        data: { errandId: id, actorId: auth.accountProfileId, fromStatus: "OPEN", toStatus: "ACCEPTED", note: "Price agreed by admin" },
      });
      await tx.notification.create({
        data: {
          recipientId: errand.customerId,
          type: "GENERAL",
          title: "Your cleaning price is agreed",
          message: `The price is £${price.toFixed(2)}. Pay to confirm your booking.`,
          relatedErrandId: id,
        },
      });
      return tx.errandRequest.findUnique({ where: { id } });
    });

    await logAdminAction(auth.accountProfileId, "CLEANING_PRICE_AGREED", "ErrandRequest", id, { price });
    return NextResponse.json({ errand: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
