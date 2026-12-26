import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { requireAdminCapability } from "@/lib/adminPermissions";
import { handleApiError } from "@/lib/apiError";
import { logAdminAction } from "@/lib/auditLog";
import { loadCleaningErrand, findCleaningChat, requireCleaningCompany } from "@/lib/cleaning";

interface Params {
  params: Promise<{ id: string }>; // errand id
}

// One request: customer, chat, payment and the subcontractors who are interested.
export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const auth = await requireAuth(request);
    requireAdminCapability(auth, "MANAGE_CLEANING");
    const company = await requireCleaningCompany();
    const errand = await loadCleaningErrand(id);
    const chat = await findCleaningChat(id, errand.customerId, company.id);

    const [customer, messages, order, people] = await Promise.all([
      prisma.accountProfile.findUnique({
        where: { id: errand.customerId },
        select: { id: true, user: { select: { name: true, email: true, phone: true } } },
      }),
      chat
        ? prisma.message.findMany({ where: { conversationId: chat.id }, orderBy: { createdAt: "asc" }, take: 500 })
        : Promise.resolve([]),
      prisma.orderTx.findUnique({ where: { sourceErrandId: id } }),
      prisma.accountProfile.findMany({
        where: { id: { in: errand.cleaningWork?.interests.map((i) => i.subcontractorId) ?? [] } },
        select: {
          id: true, isActive: true, stripePayoutsEnabled: true,
          user: { select: { name: true, email: true, phone: true } },
        },
      }),
    ]);

    if (chat) {
      await prisma.conversation.update({ where: { id: chat.id }, data: { providerLastReadAt: new Date() } });
    }
    await logAdminAction(auth.accountProfileId, "CLEANING_CASE_VIEWED", "ErrandRequest", id);

    return NextResponse.json({ errand, customer, messages, order, interested: people });
  } catch (err) {
    return handleApiError(err);
  }
}
