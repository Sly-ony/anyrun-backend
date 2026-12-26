// Run once from the project root: node apply-small-edits.mjs
import { readFileSync, writeFileSync } from "node:fs";

function edit(file, find, replace) {
  const src = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  if (src.includes(replace)) return console.log("already done:", file);
  if (!src.includes(find)) { process.exitCode = 1; return console.error("NOT FOUND, edit by hand:", file, "\n ", find); }
  writeFileSync(file, src.replace(find, () => replace));
  console.log("updated:", file);
}

// Cleaning prices must not need the company account to hold a trade certificate.
edit("app/api/conversations/[id]/proposals/[messageId]/accept/route.ts",
  "if (jobCategory?.requiresVerification) {",
  "if (jobCategory?.requiresVerification && !target.isCleaning) {");

// Tell the dashboard whether to show the cleaning work section.
const me = "app/api/auth/me/route.ts";
edit(me, 'from "@/lib/verificationRequirements";',
  'from "@/lib/verificationRequirements";\nimport { isSubcontractor } from "@/lib/cleaning";');
edit(me, "isAdmin: !!profile.adminRole,",
  "isAdmin: !!profile.adminRole,\n        seesCleaningWork: await isSubcontractor(profile.id),");
