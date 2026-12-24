-- How a vendor is supplied.
--
-- **A retail vendor is ordered through a purchase order; a kitchen vendor is
-- phoned.** They are not the same transaction, and the re-ordering layer has
-- to know which is which: the goods that go out of the counter are ordered
-- against a purchase order, and the ingredients that go into the kitchen are
-- read out over the phone.
--
-- The owner named the two retail vendors themselves: *"all retail products
-- come from either Ambrosia or Wholegrains"*.
alter table vendors add column if not exists kind text;

update vendors set kind = 'retail' where lower(name) like '%ambrosia%' or lower(name) like '%wholegrain%';

update vendors set kind = 'kitchen' where kind is null and id in (select id from vendors where name is not null);
