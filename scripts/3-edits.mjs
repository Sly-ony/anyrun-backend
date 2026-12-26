// Run once from the project root: node apply-fix3.mjs
import { readFileSync, writeFileSync } from "node:fs";

function edit(file, marker, pairs) {
  let src = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  if (src.includes(marker)) return console.log("already done:", file);
  for (const [find, replace] of pairs) {
    if (!src.includes(find)) { process.exitCode = 1; return console.error("NOT FOUND, file left unchanged:", file, "\n ", find); }
    src = src.replace(find, () => replace);
  }
  writeFileSync(file, src);
  console.log("updated:", file);
}

const IMPORT = 'import type { OrderSourceType, Prisma } from "@prisma/client";';
const list = "app/api/admin/orders/route.ts";
edit(list, "@/lib/orderMoney", [
  ['import type { Prisma } from "@prisma/client";',
   'import type { Prisma } from "@prisma/client";\nimport { MONEY_INCLUDE, withMoney } from "@/lib/orderMoney";'],
  ['findMany({ where, orderBy: { createdAt: "desc" }, skip, take })',
   'findMany({ where, include: MONEY_INCLUDE, orderBy: { createdAt: "desc" }, skip, take })'],
  ["NextResponse.json({ items, page, pageSize, total })",
   "NextResponse.json({ items: await withMoney(items), page, pageSize, total })"],
]);

edit("app/api/admin/orders/[id]/route.ts", "@/lib/orderMoney", [
  ['import { ApiError, handleApiError } from "@/lib/apiError";',
   'import { ApiError, handleApiError } from "@/lib/apiError";\nimport { MONEY_INCLUDE, withMoney } from "@/lib/orderMoney";'],
  ["prisma.orderTx.findUnique({ where: { id } });",
   "prisma.orderTx.findUnique({ where: { id }, include: MONEY_INCLUDE });"],
  ["NextResponse.json({ order, payment })",
   "NextResponse.json({ order: (await withMoney([order]))[0], payment })"],
]);

// Platform revenue: show cleaning on its own (it is still counted inside ERRAND).
edit("app/api/admin/revenue/route.ts", "@/lib/orderMoney", [
  [IMPORT, IMPORT + '\nimport { MONEY_INCLUDE, orderMoney } from "@/lib/orderMoney";'],
  ["    return NextResponse.json({\n      range:",
`    const cleaningOrders = await prisma.orderTx.findMany({
      where: { ...baseWhere, sourceErrand: { is: { isCleaning: true } } },
      include: MONEY_INCLUDE,
    });
    const cleaning = { orderCount: 0, grossAmount: 0, refundedAmount: 0, earned: 0, expected: 0 };
    for (const o of cleaningOrders) {
      const m = orderMoney(o);
      cleaning.orderCount++;
      cleaning.grossAmount += o.amount;
      cleaning.refundedAmount += o.refundedAmount;
      if (o.escrowStatus === "RELEASED") cleaning.earned += m.platformEarns ?? 0;
      if (o.escrowStatus === "HELD") cleaning.expected += m.platformEarns ?? 0;
    }

    return NextResponse.json({
      cleaning,
      range:`],
]);

// Subcontractors: show what they earned from cleaning.
edit("app/api/account/revenue/route.ts", "cleaningEarnings", [
  ["    return NextResponse.json(response);",
`    if (role === "payee") {
      const done = await prisma.cleaningWork.findMany({
        where: {
          subcontractorId: auth.accountProfileId,
          status: "COMPLETED",
          errand: { is: { order: { is: { escrowStatus: "RELEASED", ...(dateRange ? { createdAt: dateRange } : {}) } } } },
        },
        include: { errand: { include: { order: true } } },
      });
      response.cleaningEarnings = {
        jobCount: done.length,
        totalAmount: Math.round(done.reduce((sum, w) => {
          const o = w.errand.order!;
          return sum + Math.round(w.price * ((o.amount - o.refundedAmount) / o.amount) * 100) / 100;
        }, 0) * 100) / 100,
      };
    }

    return NextResponse.json(response);`],
]);
