# Anyrun Admin Guide (API)

For the developer building the admin portal. Everything a normal account does is in `USER_API.md`.

## The basics

- **Sign in** with `POST /api/auth/login`, then send `Authorization: Bearer <token>` (or use the session cookie).
- **Errors** look like `{ "error": "message" }`. `400` bad input, `401` not signed in, `403` not allowed, `404` not found, `409` not possible right now, `502` Stripe failed, `503` not set up.
- **Lists** accept `?page=1&pageSize=20` (max 100) and return `{ items, page, pageSize, total }`.
- **Money** is in pounds (`15.5`). Dates are ISO-8601.

## Who can do what

| Permission | Super admin | Developer | Editor | Support |
|---|---|---|---|---|
| Add or remove admins, add businesses | Yes | | | |
| Change commission rates | Yes | | | |
| See commission rates | Yes | Yes | | |
| Blog and adverts | Yes | Yes | Yes | |
| Cleaning and subcontractors | Yes | Yes | | Yes |
| Users and disputes | Yes | Yes | | Yes |
| View jobs, orders, deliveries, revenue | Yes | Yes | | Yes |
| Categories, document review, audit log | Yes | Yes | | |

The first super admin is created by the seed script (`ADMIN_EMAIL`, `ADMIN_PASSWORD`).

---

## Cleaning

The owners handle all cleaning. Customers' requests are private, and the admin portal is where they are managed.

### One-time setup

1. Create the company's business account: `POST /api/admin/businesses`.
2. Appoint it: `POST /api/admin/cleaning-company` `{ "accountProfileId": "..." }`. `GET` on the same path shows the current one. Nobody needs to sign in as this account; it is the name customers see in chat and on their payment records.
3. Mark every cleaning and cleaning-related category (for example Cleaning, Window Cleaning, Carpet Cleaning): `PATCH /api/job-categories/{id}` `{ "companyManaged": true }`. **Check this for "Cleaning" itself**, or cleaning jobs will be posted publicly.

### Subcontractors page

Anyone who selects a cleaning category is automatically a subcontractor.

| Call | Shows |
|---|---|
| `GET /api/admin/cleaning/subcontractors?q=` | Name, email, phone, regions, categories and certificate status, payout status, job counts. `q` searches name, email, phone |
| `GET /api/admin/cleaning/subcontractors/{id}` | Full profile, documents, verification checklist and work history |

To block one, use *Suspend a user* below. To approve documents, use *Document review*.

### Cleaning jobs, step by step

`{id}` is the job (errand) id in every call.

| Step | Call |
|---|---|
| 1. See requests | `GET /api/admin/cleaning/jobs?status=OPEN` (`unreadFromCustomer` shows new messages) |
| 2. Open one | `GET /api/admin/cleaning/jobs/{id}` returns `{ errand, customer, messages, order, interested }` |
| 3. Talk or propose a price | `POST .../{id}/messages` `{ "body": "...", "amount": 120 }` (either or both) |
| 4a. Accept the customer's posted price | `POST .../{id}/agree` `{}` |
| 4b. Accept a price the customer proposed | `POST .../{id}/agree` `{ "proposalMessageId": "..." }` |
| 4c. Or the customer accepts your price | Nothing for you to do |
| 5. Post it to subcontractors | `POST .../{id}/publish` `{ "price": 90, "details": "..." }` |
| 6. Customer pays | Wait until `order.escrowStatus` is `HELD` |
| 7. Choose a subcontractor | `POST .../{id}/assign` `{ "subcontractorId": "..." }` |
| 8. Start, then finish | `POST .../{id}/status` `{ "status": "IN_PROGRESS" }`, then `"DELIVERED"` |
| 9. Customer confirms | The subcontractor is paid |

- **Two prices:** step 4 agrees what the customer pays (for example £40). Step 5 sets what the subcontractor gets (for example £25). The company keeps the £15. Subcontractors see only £25, and it cannot exceed £40.
- `details` is shown to subcontractors, so leave out names, addresses and phone numbers.
- You can publish again to edit, until a subcontractor is chosen.
- To cancel before delivery: `POST .../{id}/status` `{ "status": "CANCELLED" }`. Held money is refunded.
- Subcontractors see jobs in their regions (all regions if they have set none).

---

## Admins (super admin only)

- `GET /api/admin/admins`
- `POST /api/admin/admins` `{ email, role: "EDITOR" | "SUPPORT" | "DEVELOPER" }`. The person must already have an account.
- `DELETE /api/admin/admins/{accountProfileId}`

## Users

- `GET /api/admin/users?email=&suspended=true`
- `GET /api/admin/users/{accountProfileId}`
- `POST /api/admin/users/{id}/suspend` `{ reason }`: blocks them immediately. Admins cannot be suspended.
- `POST /api/admin/users/{id}/reinstate`
- `GET /api/admin/risk-accounts?level=HIGH|MEDIUM`: accounts with repeated disputes or cancellations.

## Document review

- `GET /api/admin/verifications?status=PENDING&type=` (`status=ALL` for everything), oldest first.
- `POST /api/admin/verifications/{id}/review` `{ "decision": "APPROVED" }` or `{ "decision": "REJECTED", "rejectionReason": "..." }`.

Types: `IDENTITY_DOCUMENT`, `RIGHT_TO_WORK`, `PUBLIC_LIABILITY_INSURANCE`, `COMPANY_REGISTRATION`, `JOB_CATEGORY`. The user is notified of the result. Documents are stored privately.

## Job categories

- `POST /api/job-categories` `{ name, description?, requiresVerification?, companyManaged? }`
- `PATCH /api/job-categories/{id}` with any of those, or `isActive`
- `POST /api/job-categories/{id}/related` `{ relatedCategoryId }` and `DELETE /api/job-categories/{id}/related/{relatedId}`

"Related" only affects the feed. It does not make a category a cleaning category; `companyManaged` does.

## Businesses added by an admin (super admin only)

- `GET /api/admin/businesses?source=USER|ADMIN|ALL&q=`
- `POST /api/admin/businesses`: `name, email, password, businessName, businessAddress, companyRegistrationNumber` are required; `phone, avatarUrl, address, serviceRegions, vatNumber, insuranceDocumentUrl, documents` are optional. The company registration is approved automatically.
- `GET`, `PATCH`, `DELETE /api/admin/businesses/{id}`. Only admin-added businesses can be changed or deleted; deleting is refused while jobs are unfinished.
- `POST /api/admin/businesses/{id}/documents` `{ documents: [{ title, url }], notes? }`

## Disputes

- `GET /api/disputes?status=` and `GET /api/disputes/{id}`
- `GET /api/admin/errands/{id}`: the case file (people, payment, timeline, and chat if disputed).
- `POST /api/disputes/{id}/manage` `{ status: "IN_REVIEW" | "RESOLVED" | "DISMISSED", resolutionNotes?, assignedToId? }`. **Does not move money.**
- `POST /api/admin/errands/{id}/resolve-dispute` `{ outcome, providerShare?, resolutionNotes }`. **Moves the money.**

| Outcome | Result |
|---|---|
| `RELEASE_TO_PROVIDER` | Job completed, provider paid |
| `REFUND_CUSTOMER` | Job cancelled, customer refunded |
| `SPLIT` with `providerShare` | Provider paid that share, rest refunded |

If Stripe fails you get `502`, nothing changes, and you can retry.

## Content

- `POST /api/blog` `{ title, slug, content, coverImageUrl?, status? }`, `DELETE /api/blog/{id}`, `GET /api/blog?status=DRAFT`
- `POST /api/adverts` `{ title, imageUrl, linkUrl?, placement?, startDate?, endDate?, isActive? }`, `DELETE /api/adverts/{id}`

## Money and reports

- `GET /api/admin/errands?status&category&customerId&runnerId&state&city`
- `GET /api/admin/orders?sourceType&paymentStatus&payerId&payeeId&startDate&endDate`, `GET /api/admin/orders/{id}`
- `GET /api/admin/delivery-jobs?status&assigneeId`, `GET /api/admin/delivery-jobs/{id}`
- `GET /api/admin/revenue?startDate&endDate&paymentStatus=PAID|ALL`
- `GET /api/admin/commission-rates`, `PATCH /api/admin/commission-rates/{sourceType}` `{ rate }` (`0.15` = 15%). Cleaning does not use a rate.
- `GET /api/admin/audit-log?action&adminId&targetType`

## Automatic daily task

`GET /api/cron/stale-jobs` (with `Authorization: Bearer <CRON_SECRET>`) reminds customers to confirm after 3 days, completes jobs after 7 days, retries failed payments, and warns about expiring insurance.

## Viewing uploaded documents

`GET /api/admin/verifications/{id}/documents/{index}` returns the file itself (`index` starts at 0).
Do not link to `documents[].url`: private files refuse direct access.

With a Bearer token, fetch the file first, then show it:

```js
const res = await fetch(`${API}/api/admin/verifications/${id}/documents/${i}`, {
  headers: { Authorization: `Bearer ${token}` },
});
if (!res.ok) throw new Error((await res.json()).error);
const objectUrl = URL.createObjectURL(await res.blob());
// use it in <img>, <iframe> or a download link
```

## Response formats

### `GET /api/admin/cleaning/subcontractors`

```json
{ "items": [{
    "id": "profileId", "name": "Sam Lee", "email": "sam@x.co.uk", "phone": "+44...", "avatarUrl": null,
    "accountKind": "INDIVIDUAL", "businessName": null, "isActive": true,
    "serviceRegions": [{ "state": "Greater London", "city": "London" }],
    "payoutsEnabled": true,
    "categories": [{ "id": "…", "name": "Cleaning", "verification": "PENDING" }],
    "jobs": { "assigned": 1, "completed": 4 },
    "createdAt": "…"
  }], "page": 1, "pageSize": 20, "total": 1 }
```
`verification`: `NOT_REQUIRED`, `NOT_SUBMITTED`, `PENDING`, `APPROVED`, `REJECTED`.

### `GET /api/admin/cleaning/subcontractors/{id}`

The name is at `user.name`, not at the top level.

```json
{ "user": { "name": "…", "email": "…", "phone": "…", "avatarUrl": null },
  "profile": { "id": "…", "isActive": true, "serviceRegions": [], "jobCategoryIds": [] },
  "verification": { "items": [], "basic": {}, "provider": {} },
  "documents": [{ "id": "verificationId", "type": "IDENTITY_DOCUMENT", "status": "APPROVED",
                  "documents": [{ "title": "Passport", "url": "…" }] }],
  "work": [{ "id": "…", "errandId": "…", "price": 90, "status": "COMPLETED" }] }
```
To open a file: `/api/admin/verifications/{documents[i].id}/documents/{j}`, where `j` is the position in `documents[i].documents`.

### `GET /api/admin/cleaning/jobs`

`items[]` are job records (`id, description, location, serviceAddress, budget, agreedPrice, status, createdAt, …`) plus:

```json
{ "customer": { "id": "…", "user": { "name": "…", "email": "…", "phone": "…" } },
  "cleaningWork": { "price": 90, "status": "OPEN", "subcontractorId": null, "_count": { "interests": 2 } },
  "order": { "escrowStatus": "HELD" },
  "unreadFromCustomer": 0 }
```
`cleaningWork` is `null` until published; `order` is `null` until paid.

### `GET /api/admin/cleaning/jobs/{id}`

```json
{ "errand": { "id": "…", "status": "ACCEPTED", "agreedPrice": 120,
              "cleaningWork": { "status": "OPEN", "price": 90, "subcontractorId": null, "interests": [] } },
  "customer": { "id": "…", "user": { "name": "…", "email": "…", "phone": "…" } },
  "messages": [{ "id": "…", "senderId": "…", "type": "PRICE_PROPOSAL", "body": null, "amount": 120, "proposalStatus": "PENDING" }],
  "order": null,
  "interested": [{ "id": "profileId", "isActive": true, "stripePayoutsEnabled": true,
                   "user": { "name": "…", "email": "…", "phone": "…" } }] }
```
**Assign list:** show `interested[]` and send `interested[].id` as `subcontractorId`. Do not use the ids in `errand.cleaningWork.interests`. A message is from the customer when `senderId` equals `customer.id`.

## Money on cleaning jobs

Cleaning has no commission rate. The company keeps the customer's price minus the subcontractor's pay.

`GET /api/admin/orders` and `/{id}` now give these on every order. **Show them; do not calculate `amount - commissionAmount`.**

| Field | Meaning |
|---|---|
| `isCleaning` | Cleaning order |
| `providerId`, `providerName` | Who is paid. For cleaning, the subcontractor (`null` until chosen). `payeeId` is the company |
| `providerReceives` | Their pay (`null` until the job is published) |
| `platformEarns` | What the platform keeps |

`GET /api/admin/revenue` adds `cleaning: { orderCount, grossAmount, refundedAmount, earned, expected }`. `earned` is from released payments, `expected` from money still held. These orders are also counted under `ERRAND`, so do not add them to the totals.
