# Anyrun: Admin API Reference

Admin endpoints, written from the current code. For everything a normal account can call see `USER_API.md`.

## Conventions

- **Auth:** `Authorization: Bearer <token>` or the `anyrun_session` cookie. Missing/invalid → `401 { "error": "Authentication required." }`.
- **Errors:** always `{ "error": "message" }`, sometimes with extra fields (e.g. `code`). `400` validation · `403` not permitted · `404` not found · `409` conflict/invalid state · `502` Stripe failure.
- **Pagination:** `?page=1&pageSize=20` (max 100) → `{ "items": [], "page": 1, "pageSize": 20, "total": 0 }`.
- **IDs** are `cuid()` strings. Dates are ISO-8601. Money is in GBP pounds (e.g. `15.5`).
- **Sanitized `user`:** `{ id, email, phone, oauthProvider, name, avatarUrl, createdAt, updatedAt }`.
- **`profile`** is the full `AccountProfile` row (roles, accountKind, address, businessName, businessAddress, companyRegistrationNumber, vatNumber, vatRegistered, serviceRegions, isActive, adminRole, jobCategoryIds, suspension fields, stripeAccountId, stripePayoutsEnabled, source, deletedAt, timestamps).

### Admin roles and capabilities

`AccountProfile.adminRole`: `SUPER_ADMIN`, `DEVELOPER`, `EDITOR`, `SUPPORT` or `null`. Failing a check → `403 { "error": "This action requires the MANAGE_USERS admin capability." }` (super-admin-only routes say `"This action requires the super admin role."`).

| Capability | SUPER_ADMIN | DEVELOPER | EDITOR | SUPPORT |
|---|---|---|---|---|
| MANAGE_ADMINS | ✅ | | | |
| VIEW_COMMISSION_RATES | ✅ | ✅ | | |
| MANAGE_COMMISSION_RATES | ✅ | | | |
| MANAGE_CONTENT | ✅ | ✅ | ✅ | |
| MANAGE_USERS | ✅ | ✅ | | ✅ |
| MANAGE_DISPUTES | ✅ | ✅ | | ✅ |
| MANAGE_JOB_CATEGORIES | ✅ | ✅ | | |
| MANAGE_VERIFICATIONS | ✅ | ✅ | | |
| VIEW_PLATFORM_DATA | ✅ | ✅ | | ✅ |
| VIEW_AUDIT_LOG | ✅ | ✅ | | |
| MANAGE_WITHDRAWALS | ✅ | ✅ | | ✅ (unused now: payouts go through Stripe) |

The first super admin is created by the seed script (`ADMIN_EMAIL`/`ADMIN_PASSWORD`), never by the API.

---

## 1. Admin management (super admin only)

| Method & path | Body | Response |
|---|---|---|
| `GET /api/admin/admins` | | `{ admins: [profile] }` oldest first |
| `POST /api/admin/admins` | `{ email, role: "EDITOR"\|"SUPPORT"\|"DEVELOPER" }` | `{ profile }` |
| `DELETE /api/admin/admins/{accountProfileId}` | | `{ profile }` (adminRole null) |

Errors: `404 No account with that email exists yet — they must sign up first.` · `400 Cannot change the role of a super admin…` · `400 This account has no admin role to revoke.` Audit: `ADMIN_ROLE_GRANTED` / `ADMIN_ROLE_REVOKED`.

## 2. Commission rates

Rates are fractions of the job price (`0.15` = 15%). Stripe's processing fee is absorbed out of this commission.

- `GET /api/admin/commission-rates` (VIEW_COMMISSION_RATES) → `{ rates: [{ sourceType, rate, source: "database_override"|"env_default", updatedAt, updatedBy }] }` for `ERRAND`, `RFQ_QUOTATION`, `CATALOG_PURCHASE`, `CLEANING_BOOKING` (only `ERRAND` is used by the live flows).
- `PATCH /api/admin/commission-rates/{sourceType}` (MANAGE_COMMISSION_RATES) body `{ rate: 0..1 }` → `{ rate: <CommissionRate row> }` (read `response.rate.rate`). Audit `COMMISSION_RATE_UPDATED`.

## 3. Verification review

Every checklist item a user submits lands here, **one row per item**.

`type` values: `IDENTITY_DOCUMENT`, `RIGHT_TO_WORK`, `PUBLIC_LIABILITY_INSURANCE`, `COMPANY_REGISTRATION`, `JOB_CATEGORY` (plus legacy `BUSINESS`, `PROVIDER_COMPLIANCE`).

### `GET /api/admin/verifications` (MANAGE_VERIFICATIONS)

Query: `status` (default `PENDING`; `ALL` for everything), `type`, `page`, `pageSize`. Oldest first.

```json
{ "items": [{
  "id": "…", "accountProfileId": "…", "type": "IDENTITY_DOCUMENT", "jobCategoryId": null,
  "status": "PENDING", "documentType": "PASSPORT", "expiresAt": null,
  "documents": [{ "title": "Passport", "url": "https://…" }],
  "notes": null, "rejectionReason": null, "reviewedBy": null,
  "submittedAt": "…", "reviewedAt": null
}], "page": 1, "pageSize": 20, "total": 1 }
```

- `documentType` (identity only): `PASSPORT`, `DRIVING_LICENCE`, `IMMIGRATION_RESIDENCY`.
- `expiresAt` (insurance only, optional): an approved item stops counting once it passes this date.
- Company registration rows: the submitted number is on the account's `profile.companyRegistrationNumber` (fetch with `GET /api/admin/users/{accountProfileId}`).
- Identity and insurance documents are uploaded to the **private** store, so open them through your admin tooling, not a public link.

### `POST /api/admin/verifications/{id}/review`

Body: `{ "decision": "APPROVED" }` or `{ "decision": "REJECTED", "rejectionReason": "…" }` (reason required when rejecting).
Response `{ verification }`. Errors: `409 Only a PENDING verification can be reviewed.`

Side effects: the user gets a `VERIFICATION_UPDATE` notification; for `COMPANY_REGISTRATION` the public `vatRegistered` badge is set to `decision == APPROVED && vatNumber supplied`; legacy `PROVIDER_COMPLIANCE` toggles `canProvideServices`. Audit `VERIFICATION_REVIEWED` (includes the type).

A user's progress bar is computed from approved items, so approving 1 of 3 moves it to 33%; a rejected item lets them resubmit just that one.

## 4. Job categories

Public `GET /api/job-categories` and `GET /api/job-categories/{id}` (see USER_API). Writes need MANAGE_JOB_CATEGORIES.

- `POST /api/job-categories` body `{ name, description?, requiresVerification? }` → `201 { category }`. `409` duplicate name.
- `PATCH /api/job-categories/{id}` body any of `{ name, description, requiresVerification, isActive }` → `{ category }`.
- Related categories (feed's "related" slice): `POST /api/job-categories/{id}/related` body `{ relatedCategoryId }` → `201 { relation }`; `DELETE /api/job-categories/{id}/related/{relatedId}` → `{ success: true }`. Relations are symmetric. Errors: `400` self-relation, `409` already related, `404` not related. Audit `CATEGORY_RELATION_ADDED/REMOVED`.

## 5. Content (MANAGE_CONTENT)

- `POST /api/blog` body `{ title, slug (lowercase-hyphen), content, coverImageUrl?, status?: "DRAFT"|"PUBLISHED" }` → `201 { post }`. `409` slug taken.
- `DELETE /api/blog/{id}` → `{ success: true }` (hard delete).
- `GET /api/blog?status=DRAFT` needs MANAGE_CONTENT, otherwise only published posts are returned (public).
- `POST /api/adverts` body `{ title, imageUrl, linkUrl?, placement?, startDate?, endDate?, isActive? }` → `201 { advert }`; `DELETE /api/adverts/{id}` → `{ success: true }`.

## 6. Users (MANAGE_USERS)

- `GET /api/admin/users?suspended=true&email=…` → `{ items: [{ user, profile }], … }` newest first.
- `GET /api/admin/users/{accountProfileId}` → `{ user, profile }`.
- `POST /api/admin/users/{id}/suspend` body `{ reason }` → `{ profile }`. Blocks every authenticated endpoint immediately; the user is notified. `400` for admin accounts, `409` already suspended. Audit `USER_SUSPENDED`.
- `POST /api/admin/users/{id}/reinstate` → `{ profile }`. `409` if not suspended. Audit `USER_REINSTATED`.
- `GET /api/admin/risk-accounts?level=HIGH|MEDIUM` → accounts with ≥2 disputes against them or ≥2 cancellations, scored: `{ items: [{ profileId, name, email, accountKind, isActive, risk: { level, reasons[], closedJobs, cancelledByThem, cancelRate, disputesAgainst, disputesRaised } }], … }`, HIGH first.

## 7. Businesses added by an admin (super admin only)

- `GET /api/admin/businesses?source=USER|ADMIN|ALL&q=` → `{ items: [{ user, profile }], … }`.
- `POST /api/admin/businesses` body:

```json
{
  "name": "Pat Jones", "email": "ops@acme.co.uk", "phone": "+447700900000", "password": "min-8-chars",
  "businessName": "Acme Cleaning Ltd",
  "businessAddress": { "addressLine1": "10 High St", "city": "Manchester", "state": "Greater Manchester", "postalCode": "M1 1AE" },
  "companyRegistrationNumber": "12345678",
  "serviceRegions": [], "vatNumber": "GB123456789", "insuranceDocumentUrl": "https://…",
  "documents": [{ "title": "Certificate", "url": "https://…" }]
}
```
  → `201 { user, profile }`. The company registration is created **already approved** (admin vouches); `vatRegistered` is true when a VAT number is given. The business still has to submit insurance and complete Stripe payout setup before it can provide work. `409` duplicate email/phone/company number/business name.
- `GET /api/admin/businesses/{id}` → `{ user, profile, documents: [Verification] }` (works for user-registered ones too, read-only).
- `PATCH /api/admin/businesses/{id}` (admin-added only) any of name, email, phone, avatarUrl, password (resets it), address, businessName, businessAddress, serviceRegions, vatNumber, insuranceDocumentUrl. The company registration number cannot be changed here.
- `DELETE /api/admin/businesses/{id}` soft-deletes (deactivates + hides). `409` if the business has unfinished jobs.
- `POST /api/admin/businesses/{id}/documents` body `{ documents: [{title,url}], notes? }` → `201 { verification }` (auto-approved `COMPANY_REGISTRATION`).
- Audit: `BUSINESS_CREATED`, `BUSINESS_UPDATED`, `BUSINESS_DELETED`, `BUSINESS_DOCUMENTS_ADDED`.

## 8. Disputes

Anyone can raise one (see USER_API). Admins (MANAGE_DISPUTES):

- `GET /api/disputes?status=OPEN|IN_REVIEW|RESOLVED|DISMISSED` returns every dispute for admins.
- `GET /api/disputes/{id}` → `{ dispute }`.
- `POST /api/disputes/{id}/manage` body `{ status: "IN_REVIEW"|"RESOLVED"|"DISMISSED", resolutionNotes?, assignedToId? }` (notes required for RESOLVED/DISMISSED). **This only updates the dispute record and notifies the raiser; it does not move money.** Audit `DISPUTE_UPDATED`.
- `GET /api/admin/errands/{id}` is the **case file**: `{ errand, customer, runner, post, conversationId, messages, order, deliveryJob, disputes, timeline, reviews }`. `customer`/`runner` are `{ user, profile, stats: { jobsCompleted, jobsCancelled, disputesRaised, disputesAgainst }, risk: { level, reasons, cancelRate } }`. `messages` is included only when a dispute exists (up to 1000, each with `originalBody` for masked messages and `senderRole`), otherwise `null`. Every view is audited as `ERRAND_CASE_VIEWED`.

### `POST /api/admin/errands/{id}/resolve-dispute` (MANAGE_DISPUTES)

Settles the job and moves the money in one step.

| `outcome` | Job becomes | Money |
|---|---|---|
| `RELEASE_TO_PROVIDER` | COMPLETED | provider paid, minus commission |
| `REFUND_CUSTOMER` | CANCELLED | customer refunded in full |
| `SPLIT` (needs `providerShare`) | COMPLETED | provider paid `providerShare` minus commission, remainder refunded |

Body: `{ "outcome": "SPLIT", "providerShare": 40, "resolutionNotes": "Work was half done." }`
Response: `{ errand, disputes: [resolved], escrow }` where `escrow` is `{ net, commission, refund }` (release/split), `{ refunded }` (refund) or `null` (no money held).

All open disputes on the job become `RESOLVED`, both parties are notified, audit `DISPUTE_ESCROW_RESOLVED`. Stripe is called first: if it fails you get `502` and **nothing is changed**, so it is safe to retry. Errors: `409` no open dispute / job already finished / split without held money; `400` `providerShare` ≥ job price.

## 9. Platform data (VIEW_PLATFORM_DATA, read-only)

- `GET /api/admin/errands` filters `status, category, customerId, runnerId, state, city`.
- `GET /api/admin/orders` filters `sourceType, paymentStatus, payerId, payeeId, startDate, endDate`; `GET /api/admin/orders/{id}` → `{ order, payment }`. An order has `escrowStatus` (`NONE|HELD|RELEASED|REFUNDED`), `refundedAmount`, `commissionRate`, `commissionAmount`, `stripePaymentIntentId`, `stripeChargeId`, `stripeTransferId`.
- `GET /api/admin/delivery-jobs` filters `status, assigneeId`; `GET /api/admin/delivery-jobs/{id}` → `{ job, payment }`.
- `GET /api/admin/revenue?startDate&endDate&paymentStatus=PAID|ALL` → `{ range, paymentStatusFilter, totals: { orderCount, grossAmount, commissionAmount }, bySourceType: [...], deliveryFees: { jobCount, totalAmount } }`. Revenue is commission; delivery fees are shown separately and are not income.

Money now moves through Stripe, so there are no deposit/withdrawal endpoints. Check payments and payouts in the Stripe dashboard (the order stores the Stripe ids).

## 10. Audit log (VIEW_AUDIT_LOG)

`GET /api/admin/audit-log?action=&adminId=&targetType=` → `{ items: [{ id, adminId, action, targetType, targetId, metadata, createdAt }], … }`.

Logged actions: `ADMIN_ROLE_GRANTED`, `ADMIN_ROLE_REVOKED`, `USER_SUSPENDED`, `USER_REINSTATED`, `COMMISSION_RATE_UPDATED`, `VERIFICATION_REVIEWED`, `DISPUTE_UPDATED`, `DISPUTE_ESCROW_RESOLVED`, `ERRAND_CASE_VIEWED`, `BUSINESS_CREATED`, `BUSINESS_UPDATED`, `BUSINESS_DELETED`, `BUSINESS_DOCUMENTS_ADDED`, `CATEGORY_RELATION_ADDED`, `CATEGORY_RELATION_REMOVED`. Content edits and job-category create/edit are not logged.

## 11. Background job

`GET /api/cron/stale-jobs` (Vercel Cron, daily 08:00, `Authorization: Bearer $CRON_SECRET`): reminds customers 72h after delivery, auto-completes after 7 days (then releases the money), and retries any money movement that failed (completed-but-HELD → release, cancelled-but-HELD → refund). Jobs under an open dispute are skipped. It also sends each provider one reminder 14 days before their insurance expires. Returns `{ checked, reminded, autoCompleted, skippedDisputes, retried: { released, refunded }, insuranceReminders }`.

## Known gaps

- No admin screen/endpoint to force-complete a stuck delivery job.
- `COMMISSION` source types for RFQ/catalog/cleaning remain in the enum but no live flow uses them.
