# Stripe Subscription & Payment API (Node.js + Express + MongoDB)

A production-shaped Stripe billing backend built with **Node.js**, **Express 5**,
**Mongoose**, and the official **Stripe SDK**.

It covers the full subscription lifecycle — checkout, activation, renewal,
cancellation and payment failure — driven entirely by verified Stripe webhooks,
plus a **fake payment detection engine** that scores every payment before any
paid feature is unlocked.

Pinned Stripe API version: **`2025-06-30.basil`**.

---

## 🚀 Features

**Payments**

* Stripe Checkout — subscription mode and one-time payment mode
* Stripe PaymentIntent API for custom payment UIs
* Server-side price catalog — the client can never set an amount
* Stripe customer reuse, so billing history and saved cards persist
* Duplicate-subscription guard (409 instead of a second charge)

**Subscription lifecycle**

* User records created in MongoDB on first checkout
* Subscription state written back to the user document by webhooks
* Renewals, plan changes, scheduled cancellation, and hard cancellation
* Failed-payment tracking with a consecutive-failure counter
* Access revocation on dispute and on full refund

**Webhooks**

* Signature verification against the raw request body
* Idempotent, atomic event de-duplication
* Failed events stay unprocessed so Stripe's retry actually re-runs them
* Per-event attempt count and last error, with a 30-day TTL

**Security**

* JWT authentication, with a development-only header fallback
* `requirePremium` gate reading entitlement from our own database
* Fake payment detection (see below)
* Card-fingerprint tracking across accounts

**Developer experience**

* Bundled browser test console at `/`
* Development-only inspection endpoints (auto-disabled in production)
* Centralised error handling and 404 responses

---

## 📂 Project Structure

```
backend/
│
├── config/
│   ├── catalog.js            # Server-side price catalog + premium price allowlist
│   ├── database.js           # Mongoose connection
│   └── stripe.js             # Stripe client, pinned API version, key validation
│
├── controllers/
│   ├── payment.controller.js # Checkout, status, cancel/resume, premium content
│   └── webhook.controller.js # Signature verification, retry semantics
│
├── middleware/
│   ├── auth.middleware.js    # requireUser, optionalUser, requirePremium, signToken
│   └── error.middleware.js   # 404 + terminal error handler
│
├── models/
│   ├── manchey.js            # User + embedded subscription schema
│   ├── WebhookEvent.js       # Event de-duplication ledger
│   ├── FraudFlag.js          # Fraud verdict audit trail
│   └── CardFingerprint.js    # Card-to-account mapping
│
├── public/
│   └── index.html            # Browser test console
│
├── routes/
│   ├── routes.collect.js     # Router aggregator
│   ├── payment.routes.js     # /api/payment/*
│   ├── webhook.routes.js     # /api/payment/webhook
│   └── dev.routes.js         # /api/dev/*  (development only)
│
├── services/
│   ├── stripe.service.js     # Customer + subscription helpers
│   ├── webhook.service.js    # Event dispatch and all lifecycle handlers
│   └── fraud.service.js      # Fake payment detection engine
│
├── ss/                       # Screenshots
├── .env
├── package.json
└── server.js
```

---

## 🛠️ Installation

```bash
git clone <repository-url>
cd backend
npm install
```

---

## 🔐 Environment Setup

Create a `.env` file in the project root:

```env
PORT=5000
NODE_ENV=development

MONGODB_URI=mongodb://localhost:27017/stripe-backend

STRIPE_SECRET_KEY=sk_test_xxxxxxxx
STRIPE_WEBHOOK_SECRET=whsec_xxxxxxxx
STRIPE_PREMIUM_PRICE_ID=price_xxxxxxxx

JWT_SECRET=a_long_random_string
JWT_EXPIRES_IN=7d

CLIENT_URL=http://localhost:5000
```

| Variable | Required | Notes |
| --- | --- | --- |
| `MONGODB_URI` | ✅ | Server exits if the connection fails |
| `STRIPE_SECRET_KEY` | ✅ | Throws at startup if missing |
| `STRIPE_WEBHOOK_SECRET` | ✅ | Webhook route returns 500 without it |
| `STRIPE_PREMIUM_PRICE_ID` | ✅ | Also the premium price allowlist — the price check is skipped with a warning if unset |
| `JWT_SECRET` | ⚠️ | Without it, auth falls back to the `x-user-email` header. That fallback is **hard-disabled** when `NODE_ENV=production`, so premium routes reject everyone until it is set. |
| `CLIENT_URL` | — | Checkout return URL. Defaults to `http://localhost:$PORT` so the bundled console receives the redirect. |

![Environment setup](./ss/s4.png)

Get your test keys from **Stripe Dashboard → Developers → API Keys → Test Mode**.

---

## ▶️ Running

```bash
npm run dev     # nodemon
npm start       # node
```

```
✅ MongoDB Connected
backend running on port 5000
http://localhost:5000
```

Webhooks require the Stripe CLI forwarding to your local server:

```bash
stripe listen --forward-to localhost:5000/api/payment/webhook
```

Copy the `whsec_…` it prints into `STRIPE_WEBHOOK_SECRET`.

---

## 🧭 Test Console

Open **http://localhost:5000** for a zero-build browser console covering every
route: identity, live subscription status, checkout, cancel/resume, premium
access checks, an amount-tampering test, a live webhook delivery table, and
fraud verdicts.

Served from the backend itself, so it is same-origin and Stripe can redirect
straight back into it.

---

## 💳 API Endpoints

### Subscriptions

#### `POST /api/payment/create-subscription`

Creates the user if new, reuses the Stripe customer, and returns a hosted
checkout URL. Returns **409** if the account already has a live subscription.

```json
{ "userEmail": "customer@example.com" }
```

```json
{
  "success": true,
  "url": "https://checkout.stripe.com/...",
  "token": "<JWT, when JWT_SECRET is configured>"
}
```

#### `GET /api/payment/subscription/status` 🔒

Entitlement read from MongoDB — the source of truth the webhooks maintain.

```json
{
  "success": true,
  "hasPremium": true,
  "subscription": {
    "plan": "premium",
    "status": "active",
    "currentPeriodEnd": "2026-09-02T09:45:30.000Z",
    "cancelAtPeriodEnd": false
  }
}
```

#### `POST /api/payment/subscription/cancel` 🔒

Schedules cancellation at period end. Access continues until
`currentPeriodEnd`.

#### `POST /api/payment/subscription/resume` 🔒

Clears a scheduled cancellation.

---

### Premium content

#### `GET /api/payment/premium` 🔒 💎

| Condition | Response |
| --- | --- |
| No credentials | `401 Authentication required` |
| Valid user, no subscription | `403 Premium subscription required` |
| Active or trialing subscription | `200` + content |

---

### One-time payments

#### `POST /api/payment/create-session`

Hosted checkout for a catalog product.

```json
{ "productKey": "tshirt" }
```

#### `POST /api/payment/create`

PaymentIntent for a custom Stripe Elements UI.

```json
{ "productKey": "tshirt" }
```

```json
{
  "success": true,
  "clientSecret": "pi_xxx_secret_xxx",
  "amount": 40000,
  "currency": "inr"
}
```

> **Breaking change.** These endpoints previously accepted `amount` from the
> request body, which let any client set its own price. They now accept a
> **`productKey`** and resolve the money server-side from
> [`config/catalog.js`](./config/catalog.js). An unknown key returns **400**
> with the list of valid keys; a forged `amount` in the body is ignored.

---

### Webhook

#### `POST /api/payment/webhook`

Mounted with `express.raw()` **before** the JSON body parser — signature
verification hashes the exact bytes Stripe sent, so a parsed body always fails.

| Response | Meaning |
| --- | --- |
| `400` | Signature verification failed — payload is not from Stripe |
| `500` | Handler threw; the event stays unprocessed so Stripe retries |
| `200` | Processed, or a duplicate that was safely skipped |

---

### Development-only endpoints

The entire `/api/dev` router returns **404** when `NODE_ENV=production`.

| Endpoint | Returns |
| --- | --- |
| `GET /api/dev/webhook-events` | Last 25 deliveries with retry state and errors |
| `GET /api/dev/fraud-flags` | Fraud verdicts and the rules that fired |
| `GET /api/dev/cards` | Card fingerprints and account counts |
| `GET /api/dev/user?email=` | Full user document |

`GET /api/health` — liveness check.

🔒 = authentication required · 💎 = active subscription required

---

## 🔁 Webhook Events Handled

| Event | Effect |
| --- | --- |
| `checkout.session.completed` | Activates premium (subscription) or verifies the payment (one-time) |
| `customer.subscription.created` | Links the subscription and stores the billing period |
| `customer.subscription.updated` | Renewals, plan changes, pauses, scheduled cancellation |
| `customer.subscription.deleted` | Drops to free, marks canceled |
| `invoice.paid` / `invoice.payment_succeeded` | Extends the access window, resets the failure counter |
| `invoice.payment_failed` | Marks `past_due`, increments the failure counter |
| `charge.dispute.created` | Revokes access, blacklists the card, blocks the account |
| `charge.refunded` | Revokes access on a full refund; partial refunds retain it |

Unrecognised events are logged and marked processed so Stripe stops retrying.

### Idempotency

Every event is claimed atomically via an upsert on `eventId` before it runs, so
two concurrent deliveries cannot both proceed. The event is marked `processed`
**only after the handler succeeds** — a failure leaves it unprocessed, so
Stripe's retry is allowed through the duplicate check rather than being
silently swallowed.

---

## 🛡️ Fake Payment Detection

Signature verification proves an event came from Stripe. It does **not** prove
the payment was legitimate. [`services/fraud.service.js`](./services/fraud.service.js)
covers what an attacker can still do while talking to a genuine Stripe.

Each rule contributes a weight; the sum produces a verdict.

| Rule | Weight | Catches |
| --- | --- | --- |
| `PRICE_NOT_IN_CATALOG` | 100 | Checkout against a self-created cheap price |
| `AMOUNT_MISMATCH` | 100 | Paid less than the catalog price |
| `CURRENCY_MISMATCH` | 100 | Paid in a cheaper currency |
| `LIVEMODE_MISMATCH` | 100 | Test-mode event on a production deployment |
| `PAYMENT_NOT_COMPLETED` | 100 | Session completed but never captured |
| `SESSION_EXPIRED` | 100 | Checkout session expired |
| `UNKNOWN_PRODUCT` | 100 | Session has no resolvable catalog product |
| `NO_SUBSCRIPTION_ITEMS` | 100 | Subscription carries no line items |
| `EVENT_TOO_OLD` | 100 | Replayed event beyond Stripe's retry window |
| `RADAR_BLOCKED` | 100 | Stripe Radar blocked the charge |
| `CHARGE_REFUNDED` / `CHARGE_DISPUTED` | 100 | Already reversed |
| `CARD_PREVIOUSLY_DISPUTED` | 100 | Card with a prior chargeback |
| `USER_BLOCKED` / `UNKNOWN_USER` | 100 | Blocked account, or unmatchable payment |
| `RADAR_RISK_HIGHEST` | 60 | Radar's highest risk band |
| `CARD_SHARED_ACROSS_ACCOUNTS` | 60 | One card farming more than 3 accounts |
| `CVC_CHECK_FAILED` | 40 | CVC verification failed |
| `RADAR_RISK_ELEVATED` | 30 | Elevated risk band |
| `POSTAL_CHECK_FAILED` | 25 | Postal code verification failed |
| `PREPAID_CARD` | 15 | Prepaid card (weak signal, below threshold alone) |

| Score | Verdict | Outcome |
| --- | --- | --- |
| ≥ 100 | `reject` | Premium withheld; the subscription link is still recorded for traceability |
| ≥ 40 | `review` | Access granted, `FraudFlag` filed for a human |
| < 40 | `pass` | Access granted, nothing stored |

Passing verdicts are not persisted, so an empty flag list means everything
cleared.

---

## 🗄️ Data Models

**`Manchey`** (user) — name, email, `stripeCustomerId`, `paymentBlocked`, and an
embedded subscription subdocument: plan, status, Stripe ids, billing period,
`cancelAtPeriodEnd`, `canceledAt`, `failedPaymentCount`, last invoice/payment
status. Indexed on `subscription.stripeSubscriptionId` and
`subscription.stripeCustomerId` — renewal and cancellation events carry no
userId of ours, so these indexes are what make those handlers possible.

`user.hasPremiumAccess()` returns true only for an `active`/`trialing` premium
plan whose `currentPeriodEnd` has not passed.

**`WebhookEvent`** — de-duplication ledger: `eventId` (unique), `processed`,
`attempts`, `lastError`, `processedAt`. 30-day TTL.

**`FraudFlag`** — verdict, score, the rules that fired, whether access was
withheld, and the Stripe ids for tracing.

**`CardFingerprint`** — card fingerprint → accounts it has been used on, plus a
`disputed` blacklist flag.

---

## 📦 Dependencies

```json
{
  "express": "API server (v5)",
  "stripe": "Stripe SDK",
  "mongoose": "MongoDB ODM",
  "jsonwebtoken": "Authentication",
  "dotenv": "Environment variables",
  "cors": "Cross-origin requests"
}
```

---

## 🔒 Security Notes

* `STRIPE_SECRET_KEY` and `JWT_SECRET` are backend-only — never ship them to a client.
* **Amounts and prices are resolved server-side.** Never trust a client-supplied amount.
* Webhook signature verification requires the **raw** body; keep the webhook route mounted before `express.json()`.
* Entitlement is read from your database, never from a client claim or a checkout redirect. The `/success` redirect is not proof of payment — the webhook is.
* Set `NODE_ENV=production` on any live deployment. It disables the `x-user-email` auth fallback and the `/api/dev` routes, and enables the live-mode event check.
* Keep `STRIPE_PREMIUM_PRICE_ID` set, or the price allowlist check is skipped.

---

## 🧪 Testing

Any future expiry, any CVC.

| Card | Result |
| --- | --- |
| `4242 4242 4242 4242` | Succeeds |
| `4000 0000 0000 0002` | Declined |
| `4000 0000 0000 9995` | Insufficient funds |
| `4100 0000 0000 0019` | Radar blocks → `RADAR_BLOCKED` |
| `4000 0000 0000 0101` | CVC fails → `CVC_CHECK_FAILED` |
| `4000 0000 0000 0036` | Postal fails → `POSTAL_CHECK_FAILED` |
| `4000 0000 0000 0259` | Disputed as fraudulent → card blacklisted |

Trigger events directly with the Stripe CLI:

```bash
stripe trigger checkout.session.completed
stripe trigger invoice.payment_failed
stripe trigger customer.subscription.deleted
stripe events resend <event_id>
```

---

## Payment Flows

### Subscription

```
Client
  │  userEmail
  ↓
POST /api/payment/create-subscription
  │  find-or-create user + Stripe customer
  ↓
Stripe Checkout  ──────────────►  customer pays
  │                                     │
  │  redirect to CLIENT_URL/success     │  webhook
  ↓                                     ↓
Test console                    checkout.session.completed
(shows "pending")                       │
                                        ↓
                                 fraud.service verify
                                        │
                                   pass  │  reject
                                        ↓
                              user.subscription.plan = premium
                                        │
                                        ↓
                              GET /premium → 200
```

![Stripe Checkout Session](./ss/s1.png)

### PaymentIntent

```
Frontend
   │  productKey
   ↓
POST /api/payment/create
   │  amount resolved from config/catalog.js
   ↓
Stripe API
   │  clientSecret
   ↓
Stripe Elements → confirmation
```

![Stripe Payment Intent](./ss/s2.png)

---

## 🗺️ Future Improvements

* Stripe Customer Portal for self-service billing management
* Proration handling for mid-cycle plan upgrades and downgrades
* Dunning emails on `invoice.payment_failed`
* Admin UI for reviewing `FraudFlag` records
* Rate limiting on checkout creation endpoints
* Automated test suite
* React frontend with Stripe Elements replacing the bundled console

---

## Author

Built with Node.js · Express 5 · MongoDB (Mongoose) · Stripe API · ES Modules
