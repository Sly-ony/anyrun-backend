# Anyrun changes: verification tiers + Stripe

## Order of work
1. `npm install stripe`
2. Apply `prisma-schema-patch.prisma`, then `npx prisma migrate dev` and `npx prisma generate`
3. Copy every file in this folder over your project (same paths; prisma/schema.prisma replaces yours), then delete what is in DELETE-THESE.md (commands are in setup-commands.txt)
4. Run `migrate-roles.sql` once
5. Fill in `.env` using `.env.example` (Stripe TEST keys first)
6. In Stripe: enable Connect (Express), add the webhook (events in app/api/webhooks/stripe/route.ts)

## Verification (admin-approved)
- Individual BASIC: identity document. PROVIDER: right to work, public liability insurance (optional expiry), payout account.
- Business BASIC: company registration number + document. PROVIDER: public liability insurance, payout account. VAT optional (badge).
- Gate: `requireVerified(auth, "BASIC" | "PROVIDER")` returns 403 `{ code: "VERIFICATION_REQUIRED", tier, missing[] }`.
- Dashboard data: GET /api/auth/me -> onboarding.verification, or GET /api/account/verification-requirements.
- Submit one item: POST /api/account/verifications.

## Payments (Stripe Connect, separate charges and transfers)
- Customer: POST /api/errands/{id}/fund -> { checkoutUrl }. Redirect. Webhook marks the job HELD.
- Provider payout setup: POST /api/account/payout-account -> { url } (Stripe-hosted form); GET same path = status.
- Completed -> transfer (price minus commission) to the provider's Stripe account -> their bank.
  Cancelled -> full refund. Failures retry daily in /api/cron/stale-jobs; status response shows escrow "PENDING".
- Delivery: POST /api/delivery-jobs/{id}/pay -> { checkoutUrl }; paid in full to the assignee on webhook.
- Stripe's fee comes out of the platform commission (nothing extra to configure).

## Test mode
Card 4242 4242 4242 4242 (any future date/CVC). Local webhooks: `stripe listen --forward-to localhost:3000/api/webhooks/stripe`.
Connect Express test onboarding accepts Stripe's test identity/bank values.

## Not built yet
- (done) Admin dispute resolution: POST /api/admin/errands/{id}/resolve-dispute
- (done) Insurance-expiry reminder, 14 days before, in the daily cron
- (done) docs/USER_API.md and docs/ADMIN_API.md rewritten

## Email
Password reset emails go through Resend (lib/email.ts). Add RESEND_API_KEY and EMAIL_FROM, and verify your sending domain in Resend.
The old NODE_ENV-based dev token is replaced by an explicit DEV_RETURN_RESET_TOKEN flag that never works in production.

## One job post (post + job merged)
- POST /api/posts type NEED (budget required) creates the post AND its job together; the response is { post, errand }.
- Browse/chat/accept on the post: POST /api/posts/{id}/accept (agree at the posted price) or start a chat on the post and propose a price.
- Lifecycle (status, fund, dispute, review) stays on /api/errands/{errandId}/..., and posts list a `job` summary with that id.
- POST /api/errands still works but is deprecated (it creates the post + job too).
- Closing/cancelling one closes the other while the job is OPEN. Older NEED posts that have no job keep the old behaviour (a job is created when a price is agreed in chat).
- Migration: npx prisma migrate dev --name merge_post_and_job  (adds a foreign key from ErrandRequest.sourcePostId to Post.id and Conversation.errandId)
