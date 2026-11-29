# Supabase setup (free tier) - NOT YET TESTED
Supabase mode has never been run against a real project. Do these steps in a test project first.
1. Create a free Supabase project (owner's account; no paid add-ons).
2. SQL editor: run supabase/migrations 0001..0005 in order. (The demo auth shim is not needed: Supabase provides auth.uid() and roles.)
3. Auth: create owner and staff users; insert matching rows in the business membership table with role OWNER / STAFF (see 0001_core.sql).
4. Storage: create a PRIVATE bucket for documents and photos. Never make it public.
5. Env (hosting provider, server-side only): DATABASE_MODE=supabase, DATABASE_URL, SESSION_SECRET, N8N_WEBHOOK_SECRET. No secrets in frontend code.
6. Verify: run the DB test queries manually, confirm tenant isolation with two businesses, confirm anon can only call public_rates and submit_enquiry.
Known gaps: GoTrue login path and Supabase storage path in lib/ are untested.
