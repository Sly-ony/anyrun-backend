import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { requireAdminCapability } from "@/lib/adminPermissions";
import { ApiError, handleApiError } from "@/lib/apiError";
import { logAdminAction } from "@/lib/auditLog";
import { notifyNewMessage } from "@/lib/chat";
import { loadCleaningErrand, findCleaningChat, requireCleaningCompany } from "@/lib/cleaning";

interface Params {
  params: Promise<{ id: string }>;
}

const schema = z
  .object({
    body: z.string().trim().min(1).max(4000).optional(),
    amount: z.number().positive().max(1_000_000).optional(), // send this to propose a price
  })
  .refine((d) => d.body || d.amount !== undefined, { message: "Send a message or a price." });

// The admin talks to the customer, and can propose a price. The customer accepts it in their chat.
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    requireAdminCapability(auth, "MANAGE_CLEANING");
    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const d = schema.parse(body);
    const company = await requireCleaningCompany();
    const errand = await loadCleaningErrand(id);
    const amount = d.amount === undefined ? undefined : Math.round(d.amount * 100) / 100;
    if (amount !== undefined && errand.status !== "OPEN") {
      throw new ApiError(409, "The price for this request can no longer be changed.");
    }

    const chat =
      (await findCleaningChat(id, errand.customerId, company.id)) ??
      (await prisma.conversation.create({
        data: { customerId: errand.customerId, providerId: company.id, errandId: id },
      }));

    const message = await prisma.$transaction(async (tx) => {
      if (amount !== undefined) {
        await tx.message.updateMany({
          where: { conversationId: chat.id, type: "PRICE_PROPOSAL", proposalStatus: "PENDING" },
          data: { proposalStatus: "CANCELLED" },
        });
      }
      const created = await tx.message.create({
        data: {
          conversationId: chat.id,
          senderId: company.id,
          body: d.body,
          ...(amount !== undefined
            ? { type: "PRICE_PROPOSAL" as const, amount, proposalStatus: "PENDING" as const }
            : { type: "TEXT" as const }),
        },
      });
      await tx.conversation.update({
        where: { id: chat.id },
        data: { lastMessageAt: new Date(), providerLastReadAt: new Date() },
      });
      return created;
    });

    await notifyNewMessage(
      errand.customerId,
      chat.id,
      amount !== undefined ? "New price for your cleaning" : "New message",
      amount !== undefined ? `A price of £${amount.toFixed(2)} was proposed.` : "You have a message about your cleaning request.",
      amount === undefined
    );
    if (amount !== undefined) {
      await logAdminAction(auth.accountProfileId, "CLEANING_PRICE_PROPOSED", "ErrandRequest", id, { amount });
    }
    return NextResponse.json({ message }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
