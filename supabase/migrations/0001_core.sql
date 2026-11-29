-- RentalOS core schema. Money is stored in minor units (paise) as bigint.
create extension if not exists btree_gist;
create extension if not exists pgcrypto;

create type vehicle_category as enum ('CAR','BIKE','SCOOTER','COMMERCIAL');
create type vehicle_status as enum ('AVAILABLE','BOOKED','RENTED','MAINTENANCE','INACTIVE');
create type booking_status as enum ('DRAFT','CONFIRMED','CANCELLED','ACTIVE','COMPLETED','OVERDUE');
create type member_role as enum ('OWNER','STAFF');
create type ledger_type as enum ('RENTAL_PAYMENT','ADVANCE','DEPOSIT_IN','DEPOSIT_REFUND','ADDITIONAL_CHARGE','LATE_FEE','EXPENSE','ADJUSTMENT');
create type pay_method as enum ('CASH','UPI','CARD');
create type inspection_type as enum ('PICKUP','RETURN');

-- tenants -------------------------------------------------------------
create table businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);
create table business_settings (
  business_id uuid primary key references businesses on delete cascade,
  display_name text not null,
  address text, phone text, email text,
  currency text not null default 'INR',
  timezone text not null default 'Asia/Kolkata',
  tax_enabled boolean not null default false,
  tax_label text, tax_rate_bps int not null default 0 check (tax_rate_bps between 0 and 10000),
  tax_number text,
  late_grace_minutes int not null default 60 check (late_grace_minutes >= 0),
  late_fee_multiplier_bps int not null default 10000 check (late_fee_multiplier_bps >= 0),
  invoice_prefix text not null default 'INV',
  booking_prefix text not null default 'BK',
  terms text,
  demo_mode boolean not null default false
);
create table memberships (
  user_id uuid not null,
  business_id uuid not null references businesses on delete cascade,
  role member_role not null default 'STAFF',
  full_name text,
  created_at timestamptz not null default now(),
  primary key (user_id, business_id)
);

-- helpers (Supabase: auth.uid() reads the JWT) -------------------------
create or replace function current_business_id() returns uuid language sql stable security definer set search_path=public as $$
  select business_id from memberships where user_id = auth.uid() limit 1 $$;
create or replace function current_role_name() returns member_role language sql stable security definer set search_path=public as $$
  select role from memberships where user_id = auth.uid() limit 1 $$;
create or replace function is_owner() returns boolean language sql stable security definer set search_path=public as $$
  select coalesce((select role = 'OWNER' from memberships where user_id = auth.uid() limit 1), false) $$;

-- fleet ----------------------------------------------------------------
create table vehicles (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  name text not null, model text, brand text,
  category vehicle_category not null,
  registration_no text not null,
  description text,
  rate_hour bigint not null default 0 check (rate_hour >= 0),
  rate_day bigint not null default 0 check (rate_day >= 0),
  rate_week bigint not null default 0 check (rate_week >= 0),
  deposit bigint not null default 0 check (deposit >= 0),
  status vehicle_status not null default 'AVAILABLE',
  odometer_km int not null default 0 check (odometer_km >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, registration_no),
  unique (id, business_id)
);
create table vehicle_photos (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  vehicle_id uuid not null references vehicles on delete cascade,
  storage_path text not null, created_at timestamptz not null default now()
);
create table vehicle_documents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  vehicle_id uuid not null references vehicles on delete cascade,
  doc_type text not null, doc_number text, expires_on date,
  storage_path text, notes text, created_at timestamptz not null default now()
);
create table maintenance_reminders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  vehicle_id uuid not null references vehicles on delete cascade,
  title text not null, due_on date, due_odometer_km int, done_at timestamptz,
  created_at timestamptz not null default now()
);

-- customers -------------------------------------------------------------
create table customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  full_name text not null,
  phone text not null, email text, address text,
  id_verified boolean not null default false,
  licence_verified boolean not null default false,
  restricted boolean not null default false,
  restricted_reason text,
  notes text, preferences text, birthday date,
  created_at timestamptz not null default now(),
  unique (business_id, phone),
  unique (id, business_id)
);
-- identity document images: owner-only table, private storage path
create table customer_documents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  customer_id uuid not null references customers on delete cascade,
  doc_type text not null, storage_path text not null,
  created_at timestamptz not null default now()
);
create table customer_feedback (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  customer_id uuid not null references customers on delete cascade,
  booking_id uuid, rating int check (rating between 1 and 5), comment text,
  created_at timestamptz not null default now()
);

-- bookings ---------------------------------------------------------------
create sequence booking_ref_seq;
create table bookings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  reference text not null,
  customer_id uuid not null,
  vehicle_id uuid not null,
  status booking_status not null default 'DRAFT',
  start_at timestamptz not null,
  expected_return_at timestamptz not null,
  actual_return_at timestamptz,
  rate_hour bigint not null, rate_day bigint not null, rate_week bigint not null,
  base_amount bigint not null check (base_amount >= 0),
  deposit_amount bigint not null default 0 check (deposit_amount >= 0),
  notes text,
  cancelled_at timestamptz, cancel_reason text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  period tstzrange generated always as (tstzrange(start_at, expected_return_at, '[)')) stored,
  check (expected_return_at > start_at),
  unique (business_id, reference),
  foreign key (customer_id, business_id) references customers (id, business_id),
  foreign key (vehicle_id, business_id) references vehicles (id, business_id),
  -- DB-level double-booking prevention (the core rule)
  constraint no_overlapping_bookings exclude using gist (vehicle_id with =, period with &&)
    where (status in ('CONFIRMED','ACTIVE','OVERDUE'))
);
create index on bookings (business_id, status, start_at);
create index on bookings (vehicle_id);
create index on bookings (customer_id);
create table booking_status_history (
  id bigserial primary key,
  business_id uuid not null, booking_id uuid not null references bookings on delete cascade,
  from_status booking_status, to_status booking_status not null,
  changed_by uuid, reason text, changed_at timestamptz not null default now()
);
create table extension_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  booking_id uuid not null references bookings on delete cascade,
  requested_return_at timestamptz not null,
  status text not null default 'PENDING' check (status in ('PENDING','APPROVED','REJECTED')),
  extra_amount bigint, decided_by uuid, decided_at timestamptz, note text,
  created_at timestamptz not null default now()
);

-- ledger (append-only) -----------------------------------------------------
create table ledger_entries (
  id uuid primary key default gen_random_uuid(),
  txn_no bigint generated always as identity,
  business_id uuid not null references businesses on delete cascade,
  booking_id uuid references bookings,
  vehicle_id uuid references vehicles,
  type ledger_type not null,
  -- always positive; direction implied by type, except ADJUSTMENT which carries sign via `direction`
  amount bigint not null check (amount > 0),
  direction smallint not null check (direction in (1,-1)),  -- +1 money in / charge raised, -1 money out / credit
  method pay_method,
  description text,
  status text not null default 'POSTED' check (status in ('POSTED','REVERSED')),
  reverses_id uuid references ledger_entries,
  txn_at timestamptz not null default now(),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index on ledger_entries (business_id, txn_at);
create index on ledger_entries (booking_id);

create table expenses (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  vehicle_id uuid references vehicles,
  category text not null, description text,
  amount bigint not null check (amount > 0),
  method pay_method, spent_on date not null default current_date,
  ledger_id uuid references ledger_entries,
  created_by uuid, created_at timestamptz not null default now()
);

-- inspections --------------------------------------------------------------
create table inspections (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  booking_id uuid not null references bookings,
  vehicle_id uuid not null references vehicles,
  type inspection_type not null,
  odometer_km int not null check (odometer_km >= 0),
  fuel_level smallint not null check (fuel_level between 0 and 100),
  checklist jsonb not null default '{}'::jsonb,
  damage_notes text,
  customer_ack boolean not null default false,
  customer_ack_name text, customer_ack_at timestamptz,
  staff_id uuid, created_at timestamptz not null default now(),
  unique (booking_id, type)
);
create table inspection_photos (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  inspection_id uuid not null references inspections on delete cascade,
  storage_path text not null, caption text,
  created_at timestamptz not null default now()
);

-- notifications / enquiries / audit ------------------------------------------
create table notifications (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  template text not null,
  channel text not null default 'WHATSAPP' check (channel in ('WHATSAPP','IN_APP','EMAIL')),
  recipient text, customer_id uuid, booking_id uuid,
  payload jsonb not null default '{}'::jsonb,
  body text,
  dedupe_key text not null,
  status text not null default 'PENDING' check (status in ('PENDING','SENT','FAILED','PENDING_CONFIG','CANCELLED')),
  attempts int not null default 0, last_error text,
  next_attempt_at timestamptz, sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, dedupe_key)
);
create table customer_enquiries (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  name text not null, phone text not null,
  vehicle_category vehicle_category, from_date date, to_date date,
  message text, source text not null default 'WEB',
  status text not null default 'NEW' check (status in ('NEW','CONTACTED','CONVERTED','CLOSED')),
  created_at timestamptz not null default now()
);
create table audit_logs (
  id bigserial primary key,
  business_id uuid, actor uuid, action text not null,
  table_name text not null, record_id text, detail jsonb,
  at timestamptz not null default now()
);
