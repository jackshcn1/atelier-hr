---
name: finance-calendar-month
description: "How the finance dashboards and metrics are scoped — the plain calendar month — and how calendar-month revenue is obtained from Petpooja."
metadata:
  node_type: memory
  type: project
  modified: 2026-11-30T08:00:00.000Z
---

# Finance reports on the calendar month

**The 20th–19th pay cycle is for salary processing and variable pay. The
finance dashboards and metrics use the plain calendar month, and the window
rolls over on the 1st.** Both live side by side, and neither disturbs the
other.

**The owner's rule (24 Nov 2026): the 20–19 cycle is for salaries and nothing
else. EVERYTHING in Finance is the calendar month — the first day to the last
day of the month.** When a question is asked about "a month's bills", "this
month's costs" or "what is outstanding this month", the month is the calendar
month, and no cycle figure is the answer. The cycle belongs to payroll alone.

**Where the cycle shows up in Finance, and why it is not the answer.** The
*sync* happens to read the purchase reports over the running cycle window (the
20th onwards), because that is the window the sync engine already has. That is
a fact about the machinery, not about the accounting: a bill dated the 3rd of
the month is a bill of **that calendar month** even though the nightly pull
does not re-read it every night. What makes it current is the **twice-weekly
refresh of the last 90 days**, which covers the whole calendar month and
everything still outstanding behind it.

## Why a second revenue source was needed

Revenue and the 20–19 cycle were the same thing: the Petpooja Executive Sales
Summary was pulled for the cycle window and written to `variable_metric_inputs`
as `rev_dine_in` / `rev_pick_up` / `rev_delivery`. The dashboard then read
those metric rows, which is why "Total Revenue" showed **₹16,71,612** — the
Executive "Order Type" split for **20 Oct – 19 Nov 2026**, not a calendar
month:

| Channel | Amount |
|---|---|
| Dine-in | ₹6,67,719.26 |
| Pick Up | ₹2,83,827.03 |
| Delivery | ₹7,20,066.41 |
| **Total** | **₹16,71,612.70** |

A calendar month cannot be read out of a cycle figure, so the Executive Sales
Summary is now pulled **twice** in the `executive` report group:

- once for the **pay cycle** → `variable_metric_inputs` (unchanged, variable
  pay does not move), and
- once for the **calendar month** → the new `finance_monthly_revenue` table.

The Executive Sales Summary is the only Petpooja report that splits revenue by
order type, so there is no alternative source for the calendar-month split.

## The calendar-month pull (`scripts/petpooja-sync.mjs`)

`syncCalendarMonthRevenue()` runs after the cycle pull in the `executive`
group. It pulls:

- the **current** calendar month, up to today — so a running month shows the
  month so far; and
- the **previous** calendar month, in full, until a pull has covered its last
  day. That is what makes a completed month final.

So the steady state is one extra report pull a day, and two on the 1st of a
month. The pay-cycle metrics are untouched by any of this.

The month and the day are worked out in **IST (UTC+05:30)**, not on the
server's clock — the nightly sync runs at 23:30 UTC, which is 05:00 IST the
next morning, and the two disagree on the last day of a month.
`lib/financePeriod.js` is the one place that knows this; everything else asks
it.

## The table

`public.finance_monthly_revenue` — one row per calendar month:

| column | meaning |
|---|---|
| `month` | 'YYYY-MM', unique |
| `dine_in`, `pick_up`, `delivery`, `total` | the split, in rupees |
| `window_start`, `window_end` | the days the pull actually covered |
| `is_complete` | true once a pull has covered the last day of the month |

RLS is on and there are **no client policies** — the table is read only
through the server routes, which use the service role.

## The PostgREST trap that made the old dashboard wrong

The obvious way to write "the costs of this window, and also the ones with no
date" is one filter:

```js
.or('invoice_date.gte.X,invoice_date.lte.Y,invoice_date.is.null')
```

**PostgREST drops the whole `or` filter when it contains an `lte`,** and the
query then answers with every row in the table. No error, no warning — just
an unfiltered result. The old dashboard used exactly that filter, so "costs in
the pay cycle" was really "every cost ever recorded", and October and
November showed the same costs.

The fix is two plain queries that PostgREST handles correctly — the rows
inside the window, and the rows with no date. That logic now lives in
`lib/financeCosts.js`, which both the dashboard and the P&L use, so the two
pages cannot disagree about a month.

**How to apply:** never write a date window as a single `.or()` filter with an
`lte` in it. Use `.gte()` + `.lte()` (which are ANDed) and a separate
`.is('col', null)` query.

## The P&L used to be made up

`/api/finance/pnl` had `revenue = 5000000` hardcoded, expenses summed over
every row with no window, and the profit that number times 0.85 and then 0.9.
The page showed a confident, entirely fictional profit.

It is now a real statement for the calendar month:

```
revenue          calendar-month revenue (Petpooja)
cost of revenue  the variable costs of the month
gross profit     revenue - cost of revenue
operating costs  fixed costs + petty cash + staff salary
operating profit gross profit - operating costs
net profit       operating profit (no interest, depreciation or tax on the books)
```

## What the pages show now

- **Costs & Expenses** (`/finance/costs`) — revenue channels and cost
  breakdown for the calendar month, with a month picker. The "YTD /
  Forecasted" lines and the mock drilldown are gone; the drilldown now shows
  the real rows behind each total. It can also report on **several months at
  once** — see below.
- **P&L** (`/finance/pnl`) — the statement above, for the calendar month.
- **Cash record** (`/finance/cash-record`) — the month's transactions and the
  month's inflow, outflow and net. The month picker moves between months.

The month lives in `?month=YYYY-MM`, so a month can be linked and survives a
refresh. The default is the current month, up to today.

## Several months at once (19 Nov 2026)

The Costs & Expenses page can report on the **last 3, 6 or 12 months**. The
month named is the **last** month of the span, so the arrows move the whole
window rather than changing its length. The width of the span lives in
`?range=N`, next to the month.

`lib/financeRange.js` does the adding up, using the same helpers the single
month uses (`monthCosts`, `salaryForCycle`, `monthBills`), so the two cannot
disagree. Two things are deliberately **not** added up:

- **the money owed — by customers and to suppliers** — both are balances, not
  monthly flows, so a span of months reports the same figure a single month
  does (see the rule below);
- **the costs that carry no date** — they belong to no month, so a span counts
  them once (in its first month) rather than once for every month in it.

**A profit is only a real profit when the sales figures behind it are in.**
The revenue table only has October and November in it — the nightly sync pulls
the current month and the one before it — so a six-month view has four months
with no sales figure. The page says which months are missing and shows the
profit in **amber, "on record"**, rather than as a confident red loss.

The month dropdown offers **every month from the earliest with figures to the
month on the clock**, not only the months with a sales figure: the costs go
back to March 2026, long before the sales figures do, and a month with only
costs on it is still a month worth looking at.

## The money owed is a balance, and it carries forward (1 Dec 2026)

**The owner's rule (1 Dec 2026): the money owed — by customers and to
suppliers — is not based on a month.** A bill unpaid in November is still
unpaid in December, so the figure must carry forward into the new month
instead of starting again at zero. The owner asked for it to be pulled
historically from **4 March 2026 to date**.

**The rule in one line: money owed is a balance, not a monthly flow.**

What changed, and where:

- `lib/financePosition.js` now has **`currentPosition(supabase)`** — the
  running position. `monthPosition()` is gone; what was left of it is
  `monthBills()`, which counts the **bills a month has** (the readiness
  line) and nothing else.
- **Money owed by customers** is read from the **latest pull**, not from the
  rows of the month on the picker. The new table
  `public.finance_receivable_pulls` records every pull: when it was made,
  how many invoices it found and how much. The page reads the newest pull
  for the amount and the time, and the invoice rows of that pull's month
  for the breakdown.
- **Money owed to suppliers** is read from the books: every bill on record
  that has not been paid, **whatever month it is from**. On 1 Dec 2026 that
  was 416 bills across 19 suppliers, ₹16,17,371 — the oldest unpaid bill
  is dated 6 March 2026, so the books already cover the window the owner
  asked for.
- Every finance page reads the **same** running position — the dashboard,
  the P&L and the cash record page — so no two of them can disagree. The page
  badge says **"as of now"** on both panels, and the cash record page's
  "As of …" line is the time of the last pull.

**Why the pull had to be written down.** A pull that finds no open invoice
writes **no rows** — and a page that reads rows alone cannot tell "nothing
is owed" from "never pulled", so it shows nothing. That is exactly the
blank panel the owner opened on 1 December. `finance_receivable_pulls` makes
the two different: the pull record is written **before** the rows, so a
write that fails half way leaves the **amount** on the page rather than
taking it away, and a pull that found nothing still says so.

The two are compared on the way out — the invoice count in the pull against
the number of rows — and `breakdownStale` says when the customer list is
not the same picture as the amount.

**The migration** `20261201060000_add_finance_receivable_pulls.sql` also
backfills the pull that produced the invoices already on record, so the
page had a pull to read from the moment it was deployed.

**What did NOT change:** the month picker, the revenue, the costs, the
salary and the readiness line. The "Bills" readiness row still counts the
**month's own** bills — it is the month's bills, not the balance that
carries forward.

**The revenue table's `synced_at` and this table's `pulled_at`** are the
same idea: a figure that is "as of the last pull" has to be able to say
when that was.



The figure on the Cashflow page — "money owed by customers" — is read from
`finance_receivables`, and it is worth being exact about what it is.

**Where it comes from.** Petpooja's **Due Payment Report** (custom report 73),
pulled by the nightly sync as **report group 5**. The sync writes every invoice
the report still shows money on into `finance_receivables`, under the **current
calendar month**, and writes the pull itself down in
`finance_receivable_pulls`. The page reads **the latest pull** — not the rows
of the month on the picker — and never talks to Petpooja.

**The window it asks for.** `2026-03-04` (hardcoded — Petpooja's data starts
there) to **today**. So it is "everything since 4 March that is still
outstanding", **not** a month. It is a balance-sheet figure: what is owed right
now.

**How often.** Every night — cron `30 23 * * *` (05:00 IST), which GitHub
starts 4–5 hours late, so the snapshot lands around 09:30–10:00 IST. Each
night's pull **deletes and rewrites** that month's rows, so the current month's
figure is "as of this morning" and the page says so ("As of …").

**The "Check Petpooja for payments" button does NOT refresh it.** That button
pulls **group 9** (purchase invoices) only — the bills *you* owe. The money owed
*to you* is group 5 and has a button of its own.

**And on demand: the Cashflow page's "Check Petpooja for what's owed" button.**
It asks for **group 5** (`?group=5&finance=1`) — the Due Payment report and
nothing else — on the spot, and reads the figure again afterwards. It is
**not** a purchase refresh: a refresh names a window of purchases, and the sync
route refuses to run one beside any report that is not a purchase report, so
the request carries no `refresh=`. `finance=1` is required, because the
variable-pay figures and the pay periods are paused. The rules live in
`lib/receivablesRefresh.js`; the route is
`app/api/finance/sync/receivables/route.js`; only an administrator may press
it, and it only runs on the deployed site (Petpooja is reached from there).
See `memory/petpooja-purchase-refresh.md`.

**Two limits, both worth saying out loud:**

1. **Only November has a snapshot.** The table was created on 17 Nov 2026, and
   a month keeps only the last snapshot taken in it — so October and earlier show
   **nothing**. It cannot be reconstructed afterwards: the report always tells
   you what is outstanding *now*, never what was outstanding then. (The page no
   longer reads a month's rows at all — it reads the latest pull — so this
   limit only matters for looking back.)
2. **The report covers credit bills only.** Every one of the 12 open invoices
   matches an order in `customer_orders` whose payment type is **"Due
   Payment"**. The books hold **411 bills since 6 Mar 2026** that Petpooja's
   *sales* export labels "part unpaid" or "Due Payment" and that are **not** on
   the report — ₹9,92,109 of bill value. **None of those is money owed.** See
   below.

**"Part unpaid" in the sales export is a record of how the bill was taken, not
of what is still owed (checked 30 Nov 2026).** The Executive Sales Summary
records the payment mode as it stood **at the moment of sale**, and Petpooja
never updates it. A bill still carrying the label today is one that was
**paid** — otherwise it would be on the Due Payment Report.

The proof is in the arithmetic of the twelve bills that *are* on the report:
their bill value adds up to **₹67,210**, of which **₹62,190** is still owed —
so exactly **₹5,020 has been paid** (order `10757`, a ₹5,025 bill with ₹5
left). So `customer_orders.amount` is the **face value** of a bill (what was
paid plus what was not), not the balance.

**The real gap is seven bills.** These were recorded as due **in full** (nothing
received) and are still not on the report — ₹35,938 in total. What Petpooja's
own records say about each:

**Cancelled in Petpooja — nothing is owed, and nothing ever will be (₹28,598):**

- `Memo` V LOGIC INNOVATIONS PVT LTD, 29 Nov, ₹2,600 — **Cancelled**
- `Memo` SEASON 2 PEROORKKADA, 15 Oct, ₹2,200 — **Cancelled**
- `18467` ARCH GLOBAL SERVICES, 17 Sep, ₹9,998 — **Cancelled**
- `18530` ARCH GLOBAL SERVICES, 18 Sep, ₹8,775 — **Cancelled**
- `9727` FAVORITE CONSTRUCTIONS, 29 Jun, ₹5,025 — **Cancelled**

**Live bills, nothing received, but no open invoice balance (₹7,340):**

- `14529` SEASON 2 PEROORKKADA, 11 Aug, ₹6,190 — **Printed**
- `13857` MATHEW, 5 Aug, ₹1,150 — **Printed**

Only those two need a human eye. The report is an **invoice** report, and a
hand-entered sale with no invoice number ("Memo") never appears on it whatever
its payment state — so a Memo bill's absence proves nothing on its own. For
these two the sale records show nothing received, yet Petpooja's invoice
module shows no balance open, which means it was settled or written off.

**How a bill's real payment state is read (30 Nov 2026).** Two Petpooja
sources, both pulled read-only:

- **The Due Payment Report's own columns** are `Invoice No. | Date | Customer
  Name | Customer Phone | Settled By | Total | Received Amount | Remaining
  Amount`. **"Received Amount" is the money actually received** and "Remaining
  Amount" is what is still owed — so the report answers the question directly
  rather than by inference. The report's first row is a **Total** row
  (`Total | Received | Remaining`).

  **The report's data endpoint mislabels its last two columns** (measured
  10 Dec 2026). It answers `POST /custom_reports/get_data_query/1/65` with
  `fields` naming them **"Remaining Amount"** and **"Final Amount"** — one step
  out of place, while the values are where they belong: on a fresh invoice the
  second-to-last column holds `0.00` (nothing received yet) and the last holds
  the invoice's full value (still owed). Read as they stand, the report
  computes **₹0 owed** and writes that into the books — a quiet month with
  real money behind it. The names are put back to the page's before anything
  is read, and a report that holds invoices but says nothing is owed is
  **refused** rather than written (`scripts/petpooja-sync.mjs`,
  `fetchCustomReportData`).

  The endpoint's `fields` is also an **object** keyed by the column's
  position (`{"0": "Invoice No.", "1": "Date", ...}`), not a list — read as a
  list it comes back empty, and the pull dies with *"the report came back
  without its headings"*.
- **The All Orders export** carries the sale's **Status** (`Printed`,
  `Cancelled`) and one row per payment, with its method (`Due Payment`,
  `Unpaid`, `Cash`, `Card`, `UPI`…) and amount. **"Cancelled" is the answer
  for a dead bill** — that is what settled the five above.

**A figure that is "as of the last pull" can be hours out of date — and
out of date by lakhs.** On 30 Nov the last pull (09:58 IST) read ₹62,190. At
17:40 the same report read **₹3,98,310**, because in between GUIDEHOUSE
placed two orders (`26101` at 11:00 and `26102` at 11:05) worth **₹3,36,120**
— the same four items both times (Amuk Kool 180 Ml, Cake Pcs 30, Cookies Pcs
15, Mr.makhana Black Salt 21 Gm), both **"Due Payment"**, nothing received.
The site could not show them because the pull had already run.

**Reading a report without touching the books.** The engine can be pointed at
a stub database so the live books are unreachable:

```
SUPABASE_URL="http://127.0.0.1:<port>" SUPABASE_SERVICE_ROLE_KEY="stub" \
NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:<port>" \
SYNC_REPORTS="due_payment" SYNC_FINANCE_ONLY=1 node scripts/petpooja-sync.mjs
```

The stub answers every query with an empty result, so the report is really
pulled and the answer is written nowhere. `scripts/petpooja-config.json`
supplies the Petpooja login.

**A number that is exact about a narrower thing must say so.** The page should
not let "₹62,190 outstanding" be read as the whole of what is owed.

## A fixed cost with no standing cost of its own used to vanish

The code that works out which invoice belongs to which standing cost never read
the invoice's **id**, so every invoice looked like it had been claimed — and a
fixed invoice that matched no standing cost was quietly left out of the month's
costs. `lib/financeCosts.js` now reads the id, and there is a test for it.

Nothing changed in the books when this was fixed (the only unmatched fixed
invoice happened to be in a month where nothing matched at all, so it was
counted either way). It was a landmine, not a loss.

**One real double count is still in the books.** The Triads marketing bill of
5 Sep 2026 (₹15,000) is booked under the category **"Marketing"**, while the
standing cost is **"Digital Marketing Retainer"** — the same ₹15,000 a month,
booked under the right name in May and June. So September counts the marketing
twice: once as the invoice and once as the standing cost's expected amount.
The standing-cost list has no supplier column, so the invoice cannot be
matched to it automatically; the fix is for the bill's category to be
**"Digital Marketing Retainer"**.

## The figures are only as complete as the books

The standing costs (`fixed_costs`) are entered by hand and are now filled in —
seven of them. The petty cash ledger is still empty. So the profit shown
carries the standing costs at their **expected** amounts, not at their real
ones, because no invoice has been entered for them yet. The dashboard says so
on the page, and the standing-costs page marks each line **Expected amount
used** until its invoice arrives.

This is not a bug in the reporting; it is the cost of the invoices not being
in the books yet. See [[finance-salary-and-standing-costs]].

## The pages that exist now (20 Nov 2026)

| Page | What it answers |
|---|---|
| `/finance` | the six finance modules |
| `/finance/invoice-entry` | the one page a biller needs — **one form for every bill**, with the invoice attachable, and nothing else |
| `/finance/invoice-entry/petty` | the petty cash ledger — a float with a balance, so it is entered on its own page |
| `/finance/invoice-entry/bill`, `/finance/invoice-entry/expense` | old paths — they redirect to the one form |
| `/finance/costs` | revenue channels and the cost breakdown against the month's forecast |
| `/finance/bills` | what the restaurant owes its suppliers, bill by bill, grouped by supplier |
| `/finance/vendors` | the supplier list, with what is owed to each |
| `/finance/costs/fixed` | the standing monthly costs |
| `/finance/cash-record` | the month's cash movements **and** the money owed by customers |
| `/finance/pnl` | the statement |

**Bills** and **Suppliers** are the mirror image of the receivables: the bills
page is money owed *to* suppliers, the cash record page is money owed *by*
customers.

**Entry has its own area.** The three entry forms live under
`/finance/invoice-entry`, not under Costs & Expenses, so that a biller can be
given that one page and nothing else. The old paths (`/finance/costs/entry`,
`/finance/costs/new`, `/finance/costs/petty`) redirect there.

**Bills and Suppliers are not on Costs & Expenses** — one place for each, and
the Finance overview is it.

## The bill data speaks one language

`lib/expenseHelpers.js` is the single place that knows what an expense row
is. It exists because the manual entry form was broken in three ways at once
and nothing caught it:

- it sent `vendor_id`, a column the table has never had → `PGRST204`;
- it never sent `cost_type`, which the table requires → `23502`;
- it sent `""` where a date belongs → `22007`.

The form also called `/api/finance/expenses/[id]`, which did not exist, so
every Approve and Reject click was a 404. There is a route for one bill now.

Two spellings were normalised in the data (migration
`20261117150000_normalise_expense_vendor_and_payment_status.sql`):

- the supplier name — Petpooja writes it with a `[Supplier]` tag, sometimes
  missing, so the same supplier was two suppliers;
- the payment state — `Paid`, `Unpaid` and `due` were three spellings of two
  states, so a filter on it missed most of the bills.

**The supplier list is built from the bills** (`syncVendorList()` in the sync
engine), so a new supplier appears the morning after its first bill. The
bills are the truth about who the restaurant buys from.

**A bill is identified by (supplier, invoice number), compared without regard
to capitalisation**, and the existing bills are fetched by invoice number in
batches of 150. Looking them up by supplier name was wrong: the name is
written by a third party and can change its capitalisation or its tag between
one day and the next, and a bill would then be written twice.

## Where a bill's paid state comes from

**A bill from Petpooja is marked paid in Petpooja.** Its paid state is
Petpooja's to say, and the books read it from Petpooja's own purchase report.
The Bills page **does not offer a "Mark paid" button** for such a bill — it
shows **"From Petpooja"** instead — and the route refuses one with a `409`
that says why. See `memory/finance-invoice-sheet.md` for the other half: a
bill on the accountant's sheet *is* marked paid on this site, and the payment
is written into the sheet, which is then pulled into the books.

**How often Petpooja's paid state is found — two ways:**

1. **The twice-weekly purchase refresh** (`.github/workflows/petpooja-refresh.yml`,
   Monday and Thursday at 05:00 IST, `?refresh=90`) re-reads the **last 90
   days** of purchases and rewrites those bills with Petpooja's own payment
   column. It covers the whole calendar month and everything still
   outstanding behind it. The 90 days is the same window Petpooja itself
   allows a bill to be edited in. See `memory/petpooja-purchase-refresh.md`.
2. **The nightly run** also re-reads the purchase reports, but over the running
   **cycle** window (the 20th onwards) — so a bill dated inside the current
   cycle is checked every night. **This is a fact about the sync's window, not
   about the accounting month:** a bill dated the 3rd is a bill of that
   calendar month, and it is kept current by the refresh above.

**The limit, stated plainly:** a bill dated **more than 90 days ago** that is
paid now is **not picked up automatically**. It has to be corrected by hand.

**And on demand:** the Bills page has a **"Check Petpooja for payments"**
button, which forces the same 90-day refresh and tells you what it found — so
the list of what is outstanding can be brought up to date on the spot rather
than waiting for the next scheduled run. See
`memory/petpooja-purchase-refresh.md`.

## The dashboards say what is missing

`lib/financePosition.js` returns the **running position** (the money owed, by
customers and to suppliers, as of now) and a **readiness** list — each part of
the picture marked `ok`, `empty` or `pending`. The dashboard and the P&L both
show it.

This matters because a profit shown without its fixed costs is not a real
profit, and the page used to show a confident large number with no warning
that half the costs were simply not in the books yet.

Related: [[petpooja-hosted-sync]], [[database-access-and-migration-state]]
