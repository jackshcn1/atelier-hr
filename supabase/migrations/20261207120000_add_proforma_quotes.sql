-- The quotes: a proforma is a price list with a number, a date and a company.
--
-- Four tables:
--   quotes           one quote — the number, the date, the company, the totals
--   quote_lines      the things on it, in the order they were typed
--   quote_companies  every company we have quoted, so the next quote is faster
--   quote_counters   the serial, so two people saving at once cannot collide
--
-- The prices are tax-inclusive, the way an MRP is: the quote derives the rate
-- before tax and adds the tax back at the bottom, so the total comes to
-- exactly what the customer was quoted. `lib/quotes.js` does that arithmetic.

create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  quote_number text not null unique,
  serial integer not null,
  scope_key text not null default 'all',
  quote_date date not null,
  company_name text not null,
  company_key text not null,
  company_address text,
  company_gst text,
  tax_rate numeric(6,3) not null default 5,
  subtotal numeric(14,2) not null default 0,
  cgst numeric(14,2) not null default 0,
  sgst numeric(14,2) not null default 0,
  round_off numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  has_discount boolean not null default false,
  terms text,
  notes text,
  created_by text,
  created_at timestamptz not null default now()
);

comment on table public.quotes is
  'Proforma quotes for B2B sales. One row per quote; the lines are in quote_lines.';

create table if not exists public.quote_lines (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.quotes(id) on delete cascade,
  position integer not null default 1,
  description text not null,
  unit text not null default 'NOS',
  quantity numeric(14,3) not null default 1,
  -- The prices as they are typed: tax-inclusive, the way an MRP is.
  mrp numeric(14,2) not null default 0,
  discounted numeric(14,2),
  -- The same prices with the tax taken out, and what is actually billed.
  rate numeric(14,4) not null default 0,
  discounted_rate numeric(14,4),
  rate_incl_tax numeric(14,2) not null default 0,
  amount numeric(14,2) not null default 0
);

comment on table public.quote_lines is
  'The lines of a quote. mrp and discounted are tax-inclusive; rate and discounted_rate are the same prices before the tax.';

create table if not exists public.quote_companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text not null unique,
  address text,
  gst text,
  quote_count integer not null default 0,
  last_quoted_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.quote_companies is
  'Every company we have quoted, so the quote form can suggest the address and GST number of one we know.';

create table if not exists public.quote_counters (
  scope_key text primary key,
  last_serial integer not null default 0,
  updated_at timestamptz not null default now()
);

comment on table public.quote_counters is
  'The last serial handed out, per scope. A number is never handed out twice, and never taken back.';

-- The last number the owner had handed out: PI/ATL-052/Dec26.
insert into public.quote_counters (scope_key, last_serial)
values ('all', 52)
on conflict (scope_key) do nothing;

-- The serial, handed out safely.
--
-- Two people can save a quote at the same time, so the number cannot be worked
-- out by the page and written in afterwards — it has to be taken by the
-- database, in one step, or two quotes can carry the same number.
create or replace function public.next_quote_serial(p_scope_key text default 'all')
returns integer as $$
declare
  v_next integer;
begin
  insert into public.quote_counters (scope_key, last_serial)
  values (p_scope_key, 1)
  on conflict (scope_key) do update
    set last_serial = public.quote_counters.last_serial + 1,
        updated_at = now()
  returning last_serial into v_next;
  return v_next;
end;
$$ language plpgsql security definer;

-- A number that was taken and then not used is given back — but only if it is
-- still the last one out. If somebody else has been given a number since, the
-- gap stays: a gap in a quote sequence is better than a number used twice.
create or replace function public.release_quote_serial(p_scope_key text, p_serial integer)
returns boolean as $$
declare
  v_count integer := 0;
begin
  update public.quote_counters
     set last_serial = last_serial - 1, updated_at = now()
   where scope_key = p_scope_key and last_serial = p_serial;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$ language plpgsql security definer;

-- The number the next quote will carry, without taking it.
create or replace function public.peek_quote_serial(p_scope_key text default 'all')
returns integer as $$
  select coalesce(
    (select last_serial + 1 from public.quote_counters where scope_key = p_scope_key),
    1
  );
$$ language sql security definer;

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
-- A quote carries a company's GST number and our prices, so it is not
-- everybody's business: only an administrator, or somebody holding the
-- `manage_quotes` permission, reads the quote book or writes to it.
--
-- The serial is taken by a function, not by the page, so the counter table is
-- written by nobody directly.

alter table public.quotes enable row level security;
alter table public.quote_lines enable row level security;
alter table public.quote_companies enable row level security;
alter table public.quote_counters enable row level security;

drop policy if exists "quotes_read" on public.quotes;
create policy "quotes_read" on public.quotes for select to authenticated
  using (is_admin() or has_permission('manage_quotes'));

drop policy if exists "quotes_insert" on public.quotes;
create policy "quotes_insert" on public.quotes for insert to authenticated
  with check (is_admin() or has_permission('manage_quotes'));

drop policy if exists "quotes_update" on public.quotes;
create policy "quotes_update" on public.quotes for update to authenticated
  using (is_admin() or has_permission('manage_quotes'))
  with check (is_admin() or has_permission('manage_quotes'));

drop policy if exists "quotes_delete" on public.quotes;
create policy "quotes_delete" on public.quotes for delete to authenticated
  using (is_admin() or has_permission('manage_quotes'));

drop policy if exists "quote_lines_read" on public.quote_lines;
create policy "quote_lines_read" on public.quote_lines for select to authenticated
  using (is_admin() or has_permission('manage_quotes'));

drop policy if exists "quote_lines_write" on public.quote_lines;
create policy "quote_lines_write" on public.quote_lines for all to authenticated
  using (is_admin() or has_permission('manage_quotes'))
  with check (is_admin() or has_permission('manage_quotes'));

drop policy if exists "quote_companies_read" on public.quote_companies;
create policy "quote_companies_read" on public.quote_companies for select to authenticated
  using (is_admin() or has_permission('manage_quotes'));

drop policy if exists "quote_companies_write" on public.quote_companies;
create policy "quote_companies_write" on public.quote_companies for all to authenticated
  using (is_admin() or has_permission('manage_quotes'))
  with check (is_admin() or has_permission('manage_quotes'));

-- The counter is written by the functions above and nowhere else.
drop policy if exists "quote_counters_read" on public.quote_counters;
create policy "quote_counters_read" on public.quote_counters for select to authenticated
  using (true);

create index if not exists quotes_quote_date_idx on public.quotes (quote_date desc);
create index if not exists quote_lines_quote_idx on public.quote_lines (quote_id, position);
create index if not exists quote_companies_name_idx on public.quote_companies (name);
