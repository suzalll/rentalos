# RentalOS Stage 1: Inspection and Plan

## 1. What exists
- Workspace /downloads/rentalos was empty. No framework, no repo, no code to reuse, no conflicts with other projects.
- Tooling in sandbox: Node 22, npm/pnpm, git, psql client (no Postgres server), Python 3, pdf-lib, openai and anthropic SDKs.
- Credentials found: none given to this build. n8n Cloud trial (easier.app.n8n.cloud) and the Google Sheet belong to the separate Level 1 enquiry demo and are not touched.
- Not available to me: Supabase project (needs Suzal's account, free tier), WhatsApp Business API, OpenAI/other LLM key.

## 2. Reuse / create
- Reuse: nothing from the Level 1 demo code. Idea reuse only: n8n for notifications, same free-first rule.
- Create: everything. Next.js app, SQL migrations, seed, n8n workflow JSONs, docs.

## 3. Architecture (preferred stack kept, nothing changed)
- Frontend: Next.js (App Router) + TypeScript + Tailwind. Mobile-first. Server actions / route handlers do all writes and validation (zod).
- DB: PostgreSQL (Supabase free tier). Supabase Auth, private Storage buckets (inspection photos, ID docs, vehicle photos), RLS on every table.
- Dev/test without a Supabase account: migrations are plain SQL and are run against real Postgres (PGlite, WASM) in tests, including the overlap constraint. Same SQL later applied to Supabase.
- Data layer: all business logic as Postgres functions (book_vehicle, record_payment, extend_booking, complete_return...) so rules hold even if the frontend is bypassed.
- Automation: n8n workflows read from a small set of DB views via Supabase REST (service key kept in n8n credentials only), write to `notifications` with a unique dedupe key. Exported JSON stored in /n8n so they move off the trial.
- AI: provider interface (`LLMProvider`). Assistant uses a fixed whitelist of read-only tool functions (no free SQL). Works in "rules mode" (deterministic answers from the same functions) with no key; LLM mode activates when a key is set. Pending configuration, marked in UI.
- WhatsApp: `MessageProvider` interface, status PENDING_CONFIGURATION until Cloud API credentials exist. Fallback: in-app notification centre and a manual "copy / open wa.me link" send button (user-initiated, not automation).
- PDF: server-side receipts/invoices (pdf-lib) plus print CSS.
- Hosting recommendation: Vercel Hobby (free) + Supabase Free + n8n Cloud/self-hosted. See costs.

## 4. Database schema (summary, full SQL in Stage 2 /supabase/migrations)
Every business row has business_id. RLS: `business_id = current_business_id()` from `memberships(user_id, business_id, role)`.
- businesses, business_settings (name, address, currency, tax config optional, late-fee rule, grace minutes, hour/day rounding, policies, invoice prefix)
- memberships (OWNER, STAFF), profiles
- vehicles (category CAR/BIKE/SCOOTER/COMMERCIAL, reg no unique per business, rate_hour/day/week, deposit, status AVAILABLE/BOOKED/RENTED/MAINTENANCE/INACTIVE, odometer), vehicle_photos, vehicle_documents (type, number, expiry), maintenance_reminders
- customers (phone unique per business, id_verified, licence_verified, restricted + reason, notes), customer_documents (private storage path, owner-only), customer_feedback
- bookings (ref unique, status, start_at, expected_return_at, actual_return_at, period tstzrange, rates snapshot, base_amount, deposit_amount, additional charges via ledger) with EXCLUDE USING gist (vehicle_id WITH =, period WITH &&) WHERE status IN (CONFIRMED, ACTIVE, OVERDUE); booking_status_history; extension_requests
- ledger_entries (append-only: type RENTAL_PAYMENT, ADVANCE, DEPOSIT_IN, DEPOSIT_REFUND, ADDITIONAL_CHARGE, LATE_FEE, EXPENSE, ADJUSTMENT; amount, method CASH/UPI/CARD, status, created_by, reverses_id). UPDATE/DELETE blocked by trigger. Corrections = adjustment rows. Booking balance = view over ledger.
- expenses (linked to ledger, optional vehicle_id)
- inspections (PICKUP/RETURN, odometer, fuel, checklist jsonb, damage notes, staff, ack), inspection_photos
- notifications (channel, template, dedupe_key unique, status PENDING/SENT/FAILED/PENDING_CONFIG, attempts, error), customer_enquiries
- audit_logs (append-only; trigger-written on sensitive tables)
Money kept as integer paise/rupees-minor to avoid float errors. Deposits tracked as liability: deposit held = DEPOSIT_IN minus DEPOSIT_REFUND (minus deposit deducted via explicit adjustment), never in revenue views.

## 5. Screens
Overview, Vehicles (list, detail: history, docs, revenue/P&L), Bookings (list, calendar day/week/month, new, detail: payments, inspections, extend, cancel), Customers (list, detail, restrict), Payments (ledger, receipts), Inspections, Expenses, Documents (expiry board), AI Assistant, Settings (business, rates policy, roles, integrations status). Login page.

## 6. Workflows (n8n, each independently testable: trigger, fetch, generate, send, status, failure, retry, dedupe)
booking confirmation, pickup reminder, return reminder, overdue alert, pending payment reminder, document expiry, maintenance reminder, receipt delivery, daily owner report, weekly report. All write to notifications; sending step is PENDING_CONFIG until WhatsApp creds exist; owner sees them in-app.

## 7. Costs (verify current pricing before any spend; none will be activated)
- Now: Rs 0. Supabase free (500MB DB, 1GB storage; projects pause after inactivity), Vercel Hobby free (non-commercial terms, note), n8n Cloud trial ends ~Dec 1.
- Later for a real client: n8n (self-host free on a small VPS, or Cloud ~$20/mo), Supabase Pro ~$25/mo if no pausing wanted, WhatsApp Cloud API per-conversation Meta charges + provider, LLM API pay-per-use (small for this volume). Vercel Pro ~$20/mo only if commercial terms require. Exact figures to be rechecked at that time.

## 8. Risks
1. Free Supabase pauses idle projects, poor for a live client. 2. n8n trial ends ~Dec 1: workflows exported and kept portable. 3. WhatsApp needs Meta business verification and templates: cannot be tested now. 4. No LLM key: AI tested only in rules mode. 5. Timezone/DST-free but late-fee rounding rules are business decisions: configurable with documented defaults. 6. ID document privacy: private bucket, owner-only RLS, signed URLs. 7. Supabase account is Suzal's: creating it and applying migrations needs him or his login. 8. Scope: 2-3 weeks of work; staged delivery.

## 9. Milestones
M1 schema + RLS + tests on real Postgres. M2 app shell, auth, settings, fleet, customers, calendar, booking + overlap tests. M3 ledger, receipts/invoices, expenses, reports. M4 inspections + status transitions. M5 notification table + n8n workflows + provider stubs. M6 AI assistant/summary/enquiry bot. M7 full test pass, seed demo, docs, demo script. Nothing is pushed or deployed without approval.

## 10. Defaults chosen (documented, changeable in Settings)
Currency INR; late fee = hourly rate x hours late after 60 min grace (configurable); pricing = best combination of weeks/days/hours covering the duration; tax off by default; booking statuses fixed set; staff cannot restrict customers, refund deposits, adjust ledger or see ID docs.
