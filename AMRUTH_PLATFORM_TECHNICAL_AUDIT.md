# Amruth Dairy Platform — CEO Technical Audit

**Prepared for:** Ekodrix Developers leadership  
**Audit date:** 18 October 2026 (IST)  
**Audit method:** Static review of the repository, application code, database schema dump, migrations, project configuration, and local validation commands.  
**Not included:** Direct inspection of the live Supabase project, Razorpay dashboard, deployment environment, DNS, access logs, backups, or production data.

> **Important:** Findings marked as database/security risks are confirmed in the repository's schema and code. The live Supabase project must be compared with this repository immediately. If the live project matches it, the risks are production risks.

---

## 1. Executive summary

Amruth Dairy is a substantial dairy-subscription and delivery-operations platform, not merely a marketing website. It manages customer registration, subscriptions, trials, daily capacity, delivery sheets, skips, extra milk, quantity changes, bills, carry-forward credits, Razorpay payments, products, customer service, and a broad admin dashboard.

The product coverage is good. The project is not yet operated with the safety controls expected of professional production software handling money and customer data.

### Overall assessment

| Area | Current assessment | Meaning |
|---|---|---|
| Product scope | Strong | The platform already covers many important dairy workflows. |
| User experience | Broad | Customer and admin journeys are both implemented. |
| Business-rule intent | Good | Important rules such as 9 PM IST cutoff and carry-forward credits are explicitly stated. |
| Security architecture | Critical remediation needed | Database permissions and public RPC grants can bypass the app's normal controls. |
| Payment correctness | Critical remediation needed | Payment/order/bill binding is not sufficiently strict. |
| Database lifecycle | Weak | The schema and migration history are not a single reliable source of truth. |
| Testing and release discipline | Weak | Lint fails, no CI workflow is tracked, and no proper test command is configured. |
| Documentation | Weak | README is the default Next.js template; login documentation describes an obsolete auth flow. |

### CEO decision

1. **Do not add new product features until P0 security and payment controls are verified and repaired.**
2. Treat the live Supabase configuration as an urgent security review item.
3. Establish a professional delivery process before allowing further AI-assisted changes into production.
4. Keep the product vision; stabilize the foundation first.

---

## 2. Plain-English system explanation

Think of the system as six connected parts:

1. **Public website** — brings customers in, explains the brand, allows subscriptions, shop orders, farm visits, and newsletter signup.
2. **Customer portal** — lets a subscriber manage milk, bills, skips, extra milk, account details, and delivery history.
3. **Admin control room** — lets the dairy team manage customers, deliveries, capacity, billing, products, waitlist, reports, leads, and content.
4. **Business engine** — calculates prices, credits, capacity, bills, delivery quantities, and subscription state.
5. **Database and authentication** — Supabase stores the operational data and user sessions.
6. **External services** — Razorpay processes payments; SMTP email sends OTPs and notifications.

In technical language: this is a **Next.js 16 / React 19 application**, backed by **Supabase Auth + PostgreSQL**, with **Razorpay**, **Nodemailer**, Tailwind, and a mixture of database functions, triggers, row-level-security policies, and API route handlers.

---

## 3. Current codebase inventory

| Item | Count / status |
|---|---:|
| Source files under `src/` | 182 |
| Source lines under `src/` | 36,902 |
| API route files | 60 |
| Admin API route files | 27 |
| Database tables in baseline schema | 24 |
| Tracked Supabase migrations | 6 |
| Root-level JavaScript helper/debug scripts | 31 |
| Large UI files | Several exceed 1,000 lines |
| TypeScript validation | `npx tsc --noEmit` passed |
| ESLint validation | Failed: 305 errors and 195 warnings |
| CI workflow tracked in repository | None found |
| Application test script in `package.json` | None found |

### Main technology choices

| Concern | Current technology |
|---|---|
| Web app | Next.js 16.2.9 / React 19.2.4 |
| Database, sessions, storage | Supabase |
| Payments | Razorpay |
| Email | Nodemailer / SMTP |
| UI | Tailwind CSS, Radix UI, Framer Motion |
| Forms and validation dependencies | React Hook Form, Zod |
| Reports and export | Recharts, XLSX |
| Timezone utilities | date-fns-tz |

---

## 4. Functional module map

### 4.1 Public and marketing module

**Pages:** home, subscribe, checkout, delivery information, shop, privacy, refund, terms, our story.

**Functions:**

- Brand and product presentation.
- Hero banners controlled from the admin panel.
- Farm-visit request form.
- Newsletter signup.
- Referral-code validation.
- Video/reel display.
- Delivery-area lookup.

**Important note:** Public lead forms have no visible anti-spam/rate-limiting protection. Add CAPTCHA or bot controls, server rate limits, and alerting before a campaign sends substantial traffic.

### 4.2 Authentication and access module

**Relevant areas:** `src/app/api/auth/*`, `src/utils/supabase/*`, `src/proxy.ts`, `src/lib/auth-utils.ts`.

**Current actual flow:**

1. Customer registers with email, username, password, and emailed OTP.
2. The application stores the pending OTP and password temporarily in server memory.
3. On OTP verification, it creates/updates a Supabase Auth user and `profiles` row.
4. Customer signs in with username/email and password.
5. The system routes admin users to `/admin`; customers go to onboarding or dashboard depending on subscription state.

**Documentation mismatch:** `LOGINGUIDE.MD` describes phone-number + SMS OTP login, but the code uses email/username + password plus emailed OTP. This must be corrected before onboarding staff or customers.

### 4.3 Subscription and onboarding module

**Relevant areas:** `src/app/onboarding`, `src/app/api/subscription/*`, `src/lib/billing.ts`.

**Functions:**

- New standard subscription or trial.
- Quantity selection: 0.5 L, 1 L, 1.5 L, or 2 L.
- Start-date selection and excluded dates.
- Capacity reservation.
- Waitlist entry when capacity is full.
- Pro-rata billing for a partial month.
- Referral recording and rewards.
- Renewal and trial-to-standard transition.

### 4.4 Customer dashboard module

**Pages:** dashboard home, account, bills, history, products, renew, skip, extra milk.

**Functions:**

- View subscription status and delivery data.
- View past and current bills.
- Request or cancel skips.
- Order extra milk.
- Request next-month quantity changes.
- Purchase products.
- View billing adjustments and refunds.

### 4.5 Delivery and capacity module

**Relevant areas:** `daily_capacity`, `daily_delivery_sheet`, admin deliveries routes, capacity routes.

**Functions:**

- Reserve daily litres for subscriptions and extras.
- Generate daily customer/quantity delivery rows.
- Account for skips, vacation, extras, trials, and paid subscriptions.
- Show the delivery driver/operations team the litre total and customer address information.
- Mark individual or batch deliveries as delivered.

### 4.6 Billing, credits, and payment module

**Relevant areas:** `src/lib/billing.ts`, `billing_months`, `billing_adjustments`, `payments`, payment/webhook routes.

**Functions:**

- Calculate daily and monthly milk price.
- Calculate pro-rata start-month charges.
- Apply credits from skips, vacation, and referrals.
- Add extra-milk charges.
- Generate bills and track paid/pending status.
- Create Razorpay payment orders.
- Process manual/cash payments from admin.
- Receive Razorpay webhooks.

### 4.7 Commerce and inventory module

**Relevant areas:** products, product orders, product order items, shop pages, order APIs.

**Functions:**

- Manage non-subscription dairy products.
- Maintain product price, images, categories, stock, and status.
- Create Razorpay orders for products.
- Record orders and reduce stock.
- Send order notification emails.

### 4.8 Admin operations module

**Admin areas:** dashboard, customers, subscriptions, billing, deliveries, capacity, delivery areas, products, orders, waitlist, reports, settings, hero banners, farm visits, leads.

**Functions:**

- Operational dashboard and alerts.
- Customer history and customer actions.
- Delivery-sheet operation and status updates.
- Capacity and delivery-area administration.
- Billing/payment management.
- Product and order management.
- Reporting and export.
- Waitlist notifications.
- Marketing content and lead management.

---

## 5. Key business rules already present

These rules are important and should be preserved while the software is improved.

1. **Skip deadline:** skip/cancel operations use a server-side database function for the 9 PM IST rule.
2. **Carry-forward credits:** skipped milk is represented in `billing_adjustments`, rather than rewriting a paid bill.
3. **Quantity changes:** intended to apply only to the next renewal month.
4. **Capacity allocation:** capacity functions use row locking to reduce booking races.
5. **Subscription states:** billing logic has a central resolver for trial, active, unpaid, paused, cancelled, and renewal-eligible states.
6. **Payment webhook:** Razorpay webhook signatures are checked before webhook business logic runs.
7. **Price calculation:** billing logic is mostly centralized in `src/lib/billing.ts`.

---

## 6. P0 findings: address before feature work

### P0-1 — Customers may be able to bypass the application through direct Supabase access

**Evidence:** In `amruth_diary_schema.sql`, policies such as `customer_own_profile`, `customer_own_subscription`, `customer_own_billing`, `customer_own_extra`, `customer_own_skips`, and others are declared without a `FOR SELECT` restriction. PostgreSQL interprets this as all applicable operations. The schema also grants `ALL` on many tables to `authenticated` users.

**Why this matters:** A customer who understands Supabase's REST API may be able to use their own session token to attempt direct changes to their profile, subscription, bill, skip records, or extra orders instead of using the protected Next.js routes. The highest concern is profile role manipulation, which could lead to admin access if live policies match this dump.

**Required action:**

1. Inspect actual live policies and grants immediately.
2. Make customer policies operation-specific; most sensitive tables should allow customers to **select only** their own rows.
3. Use server-side command routes or narrowly-scoped RPC functions for writes.
4. Add a regression test that proves a customer cannot update role, payment status, subscription status, quantity, bill amount, credits, or capacity directly.

### P0-2 — `system_settings` appears publicly writable

**Evidence:** The schema contains:

```sql
CREATE POLICY "admin_manage_settings" ON "public"."system_settings"
TO "authenticated", "anon", "service_role"
USING (true) WITH CHECK (true);
```

It also grants `ALL` on this table to `anon` and `authenticated`.

**Why this matters:** Anyone using the public Supabase key may be able to mutate system settings, including settings used by subscription/renewal logic.

**Required action:** Revoke anonymous/authenticated writes, create an admin-only policy, and record all setting changes in an audit trail.

### P0-3 — Anonymous callers can execute privileged capacity and stock functions

**Evidence:** The schema marks capacity and stock functions as `SECURITY DEFINER`, grants execution to `anon`, and has functions such as:

- `book_capacity_single_day(date, litres)`
- `book_recurring_capacity(start_date, litres)`
- `check_capacity(date, litres)`
- `decrement_stock(product_id, quantity)`

The capacity booking functions accept a quantity without an enforced positive lower bound.

**Why this matters:** An unauthenticated technical attacker may be able to alter capacity or stock through Supabase RPC calls. Negative litres could distort capacity values.

**Required action:** Revoke `EXECUTE` from `anon` and ordinary authenticated users; only allow a secure server-side role. Validate input inside each function and use a private schema for privileged functions where possible.

### P0-4 — Product orders can be marked paid without payment

**Evidence:** `src/app/api/products/order/route.ts` accepts optional Razorpay payment fields. If they are omitted, it still creates an order with `payment_status: 'paid'`, decrements stock, and records a successful payment when a customer ID is available.

The same code uses the first existing profile as a guest fallback to satisfy a foreign key.

**Why this matters:** A caller can potentially create unpaid orders that look paid, reduce inventory, and associate a guest purchase with an unrelated real customer.

**Required action:**

- Require a verified payment before setting `paid`.
- Support a distinct `pending_payment` or `cash_on_delivery` status if needed.
- Create a proper guest-order identity model, or require account login.
- Never use another customer's profile as a guest fallback.
- Reserve/decrement stock atomically only after valid order confirmation.

### P0-5 — Payment settlement is not tightly bound to the payment intent

**Evidence:** `src/app/api/payments/verify/route.ts` checks the Razorpay HMAC signature, but does not first persistently bind the Razorpay order ID, expected amount, customer, billing month, and credit adjustments in a payment-intent record. It also trusts caller-supplied `adjustment_ids` for an administrative update.

**Why this matters:** A valid Razorpay payment pair from an unrelated transaction could potentially be presented against another bill. Credit adjustments may be marked used incorrectly.

**Required action:**

1. Create a server-side `payment_intents` record before opening Razorpay.
2. Store expected amount, customer, bill, order ID, purpose, and expiry.
3. On return/webhook, verify the payment against that exact intent and Razorpay order metadata.
4. Apply only adjustments that belong to the customer and the exact target bill.
5. Make payment processing idempotent on Razorpay payment ID, not only order ID.

---

## 7. High-priority engineering findings

### H1 — OTP and registration state are in memory

`src/lib/otp-store.ts` and authentication routes keep OTP data, rate limits, and a pending plaintext password in a process-memory `Map`.

**Impact:** This may fail on server restart, autoscaling, serverless multi-instance deployment, or redeploy. It has weak auditability and exposes a temporary plaintext password to process memory.

**Fix:** Store hashed OTP challenges with expiry, attempts, and rate-limit metadata in persistent storage. Do not retain plaintext passwords after receiving them; use the authentication provider's supported flows where possible.

### H2 — Future milk prices can be applied early

`resolveTieredMilkPrices` accepts an effective date but currently ignores it and selects `next_prices` whenever it exists.

**Impact:** A future price can affect present-day subscriptions, bills, or extras.

**Fix:** Create a date-effective price model, apply price based on the billing/delivery date, and snapshot the applied price on every invoice/payment intent.

### H3 — Delivery generation is operationally fragile

The current admin delivery GET route can generate missing daily delivery-sheet records as an on-demand side effect. Archived SQL discusses cron jobs, but no active scheduler/deployment configuration is versioned in the repository.

**Impact:** Daily operations can depend on someone opening the page. GET endpoints should not secretly be critical write jobs.

**Fix:** Use a documented scheduled task with job logs, alerting, retries, manual replay, and idempotency. Keep on-demand recovery as a separate protected command.

### H4 — Migration history and type definitions are inconsistent

- The baseline schema is a large root-level dump.
- Only six later migrations are tracked in `supabase/migrations`.
- Archived SQL files contain overlapping older setup/migration ideas.
- `supabase/seed.sql` references tables not present in the current baseline schema.
- `src/types/database.ts` references old entities such as `milk_capacity` and `subscription_plans`.

**Impact:** Rebuilding a clean environment or safely changing production is unreliable.

**Fix:** Establish one chronological migration chain; generate TypeScript database types from the actual database; verify clean bootstrap in CI.

### H5 — Quantity-change field mismatch

The schema uses `subscriptions.next_month_quantity`, but `src/app/api/quantity/change-request/route.ts` writes `next_month_quantity_litres`.

**Impact:** The route may return success while the subscription field does not update. Future application of changes can fail.

**Fix:** Confirm the live column, correct the code/migration, handle the update error, and add a test covering request → renewal → applied subscription quantity.

### H6 — Multi-step flows have partial-failure risk

Subscription, payment, extra-milk, delivery, and stock flows use multiple individual database writes. Not all steps share a database transaction.

**Impact:** A partial failure can leave capacity booked without a valid order, a bill without a payment log, or delivery/billing data out of sync.

**Fix:** Put each business command behind an atomic transaction/RPC where possible; use an outbox/event log for external calls such as email.

### H7 — Quality gate does not pass

`npm run lint` currently reports 305 errors and 195 warnings. There is no tracked CI workflow and no test script in `package.json`.

**Impact:** The team cannot confidently prevent regressions before production deployment.

**Fix:** Add CI that requires lint, typecheck, unit tests, integration tests, migration bootstrap, and production build. Do not waive it for payment, access, or database changes.

---

## 8. Data model in business language

| Database entity | Business purpose |
|---|---|
| `profiles` | Customer/admin identity, address, role, email, referral information. |
| `subscriptions` | Ongoing milk quantity, start/end date, status, price, plan type. |
| `billing_months` | One monthly statement per customer/subscription period. |
| `billing_adjustments` | Credits and charges carried into billing, including skip/vacation/referral items. |
| `payments` | Payment record for subscription, extra milk, product, manual and Razorpay payment events. |
| `daily_capacity` | Total, booked, and available litres per date. |
| `daily_delivery_sheet` | The daily operational list of every customer delivery. |
| `skip_requests` | Customer skip and credit data. |
| `vacation_pauses` | Customer vacation/pause range and credit data. |
| `extra_milk_orders` | Extra litres for a particular delivery date and associated charge. |
| `quantity_changes` | Requested future quantity change. |
| `waitlist` | Customers awaiting capacity. |
| `delivery_areas` | Serviceable geographic areas. |
| `products` | One-time shop inventory and pricing. |
| `product_orders` / `product_order_items` | Shop transactions and order lines. |
| `farm_visits` | Marketing/lead requests to visit the farm. |
| `newsletter_subscribers` | Marketing phone subscriptions. |
| `hero_banners` | Public site banner content. |
| `referrals` | Referrer/referee reward lifecycle. |
| `app_settings` / `system_settings` | Application configuration; currently two overlapping settings concepts. |

---

## 9. New developer onboarding guide

### First-day reading order

1. `AGENTS.md` — mandatory business and code rules.
2. `WORKFLOWOVERVIEW.MD` — business flow overview.
3. This audit document.
4. `src/lib/billing.ts` — pricing, credits, subscription state.
5. `src/app/api/payments/*` and `src/app/api/webhooks/razorpay/route.ts`.
6. `src/app/api/subscription/*`, skip, extra-milk, and quantity-change APIs.
7. `amruth_diary_schema.sql` plus tracked migrations.
8. Live Supabase policies, grants, functions, extensions, cron jobs, storage, and secrets — read-only audit first.

### Non-negotiable development rules

1. Never make a schema change without a reviewed SQL migration and a rollback plan.
2. Never trust a browser-supplied amount, user ID, role, price, subscription ID, or payment status.
3. All customer money calculations belong in `src/lib/billing.ts` or a reviewed database transaction/RPC.
4. Every protected API route follows: **authentication → role/ownership check → input validation → business logic → audit/event logging**.
5. Do not edit paid bills. Represent corrections through append-only adjustments/credit notes.
6. Enforce the 9 PM IST rule server-side and test it around timezone boundaries.
7. Quantity changes apply at next renewal, never to active current-month service.
8. Never use the service-role key in browser code. Never return it in API responses or logs.
9. No direct browser write access to financially or operationally sensitive tables.
10. No deploy without passing CI and human review for sensitive changes.

### Required pull-request checklist

- What customer/admin problem does this change solve?
- Which tables, APIs, roles, payment states, and business rules does it affect?
- Is there a migration? Is it reversible?
- Does the change alter money, price, capacity, credits, stock, or paid records?
- Does the change alter authorization or RLS?
- What unit/integration tests prove success and failure paths?
- What happens if the request is repeated, payment webhook is duplicated, or the process crashes halfway?
- What is the monitoring signal and rollback plan?

---

## 10. Safe use of AI / “vibe coding” policy

AI is useful for research, scaffolding, refactoring proposals, test drafts, UI iteration, documentation, and code review assistance. It must not be treated as the final decision-maker for production changes.

### Allowed use

- Generate a draft implementation plan.
- Explain an unfamiliar module.
- Propose tests and edge cases.
- Refactor non-sensitive UI after review.
- Produce migration drafts for human review.
- Search the codebase for dependencies and impact.

### Human approval required

- Any database migration or RLS/grant/function change.
- Any payment, billing, refund, credit, price, or stock change.
- Any authentication, session, role, or admin-access change.
- Any production deployment, secret, environment, or domain change.
- Any feature touching customer personal data.

### Company rule

> AI may draft. A named engineer must own, review, test, approve, and monitor the production change.

---

## 11. Stabilization roadmap

### Phase 0 — Within 48 hours: contain risk

1. Compare live Supabase RLS policies, table grants, function grants, and function definitions to this repository.
2. Revoke public/anonymous execution of sensitive `SECURITY DEFINER` functions.
3. Remove public/customer direct writes to profiles, subscriptions, billing, payments, capacity, stock, and settings.
4. Protect or temporarily disable product checkout until payment/guest-order handling is correct.
5. Verify Razorpay webhook configuration and review recent payment/order records for anomalies.
6. Review Supabase logs and rotate high-impact credentials if unauthorized direct database access cannot be ruled out.
7. Take a verified database backup before changes.

### Phase 1 — Weeks 1–3: make business operations correct

1. Introduce payment intents and strict Razorpay reconciliation.
2. Make OTP/challenge and rate-limit handling durable and auditable.
3. Reconcile subscriptions, monthly bills, payments, adjustments, capacity, deliveries, product stock, and orders.
4. Correct schema/code drift and rebuild the migration history.
5. Make pricing versioned and effective-date-aware.
6. Replace delivery GET side effects with a monitored scheduled job.
7. Fix quantity-change persistence and add regression tests.

### Phase 2 — Weeks 4–12: operate like a software company

1. Add CI and deployment checks.
2. Add automated tests for all P0/P1 business flows.
3. Add error tracking, operational monitoring, audit logs, backup verification, and alerts.
4. Break oversized screens into domain modules.
5. Create architecture, operations, incident-response, deployment, and support runbooks.
6. Define roles: product owner, technical owner, release approver, database owner, and support/operations owner.

---

## 12. Future scope after stabilization

Do not build these until Phase 0 and Phase 1 are complete.

| Opportunity | Business value | Foundation required first |
|---|---|---|
| Driver mobile app | Routes, proof of delivery, offline collection, exception handling. | Trusted delivery ledger and scheduler. |
| GST invoicing and reconciliation | Better finance operations and compliance. | Immutable ledger and payment-intent model. |
| WhatsApp/SMS automation | Renewal reminders, delivery alerts, win-back campaigns. | Consent records, event log, background jobs. |
| Demand forecasting | Better milk production and capacity planning. | Clean delivery, skip, extra, and production data. |
| Inventory and procurement | Manage milk, ghee, paneer, packaging and supplier stock. | Hardened stock model and atomic inventory events. |
| Multi-route/driver operations | Scale beyond one delivery operation. | Route, driver, branch, and role model. |
| Franchise or multi-branch model | New revenue channel and geographical scale. | Tenant isolation and granular authorization. |
| Customer support CRM | Track calls, complaints, delivery exceptions and retention. | Audit history, staff roles, communication events. |

---

## 13. Evidence reviewed

- `AGENTS.md`
- `WORKFLOWOVERVIEW.MD`
- `LOGINGUIDE.MD`
- `package.json`
- `src/` application, components, contexts, libraries, APIs, and Supabase utilities
- `amruth_diary_schema.sql`
- `supabase/migrations/`
- `supabase/archive/`
- `supabase/seed.sql`
- Local `npx tsc --noEmit` validation
- Local `npm run lint` validation

---

## 14. Final conclusion

Ekodrix has a valuable dairy platform with real operational depth. The right next move is not a visual rewrite or more features. The right next move is to secure access, make money movement correct, reconcile data, establish one database history, automate quality checks, and document ownership.

Once that foundation is in place, this can become a strong and scalable dairy-operations product rather than a fragile application that only works while the original builders remember every hidden detail.
