-- The re-ordering layer — the facts it reads.
--
-- Two tables, because Petpooja's Orderwise Consumption report says two
-- things and they are not the same thing:
--
--   petpooja_item_sales      what was sold: the item, the number, the money
--   petpooja_material_use    what it was made from: the raw material, the
--                             quantity, and what that quantity cost
--
-- Both are **daily roll-ups**, not order lines: the re-ordering layer asks
-- "how much of this do we use on a day", and one row a day for one item is
-- the size of table that question deserves.
--
-- The report itself is order-wise and carries no date on its cards — each card
-- says which order it is. The day comes from our own ledger, joined on the
-- order number, so the two books cannot drift apart: an order we do not have
-- a date for is left out rather than guessed at.

create table if not exists petpooja_item_sales (
  id bigint generated always as identity primary key,
  day date not null,
  item_name text not null,
  item_id text,
  item_qty numeric not null default 0,
  item_value numeric not null default 0,
  orders integer not null default 0,
  source text not null default 'petpooja:consumption',
  created_at timestamptz not null default now()
);

create unique index if not exists petpooja_item_sales_key
  on petpooja_item_sales (day, item_name);

create index if not exists petpooja_item_sales_item
  on petpooja_item_sales (item_name);

create table if not exists petpooja_material_use (
  id bigint generated always as identity primary key,
  day date not null,
  raw_material text not null,
  rm_unit text,
  rm_qty numeric not null default 0,
  rm_amount numeric not null default 0,
  orders integer not null default 0,
  source text not null default 'petpooja:consumption',
  created_at timestamptz not null default now()
);

create unique index if not exists petpooja_material_use_key
  on petpooja_material_use (day, raw_material, rm_unit);

create index if not exists petpooja_material_use_material
  on petpooja_material_use (raw_material);

-- The vendor master, filled in.
--
-- **A re-order is not a quantity.** "We need 12 kg of chicken" cannot become
-- "order 2 packs of 5 kg, arriving Thursday" without three facts the books
-- have never held: how many days the vendor takes, how much a pack holds, and
-- what the pack is called. They are here, on the vendor, because that is where
-- they belong — every vendor delivers differently.
alter table vendors add column if not exists lead_time_days integer;
alter table vendors add column if not exists pack_size numeric;
alter table vendors add column if not exists pack_unit text;

-- What each vendor supplies.
--
-- **The link is by name, not by id.** Petpooja's raw materials and our stock
-- list are the same list under two names in two places, and a number that
-- changes when Petpooja re-issues an id would break the link for no reason.
-- The name is what a person recognises on a shelf.
create table if not exists vendor_items (
  id bigint generated always as identity primary key,
  vendor_id bigint not null references vendors(id) on delete cascade,
  item_name text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists vendor_items_key
  on vendor_items (vendor_id, item_name);

create index if not exists vendor_items_item
  on vendor_items (item_name);

-- The minimum order level, and the working behind it.
--
-- **The working is kept, not thrown away.** A suggested order nobody can
-- question is an order nobody will act on, so the numbers that produced the
-- level — the everyday sale, the weekday factor, the seasonal factor, the
-- cover — are stored next to it and shown under it.
create table if not exists reorder_levels (
  item_name text primary key,
  vendor_id bigint references vendors(id) on delete set null,
  computed_at timestamptz not null default now(),
  baseline_daily numeric not null default 0,
  weekday_factor numeric not null default 1,
  seasonal_factor numeric not null default 1,
  cover_days numeric not null default 0,
  min_level numeric not null default 0,
  target_level numeric not null default 0,
  working jsonb not null default '{}'::jsonb
);

-- The draft purchase orders.
--
-- **A draft is a draft.** It is made from the suggested order, it is approved
-- by the person who owns that side of the counter, and only then is it pushed
-- into Petpooja's own purchase order system — where the vendor sees it and
-- where the bill that comes back can point at it.
create table if not exists reorder_drafts (
  id uuid primary key default gen_random_uuid(),
  vendor_id bigint references vendors(id) on delete set null,
  status text not null default 'draft',
  notes text,
  created_by uuid,
  created_by_name text,
  approved_by uuid,
  approved_by_name text,
  approved_at timestamptz,
  pushed_at timestamptz,
  petpooja_po_number text,
  petpooja_po_id text,
  created_at timestamptz not null default now()
);

create index if not exists reorder_drafts_status
  on reorder_drafts (status, created_at desc);

create table if not exists reorder_draft_lines (
  id bigint generated always as identity primary key,
  draft_id uuid not null references reorder_drafts(id) on delete cascade,
  item_name text not null,
  unit text,
  on_hand numeric not null default 0,
  expected_daily numeric not null default 0,
  suggested_qty numeric not null default 0,
  packs numeric not null default 0,
  pack_size numeric,
  unit_cost numeric,
  line_total numeric,
  working jsonb not null default '{}'::jsonb
);

create index if not exists reorder_draft_lines_draft
  on reorder_draft_lines (draft_id);

-- The purchase order a bill came from.
--
-- **Petpooja's bills already carry it** — the number of the purchase order the
-- goods arrived against — and the books were throwing it away. Without it,
-- "what did we order" and "what were we billed" cannot be compared, and the
-- re-ordering cannot be measured against itself.
alter table expenses add column if not exists po_reference text;

create index if not exists expenses_po_reference
  on expenses (po_reference) where po_reference is not null and po_reference <> '';
