# Install

1. Commit or back up your project and database.
2. Copy everything in this folder into the project root.
3. `node apply-changes.mjs` (any `NOT FOUND` line needs fixing by hand).
4. Run `scripts/fix-cleaning-data.sql` on the database. Read its first comments before running.
5. `npx tsc --noEmit`, then deploy. `@vercel/blob` must be 2.3 or newer.
6. Appoint the cleaning company and mark cleaning categories (see "One-time setup" in `docs/ADMIN_API.md`).

You can delete `docs/Anyrun_API_Docs.txt`, `apply-changes.mjs` and `scripts/` afterwards.
