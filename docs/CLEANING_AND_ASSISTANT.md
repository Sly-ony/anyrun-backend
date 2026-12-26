# Cleaning and help assistant (for the frontend)

## Setup (backend, once)
1. `npx prisma migrate dev --name cleaning_company` then `npx prisma generate`
2. Run `cleaning-setup.sql`
3. Super admin creates the business, then `POST /api/admin/cleaning-company { accountProfileId }`. The company logs in with that account.

## Flow
| Step | Who | Call |
|---|---|---|
| Post a cleaning job | customer | `POST /api/posts` type NEED, cleaning `categoryId`, `budget`, `location`, `serviceAddress` (addressLine1, city, state, postalCode), `cleaningType` DOMESTIC/COMMERCIAL/OTHER. Returns `{ post: null, errand }` |
| My cleaning jobs | customer | `GET /api/errands?mine=true` |
| See requests | company | `GET /api/errands` (open) |
| Accept the price | company | `POST /api/errands/{id}/accept` |
| Or negotiate | company | `POST /api/conversations { errandId }`, then proposals |
| Pay | customer | `POST /api/errands/{id}/fund` |
| Offer to cleaners | company | `POST /api/cleaning/jobs { errandId, price, details? }` |
| Browse work | cleaner | `GET /api/cleaning/jobs` (area only) |
| Show interest | cleaner | `POST /api/cleaning/jobs/{id}/interest` |
| Choose cleaner (after payment) | company | `POST /api/cleaning/jobs/{workId}/choose { subcontractorId }` |
| Start / delivered | company | `POST /api/errands/{id}/status` IN_PROGRESS, DELIVERED |
| Confirm | customer | `POST /api/errands/{id}/status` COMPLETED |

On completion the chosen cleaner is paid their price; the difference stays in the platform's Stripe balance.
The chosen cleaner sees `address` in `GET /api/cleaning/jobs`. Customer and cleaner never see each other's identity.
Cleaning jobs never appear in the feed, post lists or other providers' notifications. Cleaning offers cannot be posted.
Anyone who selects the Cleaning category (`POST /api/account/job-categories`) is a subcontractor; do not label them as such in the UI.

## Help assistant
`POST /api/assistant` (public) `{ messages: [{ role: "user"|"assistant", content }] }` (max 10, send the recent history) returns `{ reply, articles: [{ id, title, body }] }`. `429` too many questions, `503` not configured.
