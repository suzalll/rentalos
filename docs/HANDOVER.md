# RentalOS handover
- Status: working demo on embedded Postgres (PGlite). 69 DB checks and a 24-step UI flow pass.
- Done: fleet, bookings with DB-enforced no double-booking, calendar, customers, pickup/return, ledger, deposits, late fees, receipts+PDF, inspections, expenses, documents, reports, notifications (10 templates), n8n workflow files, owner assistant (rules), public enquiry page (/enquire/<businessId>) and staff enquiries list.
- Pending configuration (inert, never faked): WhatsApp Cloud API, LLM assistant, Supabase project, hosting.
- Done: owner-only customer ID document upload and vehicle photo upload (private files). Not tested: Supabase mode, n8n import, WhatsApp send.
- Decisions needed from the owner: create free Supabase project; approve GitHub repo and hosting (nothing is published); supply WhatsApp credentials only if he chooses to pay.
- Demo logins are demo data only; change before real use.
