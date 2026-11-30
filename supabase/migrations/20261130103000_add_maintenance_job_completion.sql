-- The completion record: who did the work, and what it really cost.
--
-- A completed job is locked — the stage cannot be moved any more — so what
-- was done and what it came to has to be written down at the moment the job
-- is finished. Otherwise the job is closed with nothing said about who
-- closed it, and the estimate is the only number on the books.
--
--   completed_poc_ids   the POCs who did the work. A job can have more than
--                       one: the POC on the job, and anyone else who worked
--                       on it (a helper, a second pair of hands on a night
--                       shift).
--   actual_items        the actuals that made up the final cost — the same
--                       line items as an estimate, but what was really spent.
--   actual_cost         the total of those line items.

alter table maintenance_jobs
  add column if not exists completed_poc_ids jsonb not null default '[]'::jsonb,
  add column if not exists actual_items jsonb not null default '[]'::jsonb,
  add column if not exists actual_cost numeric;
