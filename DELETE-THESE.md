# Delete from your project (replaced by Stripe)

app/api/wallet/**                         (deposits, withdrawals, transactions, balance)
app/api/account/payout-methods/**
app/api/admin/deposits/**
app/api/admin/withdrawals/**
app/api/webhooks/paystack/**
app/api/webhooks/flutterwave/**
app/api/account/provider-verification/**  (old VAT + insurance flow)
app/api/account/business-details/**       (old business verification)
app/api/account/business-verification/**
lib/payments/paystack.ts  lib/payments/flutterwave.ts  lib/payments/types.ts  lib/payments/index.ts
lib/depositService.ts  lib/withdrawalService.ts  lib/wallet.ts  lib/paymentProvider.ts
lib/validation/wallet.ts  lib/validation/payoutMethod.ts

Keep the NEW lib/payments/stripe.ts from this folder.
Also remove DATABASE credentials from any committed .env.example and rotate them.
