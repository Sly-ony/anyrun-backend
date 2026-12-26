// Run once from the project root, after copying these files in: node apply-changes.mjs
// Safe to run again: finished edits are skipped.
import { rmSync } from "node:fs";

await import("./scripts/1-edits.mjs");
await import("./scripts/2-edits.mjs");
await import("./scripts/3-edits.mjs");

for (const old of ["app/api/cleaning/jobs/[id]/choose", "docs/CLEANING_AND_ASSISTANT.md"]) {
  rmSync(old, { recursive: true, force: true });
  console.log("removed:", old);
}
console.log(process.exitCode ? "Finished with problems: read the NOT FOUND lines above." : "All changes applied.");
