# Frontend changes

Full details are in `ADMIN_API.md` (admin website) and `USER_API.md` (website and app). Currency is GBP (£).

## Admin website

**New pages**
- **Subcontractors:** list and detail, from `/api/admin/cleaning/subcontractors`. On the detail page the name is at `user.name`.
- **Cleaning jobs:** list, detail, chat, agree price, publish, assign, start/delivered/cancel, from `/api/admin/cleaning/jobs`.

**Publish screen: two different prices**
- Customer price (`agreedPrice`, for example £40): read only.
- Subcontractor pay (for example £25): the admin types it. Send it as `price`. Do not pre-send the agreed price.
- Company keeps: £15. It cannot be negative.

**Assign list:** show `interested[]` and send `interested[].id` as `subcontractorId`.

**Documents:** do not link to the stored file URL. Use `GET /api/admin/verifications/{id}/documents/{index}` with the sign-in token (code example in `ADMIN_API.md`).

**Orders:** show `providerName`, `providerReceives` and `platformEarns`. Do not calculate from `commissionAmount`. Show `null` as "Not set yet".

**Revenue:** `cleaning` is a separate block, already counted inside `ERRAND`. Do not add it to the totals.

**Categories:** add a "Cleaning or cleaning-related" tick box that sends `companyManaged`.

## Website and app

- **Posting a job:** cleaning stays in the category list. When the chosen category has `companyManaged: true`, also ask for the street address (`serviceAddress`) and `cleaningType`. The response has `post: null`, so go to the job page, not a post page.
- **Feed:** cleaning posts no longer appear in `items`. People who selected a cleaning category also get `cleaningJobs`: show it as its own "Cleaning work" section.
- **Cleaning work page:** show it when `/api/auth/me` has `account.seesCleaningWork: true`. It uses `GET /api/cleaning/jobs`, and "I'm interested" calls `POST /api/cleaning/jobs/{id}/interest`. These people can still hire and post jobs as normal.
- Do not call them "subcontractors" on screen.
- **Remove** any screen where a cleaning company publishes jobs or chooses cleaners. That is now in the admin website only.
- **Earnings page:** add `cleaningEarnings` `{ jobCount, totalAmount }` from `GET /api/account/revenue`.
- **Help assistant:** same request and response as before.
