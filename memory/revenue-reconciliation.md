---
name: revenue-reconciliation
description: "Every revenue figure the books publish, where each one comes from, and the one rule that reconciles them — the Executive Summary is net sales, the order ledger is gross, and the difference is the tax and the charges."
metadata:
  node_type: memory
  type: project
  modified: 2026-12-08T17:15:00.000Z
---

# The revenue reconciliation

**There are two revenue numbers for the same business, they are both correct,
and they answer different questions.** Reconciled on 8 December 2026 against the
live books: ten calendar months, 29,650 orders in the ledger (184 of them
cancelled).

| What | Figure (Mar–Dec 2026) | Asked |
|---|---|---|
| **Finance** — `finance_monthly_revenue` | **₹1,74,12,010** (net sales) | *what did we earn?* |
| **Customers** — `customer_orders` | **₹1,82,83,071** (the gross bills) | *what did customers pay us?* |
| The difference | **₹8,71,061 — 5.00%** | the tax and the charges |

**They are not allowed to be added together, and a page that shows one must
say which one it is.** This note is the reconciliation: what each source is,
where it is published, the rule that connects them, and the month that was
wrong and why.

**November 2026 was wrong and has been put right.** It was pulled at ten in the
morning on its last day and written down as a complete month, so the month's
evening trade — ₹3,36,120 of it, on credit to one customer — was never in the
books. It now reads **₹22,10,327.55** against the **₹18,29,234.62** that was
there before, and it agrees with the order ledger to the rupee.

**December 2026 was caught up on the same day.** The order ledger had been
frozen on 7 December, so the two books did not cover the same week. The order
pull was repaired and 163 missing orders were brought in; December now agrees
with the report **to the rupee** — 774 orders and ₹10,87,062 on both sides.
See *The order ledger was behind* below.

## The sources, and where each one is read

| Source | Table | Read by | Question it answers |
|---|---|---|---|
| **Executive Sales Summary** | `finance_monthly_revenue` | Finance overview, Costs & Expenses, P&L, Cashflow, the forecast (`lib/financeRange.js`, `lib/financeForecast.js`, `app/api/finance/*`) | what did we **earn**? |
| **The order ledger** | `customer_orders` | The Customer section (`app/api/customers/route.js`), and nothing in Finance | what did customers **pay**? |
| **The customer roll-up** | `customers.total_spend` | Customers overview and list | what is each **person** worth? |
| **Money owed** | `finance_receivables` | Cashflow, the Finance landing | what is still **outstanding**? |
| Pay-cycle revenue | `variable_metric_inputs` | Variable pay — **paused**, and it must not be touched | what did the 20th–19th cycle make? |
| Marketing spend | `marketing_spend` | Marketing | recruitment ad spend — **0 rows** |

**`sales_data` and `sales_kpis` are not sources.** They were created in
`20261008100000_add_operations_and_sales_modules.sql`, hold **0 rows**, and are
**referenced nowhere in the codebase**. They are the abandoned skeleton of the
Sales module. Do not build on them — `customer_orders` is the ledger.

## The rule

**The Executive Summary holds three numbers for each channel: how many orders,
the `Total (₹)` (the gross bill) and the `Net Sales (₹)`. The order ledger
holds the gross bill, bill for bill.** So the reconciliation is exact, and it
is checked on every pull:

| | Executive Summary | Order ledger |
|---|---|---|
| how many | `Count` | the non-cancelled orders of the month |
| how much | `Total (₹)` | the gross of the non-cancelled bills |

Measured on November 2026: **3,215 orders and ₹23,12,602 — both to the rupee.**

**And that agreement is the answer to the platform's larger figure.** Zomato's
and Swiggy's own settlement statements say they sold ₹49,58,002 over April to
October; our order ledger says ₹45,37,730. The Executive Summary's delivery
channel, grossed back up and with the restaurant's own delivery orders taken
out, **agrees with our ledger to within ₹353–₹2,678 a month** — so **our
revenue is not short**, and the platform's "sales" column carries about ₹18
an order more than the outlet's own bill (most likely the customer's delivery
fee). See [the platform's settlement statement](platform-settlements.md).

### What the report's own arithmetic says

The report's Success Orders section for November 2026 reads:

```
Sub Total   ₹ 2,313,200.66    Delivery Charge  ₹ 650.00
Discount    ₹   102,873.11    Service Charge  ₹ 8,485.00
CGST@2.5    ₹    46,552.66    SGST@2.5        ₹    46,552.66
Round Off   ₹        34.13    Waived off      ₹        0.00
Grand Total ₹ 2,312,602.00    Net Sales       ₹ 2,210,327.55
```

So:

- **Net Sales = Sub Total − Discount** — what the business earned, before the
  charges and the tax. **This is the figure the Finance pages show**, and it
  is the right one for a profit and loss statement: GST is not income, it is
  collected for the government, and a discount is not a sale.
- **Grand Total = Net Sales + the charges + the tax + the round-off** — what
  the customer actually paid. **This is what the order ledger holds.** The
  delivery and service charges are **added to** the bill, they are not taken
  off it: on November 2026, ₹22,10,327.55 + ₹9,135 of charges + ₹93,105.32
  of tax + ₹34.13 of round-off is **₹23,12,602.00** — to the rupee.

The tax is **CGST@2.5 + SGST@2.5**, so 5% in all.

**The gross-up is therefore not a flat 5%.** Measured on November 2026 it ran
from **1.041 on delivery** to **1.055 on pick-up** — the channels differ in
the delivery and service charges they carry and in the discounts they take.
Across the nine complete months it ran from **1.041 (March) to 1.057 (July)**,
and **December 2026 came out at 1.022** — a month whose pick-up bills were
large enough to pull the whole month below the flat 5%.

An earlier version of this note claimed a flat `÷ 1.05`; that was an
approximation that fitted the months on record, and it is wrong. The exact
rule is the two columns above, and the only honest way to compare two months
is to compare the report's own gross with the ledger — which is what the pull
does before it writes anything.

### Cancelled orders are excluded

The report counts the successful orders. The proof is March: the **"Food Pkt
90" order of ₹56,247 on 18 March is `Cancelled`**, and taking it out moves
March's pick-up residual from **16.12% to 0.22%** and March's delivery from
8.08% to 0.05%.

The order ledger **keeps cancelled orders** — 179 of them, ₹1,61,379. That is
deliberate (a cancelled bill is still evidence), but it means the ledger's
gross has to be compared with the report's on the **non-cancelled** bills.

## How the report is read

**The report is read from its own endpoint, not from its export.**

The page builds the report by posting the search form to
`reports/executive_sales_summary_ajax/<restaurant>` and putting the answer
into the page. That answer carries every section of the report — the one we
want included:

```
Order Type | Count | Total (₹) | Net Sales (₹)
Delivery   | 1,501 | ...      | ...
Dine In    |   918 | ...      | ...
Pick Up    |   796 | ...      | ...
```

**The export stopped working.** The Export menu holds one item, called
**"Export All"**, and the link carries `ext_disabled` until a report has been
built for the range. The code hunted for an "Excel" or a "CSV" option, which
that menu has never had — so nothing was ever clicked, the download never
came, and **the calendar-month revenue quietly stopped being refreshed**
(the December figure was frozen at 7 December 2026).

Posting to the endpoint is also **safer**: the window is written in the
request rather than typed into a field, and the answer says how many orders
it holds.

### The orders are read the same way

**The order ledger is read from Petpooja's export endpoint too, not from a
download:**

```
POST /orders/report_export_csv/all
```

— the page's own `order_search` form, with the date range written in and
`export_click=1`. The answer is the spreadsheet of every bill in the range,
and it is the same request `tasks/spec-customer-section.md` describes. The
code had drifted to clicking the "Export All" link and waiting for the
browser's download, and that stopped working: see *The order ledger was
behind* below.

### The pull is checked against the ledger before it is written

**A report that does not agree with the order ledger is not written.** A
report for the wrong window — a day instead of a month, or a month that had
not ended — would put a wrong number on every finance page, and a month with
no figure is shown as missing, which is honest.

- **A month that has ended** must match the ledger **exactly** — the same
  number of orders and the same gross.
- **A month that is still running** may only be **ahead** of the ledger, never
  behind: the ledger is a snapshot taken when the orders were last pulled and
  the report is read now, so the report carries the trade the ledger has not
  caught up with. A report that trails the ledger is a report for the wrong
  window.

## The month that was wrong, and why

### November 2026 — pulled at 10:00 AM on the last day

**November's figure was pulled at 10:00 AM IST on 30 November — the day the
month ended — and was written down as a complete month.** `synced_at` was
`2026-11-30T04:28:58Z`, `window_end` was `2026-11-30`, `is_complete` was
`true`.

The back half of the 30th was never in that pull, and that is where the
month's two biggest orders landed:

| Order | Date | Amount | Payment | Who |
|---|---|---|---|---|
| 26102 | 30 Nov | **₹2,74,080** | Due Payment | GUIDEHOUSE INDIA PRIVATE LIM |
| 26101 | 30 Nov | **₹62,040** | Due Payment | GUIDEHOUSE INDIA PRIVATE LIM |
| 24676 | 17 Nov | **₹27,203** | NEFT, part unpaid | — |

**The same moment took the money-owed snapshot**, so the November receivables
missed both GUIDEHOUSE invoices as well.

**Why it happened.** `petpoojaMonthWindow()` (`lib/financePeriod.js`) sets
`through = today < end ? today : end`, so **on the last day of the month
`through` equals the last day**, and the sync then computed
`is_complete = through >= end` — **true, on a day that is not over.**
A month was frozen on its final morning.

**The fix.** The question is not "have I reached the last day" but **"has the
last day gone"**. `monthHasEnded()` (`lib/financePeriod.js`) asks that, and
`is_complete` is now that answer. The run before a month ends leaves it
marked incomplete, and the run after ends finalises it.

**And the guard heals it.** The sync used to re-pull a month only when its
`is_complete` flag was false — so a month marked complete by the old rule was
never pulled again. It now checks the pull's own timestamp against the last
moment of the month, and a month that was not pulled after it ended is pulled
again.

**November was pulled again on 8 December 2026 and now reads:**

| | Before | After |
|---|---|---|
| Dine In | 7,03,859.99 | **7,20,018.53** |
| Pick Up | 3,17,477.30 | **3,25,384.93** |
| Delivery | 8,07,897.33 | **11,64,924.09** |
| **Total** | **18,29,234.62** | **22,10,327.55** |

**The month was short by ₹3,81,092.93**, and the check against the ledger
agreed to the rupee: **3,215 orders, ₹23,12,602 against ₹23,12,602.**

### March 2026 dine-in — settled

March's dine-in was **2.13%** out of the `× 1.05` approximation, and it was the
only one of the thirty month-and-channel cells that was not inside 1.6%. The
ledger held **₹7,38,524** of dine-in gross (991 orders) where the implied gross
was **₹7,54,612**.

**It was never wrong.** Re-read on 8 December 2026 against the report's own
figures, **March matches to the rupee: 2,659 orders and ₹16,37,188 on both
sides** — and the month was written down again with the very same numbers it
already had, so no published figure moved.

So the 2.13% was **the ruler's error, not the ledger's**. The flat `× 1.05`
over-predicts March's total by ₹14,730 (0.9%) because the gross-up is not
flat, and it puts the error on one channel rather than spreading it. December
had already shown how far the approximation can be out — 1.022 for the whole
month.

**Nothing is left open in the reconciliation.** The report's gross, the
ledger's gross, the order count, the money owed and the completeness rule all
agree, and the check below holds them to it.

## The order ledger was behind

**The ledger's last order was 26,797 on 7 December 2026 — ₹200.** The
Executive Summary for 1–8 December carried invoices up to 26,960, so **163
orders** — most of 7 December and all of 8 December — were missing, and about
₹7 lakh of trade with them.

| December 2026, before | Figure |
|---|---|
| Ledger, 1–7 Dec | 616 orders, ₹4,04,917 |
| Report, 1–8 Dec | ₹10,61,475 of net sales |

**Why the pull stopped.** The order pull pressed the page's own search and then
the **"Export All"** link in the Export menu, and waited for the browser's
download. Two things broke it:

1. the menu is opened by a button the code hunted for by the word "Export",
   and Petpooja's markup no longer offers one — so the menu stayed shut and
   the link could not be clicked at all (*"Element is not visible"*);
2. when the menu was forced open, the click produced **no download at all**,
   and the pull died with *"The orders export did not arrive"*.

**The fix: the export is posted to Petpooja's own endpoint and the file comes
back in the answer.**

```
POST /orders/report_export_csv/all
```

— the page's own `order_search` form, with the date range written in and
`export_click=1`. This is what `tasks/spec-customer-section.md` has always
said the orders pull should do; the code had drifted to clicking the link.

The pull of 8 December 2026 brought **163 orders** back, and December now
agrees with the report **to the rupee**: **774 orders and ₹10,87,062 on both
sides** (the ledger holds 779 rows for the month, five of them cancelled bills,
which the report leaves out).

**The money owed had the same breakage, and it is repaired.** The Due Payment
Report is read through `fetchCustomReport()`, which waits for a download from
an "Excel" button — and that download no longer comes. It is now read from the
report's **own data endpoint** instead:

```
POST /custom_reports/get_data_query/1/65
```

— the page's filter, with the date range written into the request. Two things
were wrong with the old way of reading it, and both were true on 8 December
2026: the download never came, **and** the date range typed into the page's
fields never reached the report — the page rebuilt it for the day it was
opened, so the report covered one day instead of the whole range.

The pull of 8 December 2026 read **16 invoices** where the frozen snapshot had
14, and the money owed is now **₹10,06,135** — the two new invoices being
FORYN VENTURES LLP's ₹5,77,525 of 8 December and SEASON 2 PEROORKKADA's
₹5,975 of 7 December.

**The purchase invoices and the purchase returns were not affected** — they are
read from the inventory pages, and they were pulled on 8 December at 18:00 as
usual.

## The money owed is not a figure you can work out

**`payment_type` is a flag on the order, not an amount owed.** An order marked
`UPI · part unpaid` carries the **whole** order amount in `amount`, not the
unpaid part.

| | |
|---|---|
| Ledger, orders flagged Due **or** part-unpaid | 445 orders, **₹14,56,484** |
| Ledger, orders flagged `Due Payment` only | 12 orders, **₹4,22,443** |
| **Due Payment Report** (the Dec snapshot, 8 December 2026) | 16 invoices, **₹10,06,135** |

The Due Payment Report and the ledger's `Due Payment` orders **agree to ₹192**,
and the report carries two invoices the ledger does not flag. So:

- **₹10,06,135 is what is owed** — the Due Payment Report is the truth.
- **₹14,56,484 is wrong** and must never be published as "money owed". It is
  the gross value of every order that was ever part-paid, most of it since paid.

**Receivables are a balance and carry forward.** They are never scoped to a
month.

## Which number belongs on which page

**The Executive Summary figure is the right one for a profit and loss
statement.** GST is not income — it is collected on behalf of the government —
so net sales is what the business earned, and the forecast, the margin and the
cost ratios are all built on it. **That is not a bug and should not be
"fixed".**

**The ledger's gross is the right one for a Sales page**, because a Sales page
answers *what did we sell, for how much, through which channel* — and the gross
is the money that came in. **A Sales page must label it as gross** and must
never add it to, or subtract it from, anything in Finance.

## The checks

`npm run test:revenue` — `tests/revenue-reconciliation-verify.mjs`.

It reads the live books and asserts that the rule above still holds for every
month and channel, and it holds the "a month is marked complete only after it
has ended" rule to the same list the sync uses. **It is read-only** — it
changes nothing.

**There is no list of known-bad months.** November 2026 was on one and it was
taken off when the month was put right, in the same commit — the test is
meant to make the change visible.

The running month is judged by its own rule: the report is read now and the
ledger is a snapshot, so **the report may lead the ledger — but only by a day
or two of trade**. A ledger that is days behind is a broken pull, and the
missing trade would then exist in only one place: the report.
