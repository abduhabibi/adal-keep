-- ===========================================================================
-- The months given to each agency (Admin, the owner 2026-12-03): date, months, note — one row each time months are
-- given. Shown in Admin (Control room → Months given). Safe to run again.
-- Written by Adal Keep Admin only (service_role): "Add 6 months", the day-21 "Paid / OK", the months typed by hand,
-- and Umar's clock (Open-until dates): source = 'admin' | 'day21' | 'clock'. Agencies cannot read or write it.
--   agency_id   the agency's main account (agencies.id); pc_number its 6-digit number (an agency on several accounts)
--   months      may be a part (0.5 = about 15 days); days the exact days when they were given in days
--   until_date  the Open-until date this gave, when known (the clock writes it)
-- ===========================================================================
create table if not exists public.keep_months_given (
  id          bigserial primary key,
  agency_id   uuid,
  pc_number   text,
  given_at    timestamptz not null default now(),
  months      numeric(6,2) not null,
  days        int,
  until_date  date,
  note        text not null default '',
  source      text not null default 'admin',
  given_by    text not null default 'Adal'
);
create index if not exists keep_months_given_agency on public.keep_months_given (agency_id, given_at desc);
create index if not exists keep_months_given_pc on public.keep_months_given (pc_number, given_at desc);
alter table public.keep_months_given enable row level security;
-- No policy: only the service_role (Admin) reads and writes it.
revoke all on public.keep_months_given from anon, authenticated;
