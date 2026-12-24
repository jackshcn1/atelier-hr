-- What was bought, line by line.
--
-- Petpooja's purchase list is a list of bills — who sent it, how much, when
-- it is dated. **It does not say what was in it.** The bill's own batch
-- details sheet does, and that sheet is the only place the lines of a bill
-- exist.
--
-- So the lines are pulled and kept here, and two things come of it:
--
--   - **who brings what.** A supplier's goods, written down from the bills
--     themselves rather than typed in by a person, so the re-ordering knows
--     which vendor a pack is bought from.
--   - **what we buy, and how much.** The purchase history, against which the
--     usage can be compared.
create table if not exists petpooja_purchase_items (
  id bigint generated always as identity primary key,
  vendor_name text not null,
  invoice_number text,
  invoice_date date,
  item_name text not null,
  unit text,
  qty numeric not null default 0,
  rate numeric,
  amount numeric,
  source text not null default 'petpooja:batch_details',
  created_at timestamptz not null default now()
);

create unique index if not exists petpooja_purchase_items_key
  on petpooja_purchase_items (vendor_name, invoice_number, item_name);

create index if not exists petpooja_purchase_items_item
  on petpooja_purchase_items (item_name);

create index if not exists petpooja_purchase_items_vendor
  on petpooja_purchase_items (vendor_name);
