// Run once from the project root, after the previous changes: node apply-fix2.mjs
import { readFileSync, writeFileSync } from "node:fs";

function edit(file, find, replace, marker) {
  const src = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  if (src.includes(marker)) return console.log("already done:", file);
  if (!src.includes(find)) { process.exitCode = 1; return console.error("NOT FOUND, edit by hand:", file, "\n ", find); }
  writeFileSync(file, src.split(find).join(replace));
  console.log("updated:", file);
}

// 1. No cleaning posts in any feed.
edit("lib/feed.ts",
  "authorId: { not: viewerAccountProfileId },",
  "authorId: { not: viewerAccountProfileId },\n            category: { companyManaged: false },",
  "companyManaged: false");

// 2. No cleaning posts in the public post list (you still see your own with ?mine=true).
edit("app/api/posts/route.ts",
  "if (mine) clauses.push({ authorId: auth.accountProfileId });",
  "if (mine) clauses.push({ authorId: auth.accountProfileId });\n    else clauses.push({ category: { companyManaged: false } });",
  "companyManaged: false");

// 3. A subcontractor is also a normal user: never offer them their own cleaning request.
edit("lib/cleaning.ts",
  ".filter((w) =>\n      w.subcontractorId === accountProfileId ||",
  ".filter((w) => w.errand.customerId !== accountProfileId)\n    .filter((w) =>\n      w.subcontractorId === accountProfileId ||",
  "w.errand.customerId !== accountProfileId");

const interest = "app/api/cleaning/jobs/[id]/interest/route.ts";
edit(interest,
  "prisma.cleaningWork.findUnique({ where: { id } }),",
  "prisma.cleaningWork.findUnique({ where: { id }, include: { errand: true } }),",
  "include: { errand: true }");
edit(interest,
  'if (!work) throw new ApiError(404, "Cleaning work not found.");',
  'if (!work) throw new ApiError(404, "Cleaning work not found.");\n    if (work.errand.customerId === me) throw new ApiError(400, "You cannot apply for your own cleaning request.");',
  "your own cleaning request");

edit("app/api/admin/cleaning/jobs/[id]/publish/route.ts",
  "id: { not: company.id } },",
  "id: { notIn: [company.id, errand.customerId] } },",
  "notIn: [company.id");
