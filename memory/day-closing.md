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

### The reading was checked against Petpooja's own words (15 December 2026)

The owner's question: *"I just want you to be 100% sure you're reading the right figures for each of
them so we're not accidentally flagging something that's not there."* It was checked three ways, and
all three agree:

- **Petpooja's own documentation** says the same thing the reader reads. *"Expected cash is the float
  plus whatever the shift took in cash, and the counted line is what both billers agree is there"*;
  *"Reconcile the cash… remove the opening float and any cash expenses paid out, and compare what is
  left to the POS cash figure"*; *"Check card and UPI. Match the report's card and UPI totals to the
  EDC batch and the UPI account"*. Their glossary names the figure the same way: *"Cash position |
  Drawer expected versus counted, over or short"*.
- **The chain is unbroken.** Each day's `Final Total` is the next day's `Previous day closing balance
  in Drawer` — day 6 final 5,000 → day 5 opening 5,000 → 6,120 → 7,890 → 16,975 → 12,892 → 8,820. So
  **`Actual Cash` is the cash counted at the end of the day**, not a running balance.
- **The figures agree with each other.** `Expected Remaining Total = Cash Balance in Drawer + Total
  Cash + Total Other Cash − Previous Day Advance Cash Amount`, on all six days. And the listing's
  `Expected Cash` / `Actual Cash` / `Expected Card` / `Actual Card` matched the detail's
  `Expected Remaining Total` / `Final Total` / `Final Card Total` exactly, on all six days.

So: **`Expected Cash` is what the drawer should hold**, **`Actual Cash` is what was counted**,
**`Expected Card` is the system's card total**, **`Actual Card` is the card total the employee typed**,
and **the system's UPI is the detail's `Final Upi Total`** — the listing has no UPI column at all.

### "Extra Cash" is counted too

Petpooja's own denomination table carries a row called **"Extra Cash"** on some days — cash counted
beyond the notes, with no denomination and no quantity of its own, just the amount (`["Extra Cash",
"", "342"]`). **The reader used to drop that row**, because it skipped any row whose first cell was not
a number — so the notes on 13 December 2026 were understated by ₹342. It is kept now, and the notes
come to exactly what was counted on every day that has them (13 Dec: 3,050 + 9,500 + 342 = 12,892).

### The listing is paginated, and it does not matter

Petpooja's list pages at a fixed size and says so in one line — *"Showing 1 to 6 of 6 records"*. **When
the two numbers at the ends differ, that window did not fit on one page.** The pull asks for **a week
at a time**, so a week's closings fit on one page; if a week still overflows, that week is asked for a
day at a time instead. The pull therefore never has to know how the pagination works.

### The detail is read only for days the books do not have

A closed day never changes, so its detail is read once. A day whose UPI is still empty is a day whose
detail was never read — so it is read again, which makes the pull self-healing after a failure.

## The three tenders, and the variance

**The variance is counted minus expected, so a short is a negative number.** The owner asked for it
this way on 15 December 2026: *"if it's a cash short (when actual cash is less than expected, show it
with a negative)"*.

| Tender | The system says | Counted | Where the counted figure comes from |
| --- | --- | --- | --- |
| Cash | `Expected Cash` | `Actual Cash` | Petpooja's closing screen |
| Card | `Expected Card` | `Actual Card` | the cashier at day end — or the card machines, if they have been checked |
| UPI | `Final Upi Total` | **the owner's own figure** | nobody — only he knows it — or the card machines, if they have been checked |

**The actual UPI is the one figure the system cannot give.** It is entered on the day's own page
(`/finance/day-closing/<date>/upi`) **and from the summary view itself** — the dash in the UPI
variance column is a button. Until it is in, the day's UPI variance is unknown and the day **waits**
rather than showing a wrong number. Once it is entered, **only an administrator may change it**.

## The two card machines

The counter has **two EDC machines**, and each of them takes card (debit and credit) and UPI and keeps
its own list of the payments it took. **That list is the only place the money that really came in by
card or UPI is written down** — Petpooja has no UPI column at all, and the card total in Petpooja is
what the cashier *typed* at day end.

The owner's instruction (17 December 2026): *"The total of Card from machine 1 and 2 will attribute to
actual card and total of UPI from machine 1 and 2 to UPI. Card will already be populated by the cashier
at day end so just verify and flag if there is a mismatch."*

So a **check** — the button **"Check the card machines"** on the day's own page — does this:

| | What it is | Where it comes from |
| --- | --- | --- |
| the actual card | the money that came in on card | both machines, added up |
| the actual UPI | the money that came in by UPI | both machines, added up |
| the cashier's figure | what was typed at day end | kept beside them, and compared |

**A difference is a difference.** The cashier's figure is **kept** — the first check holds it, so
pressing the button twice does not lose it — and when the two do not agree the difference is **written
into the day's thread** and shown on the page. The machines' figure is the one that becomes the day's
actual card, because that is the money that came in.

**Only the payments that went through are counted.** A declined or a failed payment never happened, a
voided one was taken back, and a refunded one came out again. **Money taken some other way — a prepaid
wallet — is counted on its own and reported**, never folded into the card or the UPI, so a figure is
never quietly short of the money.

**A day is its trading day**, and the trading runs to four in the morning — the books' own rule, so the
machines and Petpooja are talking about the same day. A payment at half past two in the morning on the
16th is the tail of the night of the 15th.

**The rules live in `lib/edcMachines.js`** (what counts as card, what counts as UPI, what counts as
money, which day a payment belongs to, and the comparison), and the reading lives in `lib/edcClient.js`
(the machines' own API — the same report the portal exports). The writing lives in `lib/edcCheck.js`, so
the site and the office machine write the books in exactly the same way. The route is
`app/api/finance/day-closing/edc/route.js`, the check rows are in **`day_closing_edc_checks`**, and the
power is **`check_edc_machines`**. `npm run test:edc` — 14 checks.

### Where the reading happens — and why

**The machines are only reachable from India.** Their API does not answer from the region the hosted site
runs in: the connection times out before it begins (`UND_ERR_CONNECT_TIMEOUT`). The same thing happens
in the other direction with Petpooja, which is why the nightly pull runs on a computer and not in the
cloud.

So the reading happens on **the office machine** — the one that already runs the nightly pull:

- **`scripts/edc-check.mjs`** — reads the machines and writes the books. Run it by hand
  (`node scripts/edc-check.mjs --date 2026-12-16`), or let the job below do it.
- **`com.atelier.edc-check`** — a **launchd job that runs every minute** (installed by
  `bash scripts/setup-nightly-sync.sh`, the same script that installs the nightly pull). It answers
  whatever was asked for on the site, and it reads the days that have been closed and have no check yet,
  so the figures arrive by themselves.
- **On the site**, the button **"Check the card machines"** asks for the check when the site cannot reach
  the machines, and the request is left in **`day_closing_edc_requests`** for the office machine to
  answer. The page says that it is waiting, and refreshes when the answer lands. **Where the machines
  can be reached — on the office machine itself, or on a developer's computer — the check is done there
  and then.**

**A day is left alone until it is asked for.** The daily job reads the last three days; a day closed
long ago keeps the figures it had, until somebody asks for it again.

**What the first read of the machines said (17 December 2026):**

- **14 December** — card ₹13,525, which is what the cashier entered; UPI ₹21,089, which is the figure
  the owner had already written down by hand. The two agree.
- **15 December** — the machines took **₹13,705** on card and the cashier entered **₹12,225**: **₹1,480
  apart**, and the ₹1,480 is a debit card payment at 22:13 that evening. The day said the card was
  ₹1,240 short; the money says it was ₹240 over. **The cashier's number was the wrong one.**
- **16 December** — card ₹24,920, which is what the cashier entered; UPI **₹44,298** against Petpooja's
  **₹41,398**, so **₹2,900 came in by UPI that Petpooja did not record.**

## The summary view

The owner's shape (15 December 2026): *"the summary view looks like it's mainly focused on cash. All 3
pay an equal role. Instead of showing only cash as a full break up, in the summary view, can we just
show Date (with day eg. Mon/Sun), Opened time, Closed time, Cash variance, Card variance, UPI
variance, Stands."*

So the summary carries **the variance of each tender and nothing else** — the expected and the counted
are on the day's own page. The UPI variance is a **dash until the actual UPI is entered**, and `₹0.00`
once it is entered and the two agree.

## The owner complimentary bills

**A bill the owner gives away closes under Cash in Petpooja.** The system says cash came in and the
drawer never had it, so the day looks short by exactly that amount. The bills are registered one by one
(`/finance/day-closing/complimentary`) — bill number, day, amount, and the signed copy in a Drive
folder of its own, `Atelier - Owner complimentary bills`, named after the bill. The day's total is the
sum of the bills dated on it.

**The owner's bills explain a short, and only a short.** A bill given away pushes the cash towards a
short; it can never explain a drawer that was over, so on a day the cash is over the owner's bills
explain nothing.

**The variance is never netted away silently.** The gross variance, what explains it and the variance
left over are three separate numbers and all three are shown — because a day that looks tidy only
because the money was quietly written off is not a tidy day, it is an unexplained one.

## The flag, and the thread

The owner's rule: *"The day in Petpooja will close. For our app, let's also close, but keep them
flagged — the ones that still require notes or reasons."* So a day is closed the moment Petpooja
closes it, and it stays **flagged** while a variance nobody has accounted for is left on it.

A day stands in four ways:

- **flagged** — a variance is left over that nobody has said why
- **waiting** — a figure is still to come (the actual UPI)
- **closed** — everything is in and every variance is accounted for
- **admin verified** — a super administrator has looked at it and lifted the flag

**The flag can be lifted.** *"give the super admin the option to lift the flag. We can mark that status
as Admin verified."* **It changes no number** — the gross variance, what explains it and what is left
over are all still there, because a day that is verified and still says the drawer is short is a day
somebody should be able to read the reason for. The mark is four columns on the closing
(`verified_at`, `verified_by`, `verified_by_name`, `verified_note`) and it can be taken away again.

**A variance can be reduced by hand.** *"if an employee provides a good reason (a bill entered in
error or something) and I want to manually adjust so the variance can be reduced since it's a
reasonable reason, give me, as an admin, option to manually adjust each variance. But also add a save
button to ensure something is not corrected accidentally."* So the administrator's own figure is a row
on the day — **one row per closing and tender** (`day_closing_adjustments`), with the reason kept
beside it — and **nothing is written until the page's Save button is pressed**. An empty figure takes
the adjustment away again.

**An explanation reduces the variance; it never turns it round.** A day short by ₹770 with ₹500
explained is still short by ₹270 — it does not become a day that was over by ₹270.

The thread on a day is `day_closing_notes`, and it has two kinds: a **note** (what somebody saw) and a
**correction** (how much of the variance it accounts for, and for which tender — `cash`, `card` or `upi`).
A correction that moves a number must say which number, so the database refuses one without a tender
and an amount.

## The day a closing belongs to is the trading day

**The trading day runs to four in the morning.** The till is closed somewhere between ten at night and two
in the morning — the owner's words — so **a close that lands after midnight is still the previous day's
trading**, and the row carries that date.

He asked the question on 15 December 2026: *"an outlet is closed anytime between 10pm and 2am depending on
how late the operations for the day go. But the issue is if a day end is completed post 12am, it will
show up as day end on the next day."*

**The bills settle it.** The closing that ended at 00:30 on 11 December 2026 covers bills 27039–27136 —
**all ninety-eight of them are dated the 10th**. The closing that ended at 23:06 that same evening covers
a hundred and fourteen bills, **all dated the 11th**. The same holds for every other night: all the bills
inside a closing carry that closing's trading day.

So before the rule, the trading of the 10th was filed under the 11th, and **two rows carried the same
date** — the two closings of the 10th and the 11th both showed as the 11th. It also meant the **owner's
own complimentary bills, which are dated by the bill, could not come off the cash of the closing that
covered them.** The rule is `tradingDayFor()` in `lib/dayClosing.js`, with the cut-off as
`TRADING_DAY_CUTOFF_HOUR`.

The six days now read **9, 10, 11, 12, 13 and 14 December 2026** — one closing per night, each date
matching the bills it covers and the sales of that day in the sales module.

## Two closings can still fall on the same date

The outlet was closing twice a day for a few days while the habit was being learned, so **more than one
closing can fall on a date** — and the closing is keyed by **Petpooja's own number for the day**, not by
the date. The date is read off Petpooja's wall clock as it is written — **the outlet's own date**, IST —
and the instant is converted: 22:58 in the outlet is 17:28 UTC.

## Where the rules live

`lib/dayClosing.js` — the reader, the arithmetic and the flag, away from the pages and the routes, so
that the page, the route and the checks cannot disagree about what a day is saying. **The trading-day
rule is in there too** — `tradingDayFor()`, with the cut-off as `TRADING_DAY_CUTOFF_HOUR` — so the
label on a day cannot differ between the page, the route and the pull.

`lib/dayClosingRefresh.js` — the "Read Petpooja now" button: the same request the nightly makes, for
group 15 and nothing else, with `finance=1` and **no** `refresh=` (a refresh names a window of
purchases, and the sync route refuses one beside any report that is not a purchase report).

`lib/edcMachines.js` and `lib/edcClient.js` — **the card machines**: what counts as card, what counts
as UPI, what counts as money, which trading day a payment belongs to, and the reading of the machines'
own API.

## The permissions

- `view_day_closing` / `record_day_closing` — the days, and the power to write on them.
  `record_day_closing` **carries** `view_day_closing`, so somebody given the power can read the day.
- `view_owner_complimentary` / `manage_owner_complimentary` — the owner's own bills and their copies.
- `verify_day_closing` — **an administrator's power, and a super administrator's alone** to use:
  lifting the flag says the day has been looked at and accepted.
- `adjust_day_closing` — **an administrator's power**: reducing a variance by hand, and changing the
  actual UPI once it has been written down.
- `check_edc_machines` — **reading the card machines and writing the day's card and UPI from them.** It
  carries `view_day_closing`, and the owner may hand it to the person who closes the days; it is off for
  everybody else until they are told otherwise.

The two new powers are in the access matrix as administrator powers, and **the books are locked down
as well as the routes**: a signed-in employee may write on a closed day in one place only, the actual
UPI (`grant update (actual_upi)`), and the adjustments table refuses every write but an
administrator's. The billers are given `record_day_closing` by the owner, a tick at a time, from the
access matrix — the default is off, because writing on a day is not a thing to hand out by accident.

## What is on the books

Six closings, read on 15 December 2026: 9 and 11–14 December 2026. The cash was short by ₹0, ₹6,005,
₹4,382, ₹100, ₹11,291 and ₹770. The card matched on every one of them — **the card never varies, and
the cash is the tender that does.**

## The nightly

The pull is report **group 15**, and the nightly workflow calls each group on its own. The day closing
is a finance figure, so it is read with `finance=1` and it never touches the variable-pay metrics or
the pay periods.
