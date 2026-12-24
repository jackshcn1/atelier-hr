-- How often we order from a vendor.
--
-- **The order cycle is a vendor's own habit, and it belongs on the vendor.**
-- A supplier who comes every morning is ordered from every morning; one who
-- comes on Monday and Thursday is ordered from on those days. The cover a
-- suggestion holds is built from the days to deliver and the days between
-- orders, so both have to be on the same record.
alter table vendors add column if not exists order_cycle_days integer;

update vendors set order_cycle_days = 2 where order_cycle_days is null;
