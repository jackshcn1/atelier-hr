-- The month a cost belongs to.
--
-- **A bill is dated when it is raised, and a cost is incurred when it happens.**
-- They are not the same day. KSEB raises its electricity bill on the first of
-- the month for the month before it; pest control invoices in the first half
-- for the month that has just ended. So a bill dated 1 September is really
-- August's power — and the books, which had nothing but the date on the bill,
-- filed every month's electricity in the wrong month.
--
-- So a bill carries a **period**: the dates the cost covers. A bill for
-- August's power carries 1 August to 31 August, whatever day the invoice was
-- raised. The cost pages then ask a bill for its share of a month, not for its
-- date.
--
-- A period may cover more than one month — a quarterly contract, a service
-- from 15 August to 15 September — and its amount is then spread evenly over
-- the months it touches.
--
-- ## The three ways a period is decided
--
--   1. **By hand** — a period set on the bill itself. It is never moved by a
--      rule; the owner's own figure stays where he put it.
--   2. **By the supplier's rule** — a supplier who always bills for the month
--      before has that said once, on the supplier's own page.
--   3. **By the date on the bill** — when there is no rule, the bill belongs
--      to the month it is dated in.
--
-- `period_source` says which of the three it is, so a rule can be changed and
-- the bills that follow it moved — without touching the ones that were set by
-- hand.
--
-- The rules themselves live in `lib/costPeriod.js`, so the page, the route and
-- the checks cannot disagree about what month a bill is in.

alter table public.expenses
  add column if not exists period_start date,
  add column if not exists period_end date,
  add column if not exists period_source text not null default 'invoice';

comment on column public.expenses.period_start is
  'The first day of the period the cost covers — the month the bill belongs to, whatever day the invoice was raised.';
comment on column public.expenses.period_end is
  'The last day of the period the cost covers.';
comment on column public.expenses.period_source is
  'Where the period came from: ''manual'' (set by hand), ''rule'' (the supplier''s rule) or ''invoice'' (the month the bill is dated in).';

-- A supplier's rule: which month their bills are for.
--
--   same      the month the bill is dated in
--   previous  the month before
--   next      the month after
alter table public.vendors
  add column if not exists bill_period_rule text not null default 'same';

comment on column public.vendors.bill_period_rule is
  'Which month this supplier''s bills are for: ''same'', ''previous'' or ''next''. A bill set by hand is never moved by this.';

-- The two rules the owner named on 16 December 2026:
--
--   *"an invoice from KSEB that we receive in the first few days of September
--     would be for usage from August. Same with something like Pest control,
--     where they generate the invoice in the first half for the previous
--     month."*
--
-- Both bill on the first of the month for the month before. The rule lives on
-- the supplier, so it is changed on the supplier's own page — and it can be
-- changed back just as easily.
update public.vendors
set bill_period_rule = 'previous'
where lower(btrim(name)) in ('kseb', 'sequire pest control');

-- The bills already in the books are re-tagged: every one of them takes the
-- month it is dated in, except the bills of the suppliers above, which take
-- the month before.
--
-- The rows are matched on the supplier's name as it is written, with a
-- trailing tag in brackets put aside ("COCHIN LIMRA SALES [BR]"), so a bill
-- and its supplier are the same supplier. A bill whose supplier is not on the
-- list keeps the month it is dated in — which is the safe answer.
update public.expenses e
set period_start = d.first_day,
    period_end = d.last_day,
    period_source = d.period_source
from (
  select e.id,
         case
           when v.bill_period_rule = 'previous'
             then (date_trunc('month', e.invoice_date) - interval '1 month')::date
           when v.bill_period_rule = 'next'
             then (date_trunc('month', e.invoice_date) + interval '1 month')::date
           else date_trunc('month', e.invoice_date)::date
         end as first_day,
         case
           when v.bill_period_rule = 'previous'
             then (date_trunc('month', e.invoice_date) - interval '1 day')::date
           when v.bill_period_rule = 'next'
             then (date_trunc('month', e.invoice_date) + interval '2 month - 1 day')::date
           else (date_trunc('month', e.invoice_date) + interval '1 month - 1 day')::date
         end as last_day,
         case
           when v.bill_period_rule in ('previous', 'next') then 'rule'
           else 'invoice'
         end as period_source
  from public.expenses e
  left join public.vendors v
    on lower(btrim(regexp_replace(v.name, '\s*\[.*\]\s*$', '', 'g')))
     = lower(btrim(regexp_replace(e.vendor_name, '\s*\[.*\]\s*$', '', 'g')))
  where e.invoice_date is not null
) d
where e.id = d.id
  and (e.period_start is distinct from d.first_day
       or e.period_end is distinct from d.last_day
       or e.period_source is distinct from d.period_source);

-- An index for the pages that ask for the costs of a month. The pages read by
-- the period, not by the date on the bill.
create index if not exists expenses_period_idx
  on public.expenses (period_start, period_end);
