# Doctor Payouts API

Admins release a doctor's earnings for a month to **the bank account the doctor
saved themselves**. The request never carries an amount or an account. The server
works out both.

- **Amount:** the sum of `Payment.amount` (status `paid`) for the doctor's
  appointments in that month that are `completed` **and** `paymentStatus: paid`,
  minus platform commission.
- **Account:** `Doctor.bankDetails`, copied onto the payout as `bankSnapshot` at
  release. Later edits by the doctor don't change a payout that is already in flight.

Base path: `/api/payouts`. All routes need `Authorization: Bearer <token>`.

## Lifecycle

```
            release                    mark-paid (manual) / webhook (PayFast)
  (none) ───────────► processing ─────────────────────────────────────► paid
                          │
                          └── mark-failed / provider error ──► failed   (period can be released again)
```

There is one live payout (`processing` or `paid`) per doctor per period, enforced
by a unique index. An appointment is never counted in two live payouts.

## Config

| Env var | Default | Meaning |
|---|---|---|
| `PLATFORM_COMMISSION_RATE` | `0.10` | Commission taken from gross (0–1). Stored on each payout. |
| `PAYOUT_PROVIDER` | `manual` | `manual` today. `payfast` once implemented (see below). |

## Doctor endpoints

### `GET /api/doctor/me/bank` · `PUT /api/doctor/me/bank`
Read or save the logged-in doctor's payout account.

```json
PUT body
{ "bankName": "Meezan Bank", "accountTitle": "Ayesha Khan",
  "iban": "PK36 MEZN 0001 2345 6789 4521", "accountNumber": "", "branchCode": "0123" }
```
The IBAN must be a 24-character Pakistani IBAN with valid check digits (ISO 13616
mod-97). Spaces are allowed and stripped.

### `GET /api/payouts/me`
The doctor's own payouts, newest first. The IBAN is masked.
```json
{ "items": [ { "period": "2026-10", "netAmount": 4500, "status": "paid",
               "providerReference": "SCB-778812", "paidAt": "...",
               "bankSnapshot": { "bankName": "...", "iban": "PK36••••••••••••6702" } } ],
  "totals": { "paid": 4500, "processing": 0 } }
```

## Admin endpoints

### `GET /api/doctor/:id/bank`
The doctor's saved account (full IBAN), or `null`.

### `GET /api/payouts/preview?doctorId=&period=YYYY-MM`
What a release would pay, and whether it can happen. Read-only.
```json
{ "grossAmount": 5000, "commissionRate": 0.1, "commissionAmount": 500, "netAmount": 4500,
  "appointmentCount": 3,
  "breakdown": { "online": { "count": 2, "amount": 3000 }, "inclinic": { "count": 1, "amount": 2000 } },
  "skipped": { "alreadyPaidOut": 0, "missingPaymentRecord": 0 },
  "bankAccount": { "bankName": "...", "accountTitle": "...", "iban": "..." },
  "existingPayout": null, "provider": "manual",
  "canRelease": true, "blockers": [] }
```
`missingPaymentRecord` counts appointments that are marked paid but have no `paid`
Payment row. They are left out rather than guessed.

### `POST /api/payouts`
Release a payout.
```
Headers: Idempotency-Key: <uuid>      (optional; a retry with the same key returns the same payout)
Body:    { "doctorId": "...", "period": "2026-10", "notes": "optional" }
```
- `201`: payout created, `status: "processing"`.
- `400`: no bank details, no unpaid earnings, bad or future period.
- `409`: a live payout already exists for that doctor and period.
- `501`/`502`: provider not configured or provider error. The payout is saved as `failed`.

### `PATCH /api/payouts/:id/mark-paid`
Manual provider only. Records that the transfer was made.
```json
{ "reference": "SCB-778812", "paidAt": "2026-11-03T10:15:00Z" }
```
`reference` is required (min 3 chars). `paidAt` is optional and can't be in the future.

### `PATCH /api/payouts/:id/mark-failed`
```json
{ "reason": "Account closed" }
```
Only from `processing`. This frees the period and its appointments to be released again.

### `GET /api/payouts?doctorId=&status=&period=&page=&limit=`
Paginated list (max 100 per page) plus `totalsByStatus`.

### `GET /api/payouts/:id`
One payout with its appointments populated.

## Connecting PayFast later

All provider calls go through `utils/payoutProvider.js`.

1. Implement `payfast.release(payout)`. Send `payout.netAmount` to
   `payout.bankSnapshot` via PayFast's disbursement API and return
   `{ status: "processing", reference, raw }`.
2. Add `POST /api/payouts/webhooks/payfast`. Verify PayFast's signature, find the
   payout by `providerReference`, then set `paid` (with `paidAt`) or `failed`
   (with `failureReason`). **Reject unsigned or unverifiable callbacks.**
3. Set `PAYOUT_PROVIDER=payfast` plus the PayFast credentials.

`mark-paid` refuses non-manual payouts, so gateway payouts can only be settled by
the verified webhook.
