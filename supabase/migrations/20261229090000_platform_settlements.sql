-- The platforms' own settlement statement, month by month.
--
-- **The settlement statement is the record for what the platform took.** The
-- order ledger says what was sold on the platform; the platform's own
-- statement says what it deducted and what it paid — and its two halves are
-- exact: what was sold, less the deductions, is what it paid us. Every month
-- and every avenue.
--
-- One row per month per avenue. The avenues are the listings the platform
-- carries for us:
--
--   zomato             Zomato
--   swiggy_ambrosia    Swiggy — Ambrosia
--   swiggy_atelier     Swiggy — Atelier
--
-- The avenue matters because the two Swiggy listings are charged at very
-- different rates, and a blended rate would hide that.
--
-- The charge the platform takes is written into `expenses` as a cost — one
-- row per platform per month — so every Finance page reads it from there.
-- This table is where the statement itself is kept.

create table if not exists public.platform_settlements (
  id uuid primary key default gen_random_uuid(),
  -- The month the orders were sold in, as 'YYYY-MM'.
  month text not null,
  -- The avenue — the listing on the platform.
  avenue text not null,
  -- The orders on the statement, and the ones cancelled.
  orders integer not null default 0,
  cancelled integer not null default 0,
  -- What was sold, and the platform's own deductions from it.
  sales numeric(14, 2) not null default 0,
  -- Fees, commission and taxes.
  fees numeric(14, 2) not null default 0,
  -- The discounts the platform took.
  discounts numeric(14, 2) not null default 0,
  -- The ads the platform took.
  ads numeric(14, 2) not null default 0,
  -- Everything the platform took: the three above, added up.
  total_deductions numeric(14, 2) not null default 0,
  -- What the platform paid us for the month's orders.
  we_receive numeric(14, 2) not null default 0,
  -- Anything worth remembering about the statement.
  note text,
  -- Where the statement came from.
  source text,
  entered_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint platform_settlements_month_avenue_key unique (month, avenue)
);

comment on table public.platform_settlements is
  'The platform''s own settlement statement, one row per month per avenue. What was sold, what the platform took, and what it paid us.';

create index if not exists platform_settlements_month_idx on public.platform_settlements (month);
