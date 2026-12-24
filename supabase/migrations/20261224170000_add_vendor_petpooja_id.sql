-- Which vendor is which, in Petpooja's own words.
--
-- **A purchase order is addressed to a supplier id, not to a name.** Petpooja's
-- purchase order form asks for `data[PoRequest][receiver_id]` — a number from
-- its own supplier master — and it will not take our name in its place.
--
-- So the vendor row carries that number. It is written once, by a person who
-- can see both books, and it is the one fact about a vendor that has to be
-- copied across by hand: our vendor list came from the bills, and Petpooja's
-- supplier list is its own.
--
-- **A vendor without the number cannot be pushed.** The re-ordering still works
-- for it — the lines and their working are still shown, and the kitchen side
-- is still a call list — but there is no way to write an order for it, and the
-- page says so rather than offering a button that cannot work.
alter table vendors add column if not exists petpooja_vendor_id text;

create index if not exists vendors_petpooja_vendor_id
  on vendors (petpooja_vendor_id) where petpooja_vendor_id is not null;
