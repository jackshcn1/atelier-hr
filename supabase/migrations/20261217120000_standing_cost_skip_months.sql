-- A standing cost can be marked as **not expected** in a particular month.
--
-- The standing-cost list is the checklist of what the restaurant expects to pay
-- every month: rent, pest control, the broadband. A month whose invoice has not
-- arrived carries the **expected** amount, so the profit shown is not quietly
-- understated while the bill is in the post.
--
-- But sometimes a cost is **not expected at all** in a month — the supplier did
-- not do the work, or did not bill for it, and no bill is coming. Carrying the
-- expected amount then is a guess the owner never made, and it shows in the
-- month's costs as a cost that was never incurred.
--
-- The owner said so on 17 December 2026, about the pest control: *"They didn't
-- invoice us in September. Let's skip their expense value from the September
-- books."* September's pest control is worth nothing, and the month should say
-- so rather than carry ₹4,248 that was never charged.
--
-- `skip_months` holds the months — 'YYYY-MM' — the cost is **not** expected
-- in. A month listed there carries no expected amount for it. **A bill that
-- arrives for that month still counts**: the skip is about the expectation, not
-- about the invoice — if the supplier bills after all, the books take the bill.

alter table public.fixed_costs
  add column if not exists skip_months text[] not null default '{}';

comment on column public.fixed_costs.skip_months is
  'The months this cost is not expected in, as ''YYYY-MM''. A month listed here carries no expected amount for it; an invoice for that month still counts.';
