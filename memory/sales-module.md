---
name: sales-module
description: "The Sales module rebuilt on the real books — the five pages, the gross figures, the counting rule for dishes, and the checks that hold every figure to the ledger."
metadata:
  node_type: memory
  type: project
  modified: 2026-12-10T06:15:00.000Z
---

# The Sales module

**The Sales module was dummy data — a day's takings of ₹2,84,500 that no bill had
ever come to, and a "92% employee productivity" that nothing was measured
against. It is now built on the order ledger**, and every figure it shows is
read from the real bills. Rebuilt on 10 December 2026.

## The five pages

| Page | What it answers |
|---|---|
| `/sales` | the landing page — five cards and this month's real figures |
| `/sales/trading` | day by day: how many orders, how much, which channel, with a running total down the side |
| `/sales/products` | what was ordered, and how many orders each dish was in |
| `/sales/channels` | where the money came in through — the counter against the three apps |
| `/sales/bulk` | the orders too big to be a retail bill, and which were taken on credit |
| `/sales/ceo` | the month, the week, today, and the month by month |

`/sales/analytics` **redirects** to `/sales/trading` — the old bookmarks still
work, and there is no second place for the same thing.

The code is `lib/sales.js` (the rules), `app/api/sales/route.js` (the reads),
`app/components/SalesRange.js` (the window control, shared by the pages that
take one) and the pages under `app/sales/`.

## The figures are gross

**The Sales pages show what the customer paid — tax and charges included.**
That is what the order ledger holds, bill for bill. The Finance pages show the
Executive Sales Summary, which is **net sales** — the same trade before the tax.

**They are never added together and never swapped, and a page that shows revenue
says which one it is.** This is the rule in *The revenue reconciliation*; the
CEO page is the one place both appear, side by side and labelled.

**Cancelled bills are left out**, the way the report leaves them out, so the
ledger and the report count the same trade.

## The window

Four of the pages can show a period: this month, last month, the last 90 days,
this year, all time, or a range of days of the owner's own.

**The window is the only thing a visitor's own words send**, and it is a pair of
whole dates or nothing — `isoDay()` accepts a date and refuses everything else,
so what reaches the SQL is a date and never a fragment of somebody's text. A
range with its ends the wrong way round is put the right way round; a range
with one end is that end on its own.

## The counting rule — orders, not lines

**The Products page counts the orders each dish was in.** The books write what
was ordered as a list — *"Chicken Burger, Lemon Iced Tea"* — and one order can
hold the same dish twice. **A dish written twice in one order is one order.**

Measured over the whole ledger: **1,468 dishes are written 1,669 ways**, and
**one order in 29,728 holds the same dish twice** — "Red  Crunch Pastry" and
"Red Crunch Pastry", 22 lines but **21 orders**. The first version of the query
counted the lines and said 22.

**One dish is one dish, however it is spelled** — the spaces are tidied and the
case is dropped, so "Bbq Chicken Pizza [7 Inches]" and "BBQ Chicken Pizza
[7 Inches]" are one dish, and the spelling shown is the one written most often.

**The rule lives in two places, and that is deliberate.** `lib/sales.js`
(`dishKey`) is the written rule; the counting query folds the same way inside
the database, because the count has to be of *distinct orders* and the orders
are too many to count in the page. So:

- the route **refuses to show a count when the two disagree** — a loud guard,
  not a silent wrong figure;
- `npm run test:sales` holds them to each other **over every dish the page
  shows**.

## What the books cannot say

**There is no revenue per dish.** An order carries the names of what was
ordered and the whole of the order's value; it does not carry a price for each
dish. The page counts the orders and says so on the page rather than implying a
figure it does not have.

To get revenue per dish, Petpooja's **item-sales report** would have to be
pulled in as well. The owner decided on 10 December 2026 to start with what the
books already hold, so that pull has not been done.

## Bulk

**The line is the owner's to move; it is ₹10,000 to begin with.** Only the
orders at or above it are listed, in date order with a running total down the
side.

**A bill taken on credit is marked, not counted as money owed.** Petpooja writes
the payment type as it stood at the moment of sale — "Due Payment", or "UPI ·
part unpaid" — and a bill that was part-paid has been paid since. **What is
owed is the Due Payment Report's own figure**, and that lives on the Finance
Cashflow page. See *The revenue reconciliation*.

Over the 90 days to 10 December 2026: **8 bills reached ₹10,000, worth
₹10,09,408, and 7 of them were taken on credit.**

## Channels

Two readings of the same trade: **by channel** (dine-in, pick-up, delivery) and
**by listing** (the counter against the three apps). A Swiggy order with no
brand on it — Petpooja wrote plain "Swiggy" for 98 orders in March and April
2026 — is counted as the marketplace and not against one of our pages.

The 90 days to 10 December 2026: **9,048 orders, ₹65,20,802.** The counter
brought in ₹42,87,260, Zomato ₹10,85,162, Swiggy — Atelier ₹6,77,750 and
Swiggy — Ambrosia ₹4,70,630.

## The CEO page

**Two revenue figures, each saying what it is.** The gross is the ledger's; the
net sales are the Executive Sales Summary's. They are the same trade seen two
ways, and they are never added together.

**The month is compared with the same days of the month before**, so the two
are like for like — the 31st of March against the 28th of February, not the 3rd.

**The month-by-month table says which window each net figure covers.** While a
month is still running, the report can be a day ahead of the ledger, because the
two are pulled separately — so the table carries the note rather than pretending
the two always cover the same days.

## The checks

`npm run test:sales` — `tests/sales-verify.mjs`.

**Nineteen checks**, and it is **read-only** — it changes nothing. The rules
are checked without a database; every figure is then read again from the
ledger **by a query written a different way**, and the two must agree to the
rupee. The dishes are counted a second time with an `EXISTS` per order rather
than a grouping, and the two counts must match.

It also holds the module to the rule that matters most: **a range that is not a
date is not a range** — a fragment of somebody's text is refused and the
window collapses to the good end.

## What the rebuild found and fixed

- **The Bulk page's default line never applied.** `Number(null)` is **zero**, so
  the line the owner never moved read ₹0 and the page quietly listed the 100
  biggest orders instead of the bills over ₹10,000. The empty case is now
  spelled out.
- **The Products page counted lines, not orders** — 22 lines for a dish that
  was in 21 orders.
- **The old CEO page carried a net figure for the month before** whose window
  (the whole month) did not match the gross beside it (the same days). It was
  never shown, and it is gone.
- **`sales_data` and `sales_kpis` hold 0 rows and are referenced nowhere.** They
  are the abandoned skeleton of the old module. `customer_orders` is the ledger.
