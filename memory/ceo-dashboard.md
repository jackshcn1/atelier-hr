# No central CEO dashboard

**A central CEO dashboard module was proposed on 17 December 2026 and declined.**
The owner's words: *"let's skip the ceo dashboard. sounds like a bunch of redundant
data."* Nothing was built, and nothing in the app changed.

## What was proposed

A module at `/ceo` with five tabs and an attention rail that stayed on every tab:

| Tab | The question it answered |
|---|---|
| **Pulse** | today, the week, the month so far against the same days of the month before; the day's closing status; our rating on each of the four listings |
| **Profit** | net sales → costs → salary → net P&L, against the forecast and against the month before, plus what is not filled in yet |
| **Position** | money owed by customers (with age and overdue), money owed to suppliers, the petty cash float |
| **Trade** | channels, dine-in against delivery, new against returning, product mix as orders per dish, the quote book's pipeline |
| **Team** | headcount, payroll against forecast, salary as a share of net sales, variable pay attainment, recruiting spend |

**The reason it was dropped: the data is already on the module pages.** The
Finance dashboard already draws revenue, costs, salary, net P&L, the forecast, the
money owed both ways and what is missing from the month
(`app/api/finance/dashboard/route.js`). `/sales/ceo` already draws the month, the
week and today. The Customers Overview already draws the order value, the month by
month and the most valuable customers. A cross-module dashboard would have
**re-presented those pages rather than answered a new question** — and the house
rule is that a page sits in one place and one place only, so a second drawing of
the same figures is a second place.

## What this means for the page that is called "CEO Dashboard"

**`/sales/ceo` stays exactly as it is** — the Sales module's own view of the
month, the week and today, with the gross beside the net sales. It is **not** to
be expanded into a cross-module dashboard, and it is **not** to be renamed or
removed. The nav entry and the Sales landing card are the only "CEO Dashboard" in
the app and both point here. The permission is `view_ceo_dashboard`, and it gates
this page and nothing else.

## Four figures that are in the books and on no page

The proposal was dropped whole, but these were **not** already drawn anywhere.
Each belongs to the page that owns it, not to a dashboard of its own:

- **Our rating on each of the four listings**, with the review count —
  `platform_listings`, written by the ratings pull every morning
  (`scripts/sync-platform-ratings.mjs`). The Customers Reviews page holds the
  reviews, but the listing's own published rating is not on any page of its own.
- **The quote book's pipeline** — the value out, how many companies, active
  against cancelled (`quotes`, `quote_lines`). **Win rate is not knowable**: a
  quote is only ever *active* or *cancelled*, so a conversion rate would need a
  field the books do not hold, and it is not to be invented.
- **Salary as a share of net sales** — `finance_monthly_revenue` against
  `payroll_runs`.
- **Recruiting ROI** — `marketing_spend` against `job_listings`, which the
  Marketing module already reads.

Related: [[sales-module]], [[finance-calendar-month]], [[revenue-reconciliation]], [[project-atelier-hr]]
