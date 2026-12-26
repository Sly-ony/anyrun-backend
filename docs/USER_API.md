# Anyrun User Guide (API)

For the developer building the website and app.

## The basics

- Anyone can register as an **individual** or a **business**. Every account can hire and provide work.
- Send `Authorization: Bearer <token>` (or use the session cookie). Calls marked *public* need neither.
- **Errors** look like `{ "error": "message" }`, sometimes with a `code`.
- **Lists** accept `?page=&pageSize=` (max 100) and return `{ items, page, pageSize, total }`.
- **Money** is in pounds. UK only.
- **Location:** `{ state, city, area?, postalCode? }`. **Address:** `{ addressLine1, addressLine2?, city, state, postalCode }`.

## 1. Account and sign-in

| Task | Call |
|---|---|
| Register (*public*) | `POST /api/auth/register/individual` or `/business` `{ email, password, name, intent: "PROVIDE_SERVICE" or "NEED_SERVICE", address, phone?, serviceRegions? }` |
| Log in (*public*) / out | `POST /api/auth/login` `{ email, password }` / `POST /api/auth/logout` |
| Who am I | `GET /api/auth/me` (includes `account.seesCleaningWork` and what is left to verify) |
| Forgot password (*public*) | `POST /api/auth/password-reset/request` `{ email }`, then `/confirm` `{ token, newPassword }` |
| Change password | `POST /api/account/change-password` `{ currentPassword, newPassword }` |
| Edit profile | `PATCH /api/account` `{ name, avatarUrl, phone, bio, address, serviceRegions, businessName, businessAddress }` (any) |
| Delete account | `POST /api/account/delete` `{ password, confirm: "DELETE" }` (finish jobs, payments and disputes first) |
| Upload a file | `POST /api/uploads` (form field `file`, max 15 MB). Add `kind=document` for private documents |
| Public profiles (*public*) | `GET /api/accounts`, `GET /api/accounts/{id}`, `GET /api/accounts/{id}/reviews` |

## 2. Verification

Browsing is free. Acting needs approved documents.

| Account | To hire | Also needed to work |
|---|---|---|
| Individual | Identity document | Right to work, insurance, payout account |
| Business | Company registration | Insurance, payout account |

- `GET /api/account/verification-requirements`: the checklist and progress.
- `POST /api/account/verifications`: submit one item `{ type, documents: [{ title, url }] }`. Identity also needs `documentType` (`PASSPORT`, `DRIVING_LICENCE`, `IMMIGRATION_RESIDENCY`). Company registration also needs `companyRegistrationNumber` (`vatNumber` optional). Insurance may have `expiresAt`.
- `GET /api/verifications`, `GET /api/verifications/{id}`
- A blocked action returns `403` with `code: "VERIFICATION_REQUIRED"` and a `missing` list.

**Categories:** `GET /api/job-categories` (*public*). Choose yours with `POST /api/account/job-categories` `{ jobCategoryIds, verificationDocuments? }`; `GET` shows their status. Some trades need a certificate.

## 3. Posting and finding work

- A **NEED** post is a job with a price. An **OFFER** post advertises your service.
- `POST /api/posts` `{ type, categoryId, title, description, location, budget (NEED), tags?, photos?, deadline? }`
- `GET /api/posts?mine=&type=&categoryId=&status=`, `GET /api/posts/{id}`
- `PATCH` / `DELETE /api/posts/{id}` (your own, before the job is taken)
- `GET /api/posts/{id}/applicants` (your own)
- `POST /api/posts/{id}/accept`: take a job at its posted price
- `GET /api/feed?type=` or `?categoryId=&as=PROVIDER|SEEKER`

## 4. Chat and prices

| Task | Call |
|---|---|
| Start a chat | `POST /api/conversations` `{ postId }`, `{ accountId }` or `{ errandId }`, plus optional `message` |
| My chats | `GET /api/conversations`, `GET /api/conversations/{id}` |
| Read / send | `GET /api/conversations/{id}/messages?since=&before=` / `POST` `{ body?, attachmentUrls? }` |
| Propose a price | `POST /api/conversations/{id}/proposals` `{ amount, note? }` |
| Answer it | `POST .../proposals/{messageId}/accept` or `/decline` |

Contact details and links are hidden automatically. New or unverified providers can only agree jobs up to £100.

## 5. Jobs

Statuses: `OPEN`, `ACCEPTED`, `IN_PROGRESS`, `DELIVERED`, `COMPLETED` (or `CANCELLED`).

- `GET /api/errands?mine=true` or `?assignedToMe=true` (no filter: open jobs near you)
- `GET /api/errands/{id}`; `PATCH` / `DELETE` while open (jobs with a post are edited through the post)
- `POST /api/errands/{id}/accept`
- `POST /api/errands/{id}/status` `{ status }`: the provider starts and delivers, the customer completes. Work cannot start until paid. A customer cannot cancel once work has started.
- `POST /api/errands/{id}/dispute` `{ subject, description, evidenceUrls? }` pauses the job and money.
- `GET` / `POST /api/errands/{id}/review` `{ rating: 1-5, comment? }`

## 6. Cleaning

Cleaning requests are private. Other users never see them, and cleaning posts never appear in feeds or public post lists.

### If you want cleaning

1. `POST /api/posts` with type `NEED`, a cleaning `categoryId`, `budget`, `location`, `serviceAddress` and `cleaningType` (`DOMESTIC`, `COMMERCIAL`, `OTHER`). Returns `{ post: null, errand }`.
2. Our team agrees your price. See it in `GET /api/conversations`; you can accept or propose prices (section 4).
3. Pay: `POST /api/errands/{id}/fund`.
4. When it is delivered, confirm: `POST /api/errands/{id}/status` `{ "status": "COMPLETED" }`.

Your own requests are listed in `GET /api/errands?mine=true`.

### If you do cleaning work

Select a cleaning category in your job categories. In the app, call this "cleaning work".

- **Feed:** `GET /api/feed` returns a `cleaningJobs` list (page 1). Show it alongside `items`.
- **Dashboard:** `GET /api/cleaning/jobs` returns open work and work given to you.
- **Apply:** `POST /api/cleaning/jobs/{id}/interest` (needs full verification and a payout account).

You see only the area until you are chosen, then the address. You are paid when the customer confirms.

## 7. Payments

1. `POST /api/errands/{id}/fund` returns `{ checkoutUrl }`. Send the customer there.
2. Poll `GET /api/errands/{id}` until `escrowStatus` is `HELD`.
3. On completion the worker is paid; on cancellation the customer is refunded.

- **Get paid:** `POST /api/account/payout-account` returns a Stripe link; `GET` shows the status.
- Mobile apps may send `{ returnUrl }` (must be an allowed https link).
- `GET /api/orders?role=payer|payee`, `GET /api/orders/{id}`, `GET /api/account/revenue?role=` (includes `cleaningEarnings` for cleaning work)

## 8. Delivery

- `POST /api/delivery-jobs` `{ errandRequestId or relatedOrderId, pickupAddress, dropoffAddress, deliveryFee, scheduledAt? }`
- `GET /api/delivery-jobs?available=true|assignedToMe=true`, `GET /api/delivery-jobs/{id}`
- `POST /api/delivery-jobs/{id}/assign`, `/pay`, `/status` `{ status: "PICKED_UP" | "IN_TRANSIT" | "DELIVERED" | "CANCELLED" }`

## 9. Everything else

- **Disputes:** `POST /api/disputes` `{ relatedType: "ERRAND" | "DELIVERY_JOB" | "OTHER", relatedId?, subject, description }`, `GET /api/disputes`, `GET /api/disputes/{id}`
- **Notifications:** `GET /api/notifications?unreadOnly=true`, `POST /api/notifications/{id}/read`, `POST /api/notifications/read-all`
- **Help assistant** (*public*): `POST /api/assistant` `{ messages: [{ role, content }] }` returns `{ reply, articles }`. It matches keywords against our help articles; no outside service is used.
- **Content** (*public*): `GET /api/blog`, `GET /api/blog/{id}`, `GET /api/blog/slug/{slug}`, `GET /api/adverts`
- **Health** (*public*): `GET /api`, `GET /api/health`
