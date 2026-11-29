# RentalOS

Vehicle rental management: fleet, bookings (no double-booking, enforced in Postgres), customers, payments ledger, deposits, inspections, expenses, documents, reports, notifications, rules-based assistant.

## Run locally (free, no accounts)
    npm install
    cp .env.example .env.local        # set SESSION_SECRET
    DATABASE_MODE=demo npx tsx scripts/seed.ts
    npm run build && npm start
Login: owner@demo.rentalos / Demo@2026 (full access), staff@demo.rentalos / Demo@2026 (no finance edits, no deletes). Demo data only.

## Tests
    npm run test:db          # 69 checks on real Postgres (PGlite)
    node tests/e2e-flow.mjs  # 19-step UI flow (fresh seed, no stale servers)

## Automation (n8n)
`node scripts/gen-n8n.mjs` writes 10 workflows to `n8n/`. Import each, edit the Config node (app URL + secret). The app route `POST /api/automation/run` needs header `x-automation-secret` = env `N8N_WEBHOOK_SECRET`. Messages are deduped; WhatsApp stays PENDING_CONFIG until Cloud API credentials are set (never marked sent otherwise).

## Not configured / untested (honest status)
- Supabase mode (`DATABASE_MODE=supabase`, `DATABASE_URL`): code present, UNTESTED, needs a Supabase project (free tier).
- WhatsApp Cloud API and LLM assistant: interfaces only, pending configuration.
- Receipt tax is informational, not in the balance.
- Nothing is deployed or pushed to GitHub.

## Demo script (5-7 min)
Login as owner > Overview > Vehicles > New booking (see price) > try overlapping dates (rejected) > record advance + deposit > pickup > return with late fee > settle, refund deposit > receipt PDF > Payments reports (deposits not revenue) > login as staff (limits) > Assistant questions.

## Performance note
Vercel functions run in Singapore (sin1), next to the Supabase database, so each page does not cross an ocean per query.
File uploads use a private Supabase Storage bucket (rentalos-private), accessed only server-side.
