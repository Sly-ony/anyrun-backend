import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/guard";
import { ApiError, handleApiError } from "@/lib/apiError";
import { createDeliveryJobSchema } from "@/lib/validation/delivery";
import { parsePagination } from "@/lib/pagination";
import { requireVerified } from "@/lib/verificationRequirements";
import { anyRegionMatch } from "@/lib/region";
import { asLocation, asLocationArray } from "@/lib/json";
import type { Prisma } from "@prisma/client";

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request);

    const body = await request.json().catch(() => {
      throw new ApiError(400, "Request body must be valid JSON.");
    });
    const data = createDeliveryJobSchema.parse(body);

    // Verify the caller actually owns the thing they're requesting delivery for.
    if (data.errandRequestId) {
      const errand = await prisma.errandRequest.findUnique({ where: { id: data.errandRequestId } });
      if (!errand) throw new ApiError(404, "Errand request not found.");
      if (errand.customerId !== auth.accountProfileId) {
        throw new ApiError(403, "Only the customer who posted this errand can request delivery for it.");
      }
      const existing = await prisma.deliveryJob.findUnique({ where: { errandRequestId: errand.id } });
      if (existing) throw new ApiError(409, "A delivery job already exists for this errand.");
    } else if (data.relatedOrderId) {
      const order = await prisma.orderTx.findUnique({ where: { id: data.relatedOrderId } });
      if (!order) throw new ApiError(404, "Order not found.");
      if (order.payerId !== auth.accountProfileId) {
        throw new ApiError(403, "Only the buyer of this order can request delivery for it.");
      }
      if (order.paymentStatus !== "PAID") {
        throw new ApiError(409, "Delivery can only be requested for a PAID order.");
      }
    }

    const job = await prisma.deliveryJob.create({
      data: {
        errandRequestId: data.errandRequestId,
        relatedOrderId: data.relatedOrderId,
        pickupAddress: data.pickupAddress,
        dropoffAddress: data.dropoffAddress,
        deliveryFee: data.deliveryFee,
        scheduledAt: data.scheduledAt,
        status: "REQUESTED",
      },
    });

    return NextResponse.json({ job }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

/** What a runner may see before claiming a job: areas only, never the full street addresses. */
function summarise(location: unknown) {
  const l = asLocation(location);
  return {
    state: l.state,
    city: l.city,
    postcodeArea: l.postalCode ? l.postalCode.trim().split(/\s+/)[0] : null,
  };
}

// GET /api/delivery-jobs
//   (no filter)           jobs I requested (via my errands/orders)
//   ?assignedToMe=true    jobs assigned to me
//   ?available=true       open jobs I can claim (provider tier). Limited to my service regions
//                         when I have any; add &allRegions=true to see every open job.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const { searchParams } = new URL(request.url);
    const { skip, take, page, pageSize } = parsePagination(searchParams);
    const assignedToMe = searchParams.get("assignedToMe") === "true";
    const available = searchParams.get("available") === "true";
    const me = auth.accountProfileId;

    const [myErrands, myOrders] = await Promise.all([
      prisma.errandRequest.findMany({ where: { customerId: me }, select: { id: true } }),
      prisma.orderTx.findMany({ where: { payerId: me }, select: { id: true } }),
    ]);

    if (available) {
      await requireVerified(auth, "PROVIDER");

      const clauses: Prisma.DeliveryJobWhereInput[] = [{ status: "REQUESTED" }, { assigneeId: null }];
      if (searchParams.get("allRegions") !== "true") {
        const profile = await prisma.accountProfile.findUnique({
          where: { id: me },
          select: { serviceRegions: true },
        });
        const regions = asLocationArray(profile?.serviceRegions);
        if (regions.length > 0) clauses.push(anyRegionMatch("pickupAddress", regions));
      }

      const candidates = await prisma.deliveryJob.findMany({
        where: { AND: clauses },
        orderBy: { createdAt: "desc" },
        take: 500,
      });

      // Never offer a runner their own request. Done in memory (jobs link to their
      // requester only through the errand/order, and nullable columns break NOT filters).
      const mineErrands = new Set(myErrands.map((e) => e.id));
      const mineOrders = new Set(myOrders.map((o) => o.id));
      const open = candidates.filter(
        (j) =>
          !(j.errandRequestId && mineErrands.has(j.errandRequestId)) &&
          !(j.relatedOrderId && mineOrders.has(j.relatedOrderId))
      );

      const items = open.slice(skip, skip + take).map((j) => ({
        id: j.id,
        status: j.status,
        deliveryFee: j.deliveryFee,
        scheduledAt: j.scheduledAt,
        createdAt: j.createdAt,
        pickup: summarise(j.pickupAddress),
        dropoff: summarise(j.dropoffAddress),
      }));

      return NextResponse.json({ items, page, pageSize, total: open.length, available: true });
    }

    const where: Prisma.DeliveryJobWhereInput = assignedToMe
      ? { assigneeId: me }
      : {
          OR: [
            { errandRequestId: { in: myErrands.map((e) => e.id) } },
            { relatedOrderId: { in: myOrders.map((o) => o.id) } },
          ],
        };

    const [items, total] = await Promise.all([
      prisma.deliveryJob.findMany({ where, orderBy: { createdAt: "desc" }, skip, take }),
      prisma.deliveryJob.count({ where }),
    ]);

    return NextResponse.json({ items, page, pageSize, total });
  } catch (err) {
    return handleApiError(err);
  }
}
