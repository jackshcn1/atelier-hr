---
name: finance-month-on-month
description: "The Month on Month page — one whole month against the month before it: what the costs did, what the sales did, which supplier moved the money, and what the salary was; the rules that make the two months comparable."
metadata:
  node_type: memory
  type: project
  modified: 2026-12-17T00:00:00.000Z
---

# Month on Month — one month against the month before

`/finance/month-on-month`. It is the question an owner asks **after** a month is
over: *what changed since last month, and where did the money go?*

It is not the Costs & Expenses page. That page answers "how is this month going
against what we expected" — the forecast, with a month in progress in it. This
page answers the other question, and it only ever looks at **months that have
ended**.

The owner asked for it in plain terms: *"a dashboard that compares each month
against the one before… an overall of how much went up or down based on last
month's costs in total… which vendor's invoices changed more than 10%… a full
comparison table of all vendors last month vs this month… a quick view of how
sales compared… make this dynamic so I can also historically view previous
months… also include employee salaries."*

## The three decisions the owner made

1. **Whole months only.** The running month is not compared — half a month
   measured against a full one says nothing. The running month stays on the
   Costs & Expenses page.
2. **A change has to matter twice: over 10% *and* over ₹5,000.** Either alone
   is too noisy. A bill that goes from ₹943 to ₹3,000 is a 218% change and
   worth nothing; a ₹20,000 bill that moves by ₹2,000 is worth a glance.
3. **Its own page in Finance**, not a tab inside Costs & Expenses.

## A supplier's cost is what it cost us, not what it billed

A supplier's cost for a month is their **invoices**, plus any **standing cost of
theirs that has not been invoiced yet**.

The second half is the one that matters. The rent is ₹2,62,663 a month whether
or not the invoice has arrived, and the books carry it either way
(`monthCosts()` counts the expected amount where the invoice is missing).
Without it, a supplier whose bill is late looks like a supplier who stopped
costing us anything, and **the biggest "saving" on the page would be a bill
that had not arrived yet**. That is the false saving this page exists to
prevent.

A standing cost is a **category** — "Outlet Rent" — and the invoice that covers
it names the supplier who sent it. So the most recent invoice for that category
is what says who the supplier is, and the rent stays under the landlord's name
in the months when their invoice has not landed (`supplierForCategory()`).

This also makes the table **add up to the house total**: the supplier rows sum
exactly to the month's cost, so the page and the P&L cannot disagree.

## The movers are ranked by money, not by percentage

A bill that triples from ₹900 to ₹2,700 is not the story of the month.
₹1,11,616 of extra flour is. So the list is ordered by **how much money
moved**, with the percentage beside it.

## What is compared

| | |
|---|---|
| **Costs** | the month's costs by their **period** — the month the cost was incurred, not the month its invoice was raised (see [[cost-period]]) |
| **Sales** | **net sales** from `finance_monthly_revenue` — the Petpooja Executive Sales Summary, net of GST, cancelled bills removed (see [[revenue-reconciliation]]) |
| **Salary** | the payroll actual for the cycle **ending** in the month (see [[finance-salary-and-standing-costs]]) |

**Cost share is reported as "costs, not counting salary"** so the basis stays
identical across all months. Salary is shown separately, and the two months are
only added up with it in when the payroll was actually run for **both** — a
forecast is a modelled number, and a month whose payroll was never run is shown
as "not on record" rather than as ₹0.

## The verdict line

The owner's real question is whether the extra cost was **earned by the extra
sales** or was **spent for nothing**. So the page says which of the two it
looks like, in one sentence:

- *"Costs rose faster than sales — the extra costs were not paid for by the extra sales."*
- *"Costs and sales both rose, and the costs rose more slowly — the month earned more than the one before."*
- *"Costs rose while sales fell. This is the month to look at closely."*

## The salary read was returning ₹0 — and that changed the P&L

Found while building this page. `salaryActual()` in `lib/financeSalary.js`
selected the payroll line items **without `payroll_run_id`**, while
`actualFromRuns()` matches on `item.payroll_run_id === regular.id`. The column
was never asked for, so it was never there to match on, and **every month came
back as a salary of zero**.

This was not a payroll formula — it was a read. The formula was not touched.

It reached three places: the **P&L**, the **Costs & Expenses dashboard**, and
the **range dashboard**. After the fix:

| month | salary read before | salary read after |
|---|---|---|
| September 2026 | ₹0 | ₹1,96,758 (12 staff) |
| October 2026 | ₹0 | ₹2,23,066 (12 staff) |
| November 2026 | ₹0 | ₹2,22,741 (13 staff) |

**So the profit on the P&L drops by the salary**, for every month — roughly
₹1.97L for September, ₹2.23L for October and November. The profit the owner
saw before was overstated by that much.

October is ₹10,267 above the run's own `total_amount` (₹2,12,799) because one
employee's `fixed_pay` carries an advance paid in September. The house rule
counts it as October's cost (`fixed + variable + bonus`); `gross_pay` /
`total_pay` (₹2,12,799) is the cash paid. **That rule was left unchanged.**

## The rules live in one file

`lib/monthOnMonth.js` holds them — `supplierKey()`, `supplierForCategory()`,
`monthSuppliers()`, `monthCostSummary()`, `changeOf()`, `compareSuppliers()`,
`monthRevenue()`, `monthSalary()`, `verdictLine()`, `monthOverMonth()`. The
page draws them; it does not work them out.

The route (`app/api/finance/month-on-month/route.js`) asks for `view_finance`
and offers only months that have ended.

`tests/month-on-month-verify.mjs` (`npm run test:month-on-month`, 20 checks).

Related: [[finance-calendar-month]], [[cost-period]], [[revenue-reconciliation]],
[[finance-salary-and-standing-costs]], [[finance-bills]]
