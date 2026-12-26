# Anyrun: User API Reference

Everything a normal account can call, written from the current code. Admin endpoints are in `ADMIN_API.md`.

## How the product works (short)

- Anyone can register as an **individual** or a **business**. **Every account can both hire and provide work**; there is no permanent role split.
- **No documents are asked for at registration.** After sign-in the dashboard shows a "Verify your account" modal with a progress loader, and the user submits documents on a verification page. An admin approves each document separately.
- What a user may do depends on which items are approved (the "gate", section 3).
- **A job post and its job are one thing.** Posting a job (a NEED post) creates both together; the post is what people browse and chat on, and the job underneath carries status, payment, disputes and reviews (section 4).
- Customers pay through **Stripe**. The platform holds the money until the job is done, then pays the provider's bank account (section 9).

## Conventions

- **Auth:** `Authorization: Bearer <token>` (from register/login) or the `anyrun_session` httpOnly cookie. Missing → `401 { "error": "Authentication required." }`. Endpoints marked *(public)* need none.
- **Suspended accounts:** once an admin suspends an account, every authenticated request returns `403 { "error": "Your account has been suspended.", "code": "ACCOUNT_SUSPENDED", "reason": "<admin's reason>", "suspendedAt": "…" }`; logging in returns the same. Show a "suspended" screen for this code. A plain `401` (`Authentication required.` or `Session is no longer valid.`) means log in again (the account was deleted).
- **Errors:** `{ "error": "message" }`, sometimes with extra fields such as `code`. `400` validation · `401` · `403` not permitted · `404` · `409` conflict/invalid state · `413` file too large · `500`/`502`.
- **Pagination:** `?page=1&pageSize=20` (max 100) → `{ items, page, pageSize, total }`.
- **IDs** are `cuid()` strings; dates ISO-8601; money in GBP pounds.
- **`Location`** (regions, job locations): `{ country: "United Kingdom", state, city, area?, postalCode?, latitude?, longitude? }`. Country is optional and always stored as United Kingdom; `state` and `city` required.
- **`Address`** (full street address): `{ addressLine1, addressLine2?, city, state, postalCode (valid UK postcode), country?, latitude?, longitude? }`.
- **Sanitized `user`:** `{ id, email, phone, oauthProvider, name, avatarUrl, createdAt, updatedAt }`.
- **`profile`:** `{ id, userId, roles, bio, accountKind: "INDIVIDUAL"|"BUSINESS", address, businessName, businessAddress, companyRegistrationNumber, vatNumber, vatRegistered, serviceRegions[], isActive, jobCategoryIds[], stripeAccountId, stripePayoutsEnabled, stripeDetailsSubmitted, createdAt, updatedAt, … }`. Do not branch UI on `roles`; use `/api/auth/me → account` instead.

---

## 1. Auth

### `POST /api/auth/register/individual` · `POST /api/auth/register/business` *(public)*

```json
{
  "email": "jane@example.co.uk", "phone": "+447700900000", "password": "min-8-chars", "name": "Jane Doe",
  "intent": "PROVIDE_SERVICE",
  "address": { "addressLine1": "221B Baker Street", "city": "London", "state": "Greater London", "postalCode": "NW1 6XE" },
  "serviceRegions": [{ "state": "Greater London", "city": "London" }]
}
```
`phone` and `serviceRegions` optional. `intent` (`PROVIDE_SERVICE`|`NEED_SERVICE`) is required but **does not restrict anything**. The account kind comes from the URL. Business name is set afterwards with `PATCH /api/account`.
→ `201 { user, profile, token }` and a session cookie. `409 An account with this email or phone already exists.`

### `POST /api/auth/login` *(public)*
`{ email, password }` → `{ user, profile, token }`. `401 Invalid email or password.` · `403 ACCOUNT_SUSPENDED` (with `reason`) · `403 ACCOUNT_DEACTIVATED` (account deleted by an admin)

### `POST /api/auth/logout` → `{ success: true }`

### `GET /api/auth/me`
```json
{
  "user": {}, "profile": {},
  "jobCategories": [{ "id": "…", "name": "Cleaning" }],
  "account": { "kind": "INDIVIDUAL", "providesServices": true, "canProvideServices": false, "canPostJobs": true, "isAdmin": false },
  "onboarding": {
    "missing": ["profilePicture", "IDENTITY_DOCUMENT", "RIGHT_TO_WORK"],
    "nextStep": "profilePicture",
    "verification": { "items": [], "basic": { "approved": 0, "total": 1, "percent": 0, "complete": false }, "provider": { "approved": 0, "total": 4, "percent": 0, "complete": false } }
  }
}
```
`canPostJobs` = basic tier complete; `canProvideServices` = provider tier complete. `missing` also contains `businessDetails` for a business with no `businessName`. `onboarding.verification` has the same shape as section 3's checklist. `401 Session is no longer valid.`

### Password
- `POST /api/auth/password-reset/request` *(public)* `{ email }` → always `{ message }` (never reveals whether the email exists). The reset link is emailed through Resend (`RESEND_API_KEY`, `EMAIL_FROM`). For local testing only, setting `DEV_RETURN_RESET_TOKEN=true` also returns `devOnlyToken`; it is ignored in production.
- `POST /api/auth/password-reset/confirm` *(public)* `{ token, newPassword }` → `{ message }`. `400` invalid/expired/used link (1 hour).
- `POST /api/account/change-password` `{ currentPassword, newPassword (≥8) }` → `{ message }`.

### Uploads: `POST /api/uploads`
`multipart/form-data` with `file` (max 15 MB) and optional `kind=document`. **Always send `kind=document` for identity, right-to-work, insurance and company documents**: it stores them privately. Everything else (avatars, job photos) is public.
→ `201 { url, pathname, contentType, size }`. Pass the `url` into whichever endpoint needs it.

---

### Delete account: `POST /api/account/delete`
`{ "password": "…", "confirm": "DELETE" }` → `{ message }` and the session is cleared. Removes personal details, documents and the Stripe payout account, cancels open jobs and closes posts. Job, payment and dispute records are kept without name, email or phone. Cannot be undone.
`409 ACCOUNT_HAS_PENDING_ACTIVITY` while there are unfinished jobs, held payments, open disputes, unfinished deliveries or assigned cleaning work. `400` wrong password. Admin and cleaning company accounts cannot be deleted here.

---

## 2. Account

### `PATCH /api/account`
Any of `name, avatarUrl, phone, bio (≤500, ""/null clears), address, businessName, businessAddress, serviceRegions (≤30)`. Addresses replace the whole address. → `{ user, profile }`.
Not changeable here (returns `400` with a specific message): email, password, roles, accountKind, adminRole, VAT/insurance, canProvideServices, jobCategoryIds, isActive. `businessName`/`businessAddress` only for business accounts, and are locked once verified (`409`). `409` phone already used.

### Public profiles *(public)*
- `GET /api/accounts?source=USER|ADMIN|ALL&q=` → `{ items: [{ id, name, avatarUrl, businessName, businessLocation, serviceRegions, source, createdAt }], … }` (active businesses).
- `GET /api/accounts/{id}` →
```json
{ "account": { "id": "…", "name": "…", "avatarUrl": null, "bio": null, "roles": [], "businessName": "Acme Ltd",
  "source": "USER", "vatRegistered": true, "companyRegistrationNumber": "12345678", "registeredIn": "England & Wales",
  "businessLocation": { "country": "United Kingdom", "state": "…", "city": "…" }, "serviceRegions": [],
  "stats": { "jobsCompleted": 4, "ratingAverage": 4.8, "ratingCount": 5 }, "createdAt": "…" } }
```
`companyRegistrationNumber` and `registeredIn` appear only after an admin approved the company. `vatRegistered` is the public VAT badge. Email, phone, street address and documents are never exposed. `404` for inactive/deleted accounts.
- `GET /api/accounts/{id}/reviews` → `{ items: [{ id, rating, comment, createdAt, author: { id, name, avatarUrl } }], page, pageSize, total, summary: { ratingAverage, ratingCount } }`.

### `GET /api/account/revenue?role=payee|payer&startDate&endDate&paymentStatus=PAID|ALL`
Your earnings (`payee`, default) or spending. → `{ role, range, paymentStatusFilter, totals: { orderCount, grossAmount, commissionAmount, netAmount }, bySourceType: [...], deliveryEarnings?: { jobCount, totalAmount } }` (`deliveryEarnings` only for `payee`). Errands appear under `ERRAND`.

---

## 3. Verification: the checklist and the gate

### What each account needs (all admin-approved)

| | Basic tier: post a job, hire, start a chat as a customer | Provider tier: also needed to provide work |
|---|---|---|
| **Individual** | `IDENTITY_DOCUMENT` (one of passport, UK driving licence, immigration & residency document) | `RIGHT_TO_WORK`, `PUBLIC_LIABILITY_INSURANCE` (optional expiry date), `PAYOUT_ACCOUNT` |
| **Business** | `COMPANY_REGISTRATION` (UK company number + document; VAT number optional) | `PUBLIC_LIABILITY_INSURANCE` (optional expiry date), `PAYOUT_ACCOUNT` |

`PAYOUT_ACCOUNT` is completed through Stripe (section 9), not by uploading a document. Trade categories flagged `requiresVerification` (plumber, electrician…) additionally need a certificate for that category (below).

### Where the gate applies
Browsing and reading are **never** gated.

| Action | Needs |
|---|---|
| Post a job (`POST /api/errands`, NEED post), fund a job, start a chat as the customer, accept a price as the customer | basic |
| Accept a job, respond to a NEED post, post an OFFER, accept a price as the provider | basic + provider |

A blocked action returns:
```json
{ "error": "Verify your account to continue.", "code": "VERIFICATION_REQUIRED", "tier": "PROVIDER",
  "missing": [{ "key": "RIGHT_TO_WORK", "label": "Right to work", "status": "NOT_SUBMITTED", "tier": "PROVIDER", "action": null }] }
```
Redirect the user to the verification page. Existing accounts start with everything `NOT_SUBMITTED`.

### `GET /api/account/verification-requirements`
```json
{ "accountKind": "INDIVIDUAL",
  "items": [{
    "key": "IDENTITY_DOCUMENT", "label": "…", "tier": "BASIC", "required": true,
    "submitType": "IDENTITY_DOCUMENT", "action": null,
    "status": "REJECTED", "verificationId": "…", "documentType": "PASSPORT",
    "expiresAt": null, "rejectionReason": "Photo is blurry"
  }],
  "basic":    { "approved": 0, "total": 1, "percent": 0,  "complete": false },
  "provider": { "approved": 1, "total": 4, "percent": 25, "complete": false } }
```
`status`: `NOT_SUBMITTED`, `PENDING` (under review, still blocked), `APPROVED`, `REJECTED` (show `rejectionReason`, user resubmits only this item), `EXPIRED` (approved but past `expiresAt`). Use `basic.percent` for the dashboard loader of a new user and `provider.percent` once they want to provide work. `action` is set for items completed elsewhere (`"POST /api/account/payout-account"`).

### `POST /api/account/verifications`: submit or resubmit ONE item
```json
{ "type": "IDENTITY_DOCUMENT", "documentType": "PASSPORT",
  "documents": [{ "title": "Passport", "url": "https://…" }] }
```
```json
{ "type": "COMPANY_REGISTRATION", "companyRegistrationNumber": "12345678", "vatNumber": "GB123456789",
  "documents": [{ "title": "Certificate of Incorporation", "url": "https://…" }] }
```
```json
{ "type": "PUBLIC_LIABILITY_INSURANCE", "expiresAt": "2027-06-30", "documents": [{ "title": "Policy", "url": "https://…" }] }
```
`type`: `IDENTITY_DOCUMENT` (needs `documentType`: `PASSPORT`|`DRIVING_LICENCE`|`IMMIGRATION_RESIDENCY`), `RIGHT_TO_WORK`, `PUBLIC_LIABILITY_INSURANCE` (`expiresAt` optional, must be in the future, insurance only), `COMPANY_REGISTRATION` (company number required: 8 digits, or 2 letters + 6 digits; `vatNumber` optional, `GB` + 9 or 12 digits). `notes` optional.
→ `201 { verification, registeredIn? }` (`registeredIn`: England & Wales / Scotland / Northern Ireland, derived from the company number).
A pending item is corrected in place; a rejected or expired one opens a new review. Errors: `400` item not required for this account type · `409 This item is already approved.` · `409` company number already registered.

### Reading submissions
- `GET /api/verifications` → `{ verifications: [...] }` newest first. `GET /api/verifications/{id}` → `{ verification }` (yours, or an admin).
- A user is notified (`VERIFICATION_UPDATE`) whenever an item is approved or rejected.

### Job categories (trades)
- `GET /api/job-categories` *(public)* → `{ categories: [{ id, name, description, requiresVerification, isActive, … }] }`; `GET /api/job-categories/{id}`; `GET /api/job-categories/{id}/related` → `{ related: [...] }`.
- `POST /api/account/job-categories` `{ jobCategoryIds: [...], verificationDocuments: { "<categoryId>": [{ title, url }] } }`: select the categories you work in. Documents are required for every selected category with `requiresVerification` that isn't already approved/pending. → `{ profile, verifications: [{ category, jobCategoryId, status }] }`. Replaces your previous selection. `400` invalid ids / missing documents.
- `GET /api/account/job-categories` → `{ categories: [{ id, name, description, requiresVerification, isActive, verificationStatus: "NOT_REQUIRED"|"NOT_SUBMITTED"|"PENDING"|"APPROVED"|"REJECTED", isVerified, verificationId, rejectionReason }], verifications: [...] }`.
- A gated category blocks only that category: `403 { code: "CATEGORY_VERIFICATION_REQUIRED", categoryId }` when accepting a job, agreeing a price or posting an OFFER in it.

---

## 4. Posts and the feed (discovery)

A **NEED** post is a **job post**: "I need this done, for this price". Creating it also creates the job (errand) behind it, and the post carries a `job` summary (`id`, `status`, `budget`, `agreedPrice`, `runnerId`). Use that job id for status, funding, disputes and reviews (section 6). An **OFFER** post is an advert ("I provide this"); a job is created when a price is agreed in chat.

A provider can **agree straight up** to the posted price (`POST /api/posts/{id}/accept`) or **negotiate in chat** (`POST /api/conversations { postId }`, then propose a price). Either way the same job gets its `agreedPrice`, and the post closes.

- `POST /api/posts` `{ type: "NEED"|"OFFER", categoryId, title, description, tags?, location, budget?, photos?, deadline? }`.
  - **NEED** (basic tier): `budget` is **required** (> 0, the price you offer). → `201 { post, errand }` (the job is created with it).
  - **OFFER** (basic + provider tier): the category must be in your `jobCategoryIds`, and a gated category must be approved. → `201 { post }`.
  - `400` inactive category.
- `POST /api/posts/{id}/accept` (provider tier): agree to the posted price of a NEED post → `{ post, errand }` (`agreedPrice` = `budget`, job `ACCEPTED`, post `CLOSED`, ready to be funded). `409 PRICE_NEGOTIATION_REQUIRED` for an older post with no price (negotiate in chat). Same checks as `POST /api/errands/{id}/accept`.
- `GET /api/posts?mine=true&type&categoryId&authorId&status` (status defaults to OPEN unless `mine`) → `{ items: [Post], … }`.
- `GET /api/posts/{id}` → `{ post }`. `PATCH` (author) any of `{ title, description, tags, location, budget, status: "OPEN"|"CLOSED" }`: for a job post the changes (including `budget`) are applied to its job, and only while the job is still `OPEN` (`409` otherwise); `status: "CLOSED"` cancels an open job. `DELETE` (author) closes the post, and cancels the job if it is still `OPEN`; `409` if the job is in progress (use the job's status).
- `GET /api/posts/{id}/applicants` (author only) → `{ items: [chat summary + latestProposal + errand], … }`: everyone who started a chat on the post.

`Post` (list/detail): `{ id, type, authorId, categoryId, title, description, tags, location, status, createdAt, updatedAt, applicantCount, job: { id, status, budget, agreedPrice, runnerId } | null (NEED posts), category: { id, name }, author: { id, name, avatarUrl, accountKind, businessName, businessLocation } }`.

### `GET /api/feed`
- Default (personalised): mostly posts in your selected categories (~70%), then related (~25%), then others (~5%); `type=NEED|OFFER` optional. → `{ items (each with feedBucket: "selected"|"related"|"other"), composition, page, pageSize, mode: "PERSONALIZED", selectedCategories }`.
- `?categoryId=…` (category chip): `as=PROVIDER|SEEKER` optional (inferred). Provider sees NEED 70% / OFFER 25% / related 5%; seeker the reverse. → `{ items (feedBucket "primary"|"secondary"|"related"), composition, page, pageSize, mode: "CATEGORY", as, category }`.
Your own posts are never shown.

---

## 5. Chat and price agreement

Conversations have a fixed **customer** (pays) and **provider** (does the work). Phone numbers, emails and links in messages are replaced (`[phone hidden]`…), the original is kept for admins only, and a `warning` is returned so the app can tell the user to keep deals and payment on Anyrun.

- `POST /api/conversations` `{ postId }` or `{ accountId }` or `{ errandId }` (exactly one; `errandId` = a provider negotiating an OPEN job, provider tier), optional `message`. A chat on a NEED (job) post is linked to that post's job automatically, so you never need to send `errandId` for it → `201` (new) / `200` (existing) `{ conversation, created }`. Responding to a NEED post makes you the provider (**provider tier**); otherwise you are the customer (**basic tier**). `409` closed post.
- `GET /api/conversations` → `{ items: [conversation], … }` newest activity first.
- `GET /api/conversations/{id}` → `{ conversation, errand: { id, status, agreedPrice, budget, underDispute, escrowStatus } | null }` (the job being negotiated, or the one agreed in this chat).
- `conversation`: `{ id, myRole: "CUSTOMER"|"PROVIDER", otherParty: { id, name, avatarUrl, accountKind, businessName }, post: { id, title, type, status } | null, errandId (set for job negotiations), lastMessage, unreadCount, lastMessageAt, createdAt }`.

### Messages
- `GET /api/conversations/{id}/messages` → `{ items, hasMore }`, oldest first. Params: `limit` (≤100), `before=<messageId>` (older page), `since=<ISO>` (polling: everything created or changed since). Opening marks it read.
- `POST /api/conversations/{id}/messages` `{ body?, attachmentUrls? }` (body ≤4000, ≤10 URLs, one required) → `201 { message, warning }`.
- `message`: `{ id, conversationId, senderId, type: "TEXT"|"PRICE_PROPOSAL"|"SYSTEM", body, attachmentUrls, flagged, amount, proposalStatus, errandId, createdAt, updatedAt }`.

### Price proposals
- `POST /api/conversations/{id}/proposals` `{ amount (>0), note? }` → `201 { message, warning }`. Either side can propose; a new one cancels the pending one. `409` post closed / job already in progress. **New or unverified providers (account <7 days old or nothing approved) can only agree jobs up to £100** (`NEW_ACCOUNT_JOB_LIMIT`).
- `POST /api/conversations/{id}/proposals/{messageId}/accept` (the other side) → `201 { errand, message }`. For a chat on a job post (or any chat linked to a job) the agreed price is set as `agreedPrice` on **that same job** (status `ACCEPTED`), the post closes, and other providers who were negotiating are told it was taken. For an OFFER post or a profile chat, a new job is created with the agreed price. Provider tier if you are the provider, basic if you are the customer.
- `POST /api/conversations/{id}/proposals/{messageId}/decline` → `{ message }` (recipient declines → `DECLINED`; sender withdraws → `CANCELLED`).

---

## 6. Errands (jobs)

`ErrandRequest`: `{ id, customerId, runnerId, description, category, location, budget, agreedPrice, photos[], deadline, status, deliveredAt, sourcePostId, conversationId, createdAt, updatedAt }`.

- **Deprecated:** `POST /api/errands` `{ description, category (a job category *name*), location, budget, photos?, deadline? }` still works but now creates the job post and its job together → `201 { errand, post }`. Prefer `POST /api/posts` (type NEED). `budget` is required.
- `GET /api/errands?mine=true | assignedToMe=true | (browse OPEN, limited to your serviceRegions)&category&status` → `{ items, … }`.
- `GET /api/errands/{id}` → `{ errand, dispute: { id, status } | null, escrowStatus }` (dispute/escrow only shown to the two parties).
- `PATCH /api/errands/{id}` (customer, only while OPEN) partial of the create body. For a job that has a post, edit it through `PATCH /api/posts/{postId}` instead (`409` with `postId` otherwise). `DELETE /api/errands/{id}` (customer, only while OPEN) cancels the job and closes its post.
- `POST /api/errands/{id}/accept` (provider tier): **agree straight up** to the posted price. `agreedPrice` is set to the job's `budget`, status becomes `ACCEPTED`, and the customer can then fund it. → `{ errand }`. `409` not open / taken · `409 PRICE_NEGOTIATION_REQUIRED` (older job with no budget: negotiate in chat) · `400` own job · `403` gated category · `409` over the new-account limit (£100).
- **To negotiate instead:** `POST /api/conversations` `{ errandId }`, then propose a price (section 5). When the customer accepts a proposal, that price is set as `agreedPrice` on **the same errand** (no duplicate job).
- `POST /api/errands/{id}/status` `{ status: "IN_PROGRESS"|"DELIVERED"|"COMPLETED"|"CANCELLED" }` → `{ errand, escrow }`.

| From | To | Who |
|---|---|---|
| OPEN | CANCELLED | customer |
| ACCEPTED | IN_PROGRESS | provider (only once the job is funded) |
| ACCEPTED | CANCELLED | customer or provider |
| IN_PROGRESS | DELIVERED | provider |
| IN_PROGRESS | CANCELLED | provider (the customer must raise a dispute instead) |
| DELIVERED | COMPLETED | customer |

`escrow`: `"RELEASED"` (provider paid), `"REFUNDED"` (customer refunded), `"PENDING"` (Stripe was unavailable; it retries automatically, nothing to do), `null` (no money held). Status changes and payment are **frozen while a dispute is open** (`409`).
After `DELIVERED` the customer is reminded after 72 hours, and the job completes automatically after 7 days of silence.
- `POST /api/errands/{id}/fund`: see section 9.
- `POST /api/errands/{id}/dispute` `{ subject (3–150), description (10–4000), evidenceUrls? (≤10 URLs) }` (either party) → `201 { dispute }`. Pauses the job; the other party is notified. `409` already have an open dispute.
- `GET /api/errands/{id}/review` → `{ canReview, myReview, theirReview }` (their review is hidden until you have written yours). `POST` `{ rating 1–5, comment? }` → `201 { review }` once COMPLETED; one per person. The other party is notified.

---

## 7. Delivery jobs

Linked to **either** an errand you posted or a paid order. `DeliveryJob`: `{ id, errandRequestId, relatedOrderId, pickupAddress, dropoffAddress, deliveryFee, status, assigneeId, scheduledAt, … }`.

- `POST /api/delivery-jobs` `{ errandRequestId | relatedOrderId (exactly one), pickupAddress, dropoffAddress (Locations), deliveryFee, scheduledAt? }` → `201 { job }`. `403` not yours · `409` already exists / order not PAID.
- `GET /api/delivery-jobs` → jobs **you requested** `{ items, … }`; `?assignedToMe=true` → jobs assigned to you.
- `GET /api/delivery-jobs?available=true` (provider tier) → **open jobs you can claim**, newest first: `{ items: [{ id, status, deliveryFee, scheduledAt, createdAt, pickup: { state, city, postcodeArea }, dropoff: { state, city, postcodeArea } }], page, pageSize, total, available: true }`. Only areas are shown before claiming; the full addresses appear in `GET /api/delivery-jobs/{id}` once the job is yours. Limited to jobs whose pickup is in your service regions (if you have any); add `&allRegions=true` for every open job. Your own requests are never listed.
- `GET /api/delivery-jobs/{id}` → `{ job, payment }` (requester or assignee only).
- `POST /api/delivery-jobs/{id}/assign` (provider tier: identity/right to work, insurance and payout account all approved) → `{ job }`: claim a `REQUESTED` job. `400` your own job · `409` taken/unavailable · `403 VERIFICATION_REQUIRED`.
- `POST /api/delivery-jobs/{id}/status` `{ status: "PICKED_UP"|"IN_TRANSIT"|"DELIVERED"|"CANCELLED" }`: REQUESTED→CANCELLED (requester); ASSIGNED→PICKED_UP (assignee) / CANCELLED (requester); PICKED_UP→IN_TRANSIT; IN_TRANSIT→DELIVERED (assignee).
- `POST /api/delivery-jobs/{id}/pay` (requester) → `201 { checkoutUrl, sessionId }`: Stripe Checkout; the full fee goes to the assignee (no commission) once Stripe confirms. `409` no assignee / already paid / assignee has no payout account (`code: "PROVIDER_PAYOUT_ACCOUNT_REQUIRED"`).

---

## 8. Orders, disputes, notifications, content

- `GET /api/orders?role=payer|payee` → `{ items: [order], … }`; `GET /api/orders/{id}` → `{ order, payment }` (payer or payee). `order`: `{ id, sourceType, sourceErrandId, amount, commissionRate, commissionAmount, payerId, payeeId, paymentStatus, escrowStatus: "NONE"|"HELD"|"RELEASED"|"REFUNDED", refundedAmount, createdAt, … }`.
- `POST /api/disputes` `{ relatedType: "ERRAND"|"DELIVERY_JOB"|"OTHER", relatedId, subject (3–150), description (10–4000), evidenceUrls? (≤10 URLs), againstId? }` → `201 { dispute }`. **Either side of the job (the one who hired and the one who does the work) can report.** For `ERRAND` and `DELIVERY_JOB` the server checks you are a party (`403` otherwise) and works out the other party itself (`againstId` is ignored); `relatedId` is required. `409` if you already have an open dispute on it. `OTHER` needs no `relatedId`. Other values are not accepted. The other party is notified. `POST /api/errands/{id}/dispute` does the same for a job.
- `GET /api/disputes?status` (disputes you raised or that are against you) · `GET /api/disputes/{id}` (raiser, the other party, or an admin) → `{ dispute }`. Statuses: `OPEN`, `IN_REVIEW`, `RESOLVED`, `DISMISSED`. You are notified of each change.
- `GET /api/notifications?unreadOnly=true` → `{ items, page, pageSize, total, unreadCount }`. Types include `NEW_ERRAND_REQUEST, NEW_MESSAGE, ORDER_PAID, DELIVERY_UPDATE, VERIFICATION_UPDATE, DISPUTE_UPDATE, ACCOUNT_SUSPENDED, GENERAL`. `POST /api/notifications/{id}/read` → `{ notification }`. `POST /api/notifications/read-all` → `{ updatedCount }`.
- *(public)* `GET /api/blog` (published), `GET /api/blog/{id}`, `GET /api/blog/slug/{slug}` → `{ post }`; `GET /api/adverts` → `{ adverts }` (active and in their date window).
- `GET /api` and `GET /api/health` (database check, `503` when down).

---

## 9. Payments with Stripe

Money flow for a job:

1. **Agree a price** in chat → errand `ACCEPTED`.
2. **Customer pays:** `POST /api/errands/{id}/fund` (basic tier, customer only, job must be `ACCEPTED`, no open dispute) → `201 { checkoutUrl, sessionId }`. Redirect the browser to `checkoutUrl` (Stripe Checkout). Stripe returns the user to `{APP_URL}/jobs/{id}?payment=success` or `?payment=cancelled`.
   **Mobile apps:** send `{ "returnUrl": "https://…" }` in the body to be sent back to your own https universal/app link instead (`?payment=success|cancelled&errandId=…` is appended). It must match `ALLOWED_RETURN_URLS` on the server (`400` otherwise). Whatever the return link, the payment is confirmed by Stripe's webhook, so also poll `GET /api/errands/{id}` until `escrowStatus` is `HELD`. The same optional `returnUrl` works on `POST /api/delivery-jobs/{id}/pay` and `POST /api/account/payout-account` (which appends `stripe=return|refresh`).
3. **Funded:** Stripe's webhook records the payment and `escrowStatus` becomes `HELD`. The page should poll `GET /api/errands/{id}` until `escrowStatus` is `HELD`. The provider can only start work once it is.
   Errors: `409 The provider has not set up their payout account yet.` (`code: "PROVIDER_PAYOUT_ACCOUNT_REQUIRED"`) · `409` already paid.
4. **Completed** (customer confirms, or auto after 7 days): the provider is paid (price minus commission) straight to their bank through Stripe.
   **Cancelled:** the customer is refunded in full. **Disputed:** an admin decides release, refund or a split.

### Provider payout account
Providers receive money through a Stripe-hosted form (bank details and identity), not an Anyrun page.
- `POST /api/account/payout-account` → `{ url }`: redirect the browser. Stripe returns to `{APP_URL}/settings/payouts?stripe=return` (or `=refresh` if the link expired: call POST again).
- `GET /api/account/payout-account` → `{ status: "NOT_STARTED"|"INCOMPLETE"|"PENDING"|"ACTIVE", payoutsEnabled, detailsSubmitted, requirementsDue[] }`. Call it when the user returns. It also updates the `PAYOUT_ACCOUNT` checklist item.

### Testing
Use Stripe test keys. Test card `4242 4242 4242 4242` with any future expiry and CVC.

---

## Removed from the earlier version
RFQs, quotations, catalog, cleaning bookings, the wallet (balance, deposits, withdrawals, payout methods) and the `/api/auth/signup` route no longer exist. Earnings are paid directly to the provider's bank through Stripe.
