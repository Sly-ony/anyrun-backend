import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { requireAdminCapability } from "@/lib/adminPermissions";
import { handleApiError } from "@/lib/apiError";
import { parsePagination } from "@/lib/pagination";

// Every cleaning request. ?status=OPEN shows the ones still waiting for a price.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    requireAdminCapability(auth, "MANAGE_CLEANING");
    const { searchParams } = new URL(request.url);
    const { skip, take, page, pageSize } = parsePagination(searchParams);
    const status = searchParams.get("status");

    const where: Prisma.ErrandRequestWhereInput = {
      isCleaning: true,
      ...(status ? { status: status as Prisma.EnumErrandStatusFilter["equals"] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.errandRequest.findMany({
        where,
        include: {
          customer: { select: { id: true, user: { select: { name: true, email: true, phone: true } } } },
          cleaningWork: { include: { _count: { select: { interests: true } } } },
          order: { select: { escrowStatus: true } },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take,
      }),
      prisma.errandRequest.count({ where }),
    ]);

    const items = await Promise.all(
      rows.map(async (r) => {
        const chat = await prisma.conversation.findFirst({ where: { errandId: r.id, customerId: r.customerId } });
        const unread = chat
          ? await prisma.message.count({
              where: {
                conversationId: chat.id,
                senderId: r.customerId,
                ...(chat.providerLastReadAt ? { createdAt: { gt: chat.providerLastReadAt } } : {}),
              },
            })
          : 0;
        return { ...r, unreadFromCustomer: unread };
      })
    );

    return NextResponse.json({ items, page, pageSize, total });
  } catch (err) {
    return handleApiError(err);
  }
}
