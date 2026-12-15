# The Day Closing

**The outlet closes the day in Petpooja, and this module reads that closing back.** It is not a second
closing done in the ERP — the page the employee already closes on *is* the record.

## What Petpooja's Day End Summary actually says

The closing screen is at `https://billing.petpooja.com/orders/day_end_summary/`, and it is read two
ways, because it is two pages:

- **the listing** — `POST https://billing.petpooja.com/orders/dayendsummary/` with
  `data[DayEnd][startdate]`, `data[DayEnd][enddate]` (written as `15 Nov 2026`),
  `data[DayEnd][biller_user]`, `data[restaurant_id]=428501` and `data[current_page_url]`. It answers
  with an **HTML fragment**, not JSON. Each `<td>` carries the column it belongs to in a `data-title`
  attribute, so the reader asks for the column it wants rather than counting columns from the left:
  `Day start by`, `Day start on`, `Day start balance`, `Day end by`, `Day end on`, `Invoice Range`,
  `Expected Cash`, `Actual Cash`, `Expected Card`, `Actual Card`, `Action`. Petpooja's own number for
  the day is in the action cell (`day_end_detail(&quot;12127624&quot;)`).
- **the day's detail** — `GET https://billing.petpooja.com/orders/day_end_summary_detail/<id>/428501/?fancybox=true`.
  This is **where the UPI is**: the listing has no UPI column at all, and the detail carries
  `Final Upi Total`.

The detail's labelled figures are read out of `<span class="font-weight-600">Label:</span>`, and its
sections are `Success Orders`, `Cancelled Orders`, `Complimentary Orders`, `Sales Return Orders`,
`Online Orders`, `Order Payment Detail`, `Payment Information` and `Denomination`. The grand total is
a **row of the payment table**, not one of the labelled figures.

### The listing is paginated, and it does not matter

Petpooja's list pages at a fixed size and says so in one line — *"Showing 1 to 6 of 6 records"*. **When
the two numbers at the ends differ, that window did not fit on one page.** The pull asks for **a week
at a time**, so a week's closings fit on one page; if a week still overflows, that week is asked for a
day at a time instead. The pull therefore never has to know how the pagination works.

### The detail is read only for days the books do not have

A closed day never changes, so its detail is read once. A day whose UPI is still empty is a day whose
detail was never read — so it is read again, which makes the pull self-healing after a failure.

## The three tenders, and the gap

The gap is **expected minus counted**. A positive gap means the drawer was short.

| Tender | The system says | Counted | Where the counted figure comes from |
| --- | --- | --- | --- |
| Cash | `Expected Cash` | `Actual Cash` | Petpooja's closing screen |
| Card | `Expected Card` | `Actual Card` | Petpooja's closing screen |
| UPI | `Final Upi Total` | **the owner's own figure** | nobody — only he knows it |

**The actual UPI is the one figure the system cannot give.** It is entered on the day's own page
(`/finance/day-closing/<date>/upi`) and the pull never touches it. Until it is in, the day's UPI gap is
unknown and the day **waits** rather than showing a wrong number.

## The owner complimentary bills

**A bill the owner gives away closes under Cash in Petpooja.** The system says cash came in and the
drawer never had it, so the day looks short by exactly that amount. The bills are registered one by one
(`/finance/day-closing/complimentary`) — bill number, day, amount, and the signed copy in a Drive
folder of its own, `Atelier - Owner complimentary bills`, named after the bill. The day's total is the
sum of the bills dated on it.

**The gross gap is never netted away silently.** The gross gap, the owner's line and the gap that is
left over are three separate numbers and all three are shown — because a day that looks tidy only
because the money was quietly written off is not a tidy day, it is an unexplained one.

## The flag, and the thread

The owner's rule: *"The day in Petpooja will close. For our app, let's also close, but keep them
flagged — the ones that still require notes or reasons."* So a day is closed the moment Petpooja
closes it, and it stays **flagged** while a gap nobody has accounted for is left on it.

A day stands in three ways:

- **flagged** — a gap is left over that nobody has said why
- **waiting** — a figure is still to come (the actual UPI)
- **closed** — everything is in and every gap is accounted for

The thread on a day is `day_closing_notes`, and it has two kinds: a **note** (what somebody saw) and a
**correction** (how much of the gap it accounts for, and for which tender — `cash`, `card` or `upi`).
A correction that moves a number must say which number, so the database refuses one without a tender
and an amount.

## Two closings can fall on the same date

The outlet was closing twice a day for a few days while the habit was being learned — there are **two
closings dated 11 December 2026**, and one of them ends at **00:30**, which is a day that ended on the
11th to the outlet and on the 10th in Greenwich. So:

- the closing is keyed by **Petpooja's own number for the day**, not by the date
- the date is read off Petpooja's wall clock as it is written — **the outlet's own date**, IST
- the instant is converted: 22:58 in the outlet is 17:28 UTC

## Where the rules live

`lib/dayClosing.js` — the reader, the arithmetic and the flag, away from the pages and the routes, so
that the page, the route and the checks cannot disagree about what a day is saying.

`lib/dayClosingRefresh.js` — the "Read Petpooja now" button: the same request the nightly makes, for
group 15 and nothing else, with `finance=1` and **no** `refresh=` (a refresh names a window of
purchases, and the sync route refuses one beside any report that is not a purchase report).

## The permissions

- `view_day_closing` / `record_day_closing` — the days, and the power to write on them.
  `record_day_closing` **carries** `view_day_closing`, so somebody given the power can read the day.
- `view_owner_complimentary` / `manage_owner_complimentary` — the owner's own bills and their copies.

Both are in the finance manager's preset. The billers are given `record_day_closing` by the owner, a
tick at a time, from the access matrix — the default is off, because writing on a day is not a thing
to hand out by accident.

## What is on the books

Six closings, read on 15 December 2026: 9 and 11–14 December 2026. The cash gaps were ₹0, ₹6,005,
₹4,382, ₹100, ₹11,291 and ₹770. The card matched on every one of them — **the card never varies, and
the cash is the tender that does.**

## The nightly

The pull is report **group 15**, and the nightly workflow calls each group on its own. The day closing
is a finance figure, so it is read with `finance=1` and it never touches the variable-pay metrics or
the pay periods.
