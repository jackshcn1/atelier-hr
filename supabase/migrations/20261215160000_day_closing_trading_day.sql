-- The day a closing belongs to is the trading day, not the day the clock said.
--
-- **A close that lands after midnight is still the previous day's trading.**
--
-- The owner: *"an outlet is closed anytime between 10pm and 2am depending on
-- how late the operations for the day go. But the issue is if a day end is
-- completed post 12am, it will show up as day end on the next day."*
--
-- And the bills settle it. The closing that ended at 00:30 on 11 December 2026
-- covers bills 27039–27136 — **all ninety-eight of them are dated the 10th**,
-- and the closing that ended at 23:06 that same evening covers a hundred and
-- fourteen bills all dated the 11th. So the night that ended after midnight
-- was the trading of the day before, and **the row was filed under the wrong
-- day**.
--
-- Two things were wrong because of it:
--
--   the two closings of the 10th and the 11th both showed as the 11th, so
--   one trading day appeared to have two closings and another none;
--   the owner's own complimentary bills are dated by the bill, so a bill for
--   the night of the 10th could not come off the cash of the closing that
--   covered it.
--
-- **The trading day runs to four in the morning** — safely past the latest a
-- night can end, which the owner puts at two. This re-labels the days that
-- are already in the books; every day pulled from now on is written with the
-- trading day to begin with.
--
-- The rule itself lives in `lib/dayClosing.js` (`tradingDayFor`), so the page,
-- the route and the checks cannot disagree about it.

update public.day_closings c
set closing_date = d.trading_day,
    updated_at = now()
from (
  select id,
         (day_end_at at time zone 'Asia/Kolkata')::date
           - case
               when extract(hour from (day_end_at at time zone 'Asia/Kolkata')) < 4
                 then 1
               else 0
             end as trading_day
  from public.day_closings
  where day_end_at is not null
) d
where c.id = d.id
  and c.closing_date is distinct from d.trading_day;

-- **The owner's own bills are dated by the bill**, and they now meet the
-- closing they belong to: the night of the 10th is filed as the 10th.
comment on column public.day_closings.closing_date is
  'The trading day this closing belongs to: a close before four in the morning is the previous day''s trading.';
