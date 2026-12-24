---
name: petpooja-purchase-refresh
description: "The twice-weekly refresh that re-reads the last 90 days of purchases, so a bill Petpooja edited, paid, cancelled or deleted is in the books within days — and the button that asks for it by hand, the two-strikes-three-days rule that protects a bill from being deleted by accident, the supplier-tag bug of 24 November 2026, and the rule of 24 December 2026 that a bill and a debit note are never the same row."
metadata:
  node_type: memory
  type: project
  modified: 2026-12-24T06:30:00.000Z
---

# The twice-weekly purchase refresh

The nightly sync pulls the pay cycle that is running, so a bill is looked at
for a month after its date and never again. But Petpooja lets a bill be
**edited or cancelled up to 90 days after its date**, so the books drift away
from what Petpooja says:

- a bill cancelled after its cycle closed stayed in the books as money owed;
- a payment recorded in Petpooja was never seen, so the bill stayed unpaid;
- an amount that was corrected stayed as it was;
- a bill entered late was never seen at all.

So the purchases are refreshed on their own schedule:
**`.github/workflows/petpooja-refresh.yml`, Monday and Thursday at 05:00 IST**
(`30 23 * * 1,4` UTC), running report groups 9 and 10 with `?refresh=90`.

It is a **separate workflow**, not a second cron on the nightly one — the
nightly run must stay small and fast, and a failed refresh must not disturb
it.

**The refresh is what keeps the calendar month current.** The 20–19 cycle is
for salaries; every bill belongs to the **calendar month** it is dated in. The
nightly pull reads the purchase reports over the running cycle window, so the
90-day refresh is what re-reads the bills of the current calendar month — and
everything still outstanding behind it. The window is not an accounting
decision.

## When a bill's paid state is actually found

Two ways, and they cover different bills:

1. **The twice-weekly refresh** re-reads the **last 90 days**, so a bill that
   has closed its cycle is looked at **twice a week**, and every bill of the
   calendar month with it. Ninety days is the same window Petpooja itself
   allows a bill to be edited in.
2. **The nightly run** re-reads the purchase reports over the running **cycle**
   window (the 20th onwards), so a bill dated inside the current cycle is
   looked at **every night**. That is a fact about the sync's window, not
   about the month a bill belongs to.

**The limit, stated plainly: a bill dated more than 90 days ago that is paid
now is not picked up automatically.** It has to be corrected by hand.

**The red nightly run is the alarm.** A run that goes red says *"the books may
not have been pulled"* — so the reason it went red has to be read, not
ignored. On 20, 22 and 23 November 2026 it went red, and on all three nights
**the purchase groups themselves succeeded** — the failure was elsewhere (a
report group on the 20th, the customer feedback pull on the 22nd and 23rd).
A red run for a reason that has nothing to do with the bills is a run that
teaches people to ignore the alarm.

**GitHub's schedule runs late.** The cron says 23:30 UTC; the runs have
started at 04:00–04:40 UTC — four to five hours later. A job on a schedule is
not a job that has happened.

## What a refresh may do

`?refresh=90` on `/api/sync`:

- **pulls the purchase reports only.** The sales report would rewrite a closed
  month's revenue, and the receivables report is a snapshot the nightly run
  already reads fresh every day. The route refuses a refresh that names any
  other report.
- **forces finance-only on itself** — it never touches the variable-pay
  figures, the pay periods or the sales report, whether or not the caller
  remembered `finance=1`.
- **names its own window** — the last 90 days ending today. It cannot be
  combined with a backfill: a backfill asks for a window of history by name,
  and two windows in one request is one too many.

The rules live in `lib/purchaseRefresh.js` and are checked on their own
(`npm run test:refresh`).

## What the refresh puts right

| | |
|---|---|
| a bill Petpooja has added | written into the books |
| an amount that was corrected | the books follow |
| a payment recorded in Petpooja | the bill stops being unpaid |
| a bill that was cancelled | taken out of the books |
| a bill Petpooja has **deleted** | flagged, then taken out at the next refresh |

A **deleted** document leaves no trace in any report — there is nothing to
read. The only sign is that the bill is in the books and not in the report,
which is a weaker signal than a cancellation. So it is handled with **two
strikes**: `finance_purchase_refresh_misses` holds the flag, and the bill is
removed only if it is still missing at the next refresh. A single odd export
can never remove a good bill. Only a row that came from Petpooja is ever a
candidate — the accountant's sheet rows and the hand-typed bills are nobody's
but theirs.

## The two strikes must be days apart

The refresh used to run only on Mondays and Thursdays, so its two sightings
were **always days apart** — that is what made two strikes evidence rather
than an accident. The Bills page can now ask for a refresh by hand, so two
presses minutes apart would have counted as two sightings, and could have
removed a real bill.

So a bill is removed only when it has been missing at **two refreshes** *and*
the first sighting is at least **three days** old
(`MIN_DAYS_BEFORE_REMOVAL` in `lib/purchaseRefresh.js`). The days are counted
from the **first** sighting, not the last — a bill flagged on the 20th is
removed on the 23rd however many times it was read in between, and a bill read
twice in the same minute is not removed at all. A bill Petpooja really has
deleted is therefore removed at the **next scheduled run** rather than at the
next press of the button — a few days later, and that is the price of not
being able to delete a bill by accident.

The refresh says which of the two it is: *"It will be removed if it is still
missing after 3 days"*, or *"It has been missing for 1 day(s) now — it is
removed once 3 days have passed and it is still missing."*

## The reconciliation

Every refresh says what it found, so a refresh that quietly did nothing looks
nothing like one that found nothing:

```
📊 Refresh check — 668 bill(s) in Petpooja's report, 670 in the books,
   668 matched, 0 missing, 1 extra, 0 mismatched.
🧾 Flagged: Ambrosia / CBC-3751/26-27 / 2026-10-31 — in the books but not in
   Petpooja's report. It will be removed if it is still missing after 3 days.
```

A bill is identified by its **supplier, its invoice number and its day** —
Petpooja reuses an invoice number, so the same number can sit on a cancelled
document of one day and on the live bill of another. The case is not part of
it: the same bill is written "AMBROSIA" one day and "Ambrosia" the next.

## The supplier's name must not carry a tag into the identity

**This was a real bug, and it cost a morning.** On 24 November 2026 the first
press of the button wrote **649 duplicate bills** into the books and flagged
**651 real bills** for removal — one refresh away from deleting them.

**The cause.** Petpooja does not spell the supplier the same way in every
export. The purchase **report** writes `Ambrosia [Supplier]`; the purchase
**list** writes `Ambrosia [Vendor]`. `cleanVendorName()` stripped only
`[Supplier]`, so a bill whose export carried `[Vendor]` was keyed differently
from the same bill already in the books. The refresh therefore **inserted it a
second time** and reported the original as missing from Petpooja — which put
the original on the list of bills to be removed.

**It was not the button's fault.** The bug was already there; the scheduled
Monday refresh would have hit it on its own. The button simply got there
first.

**The repair**, the same morning, after a full backup:

- All **651 flags** were cleared at once, before anything could remove a bill.
- The **468 bills that had a tagged twin** were matched to their clean twin,
  the clean twin's paid state was copied across where it differed, and the
  tagged copy was deleted. The **clean** row was kept, because it carries the
  books' own classification (category, cost type, entry type, approval) — the
  tagged copy was only a copy.
- The **202 tagged bills with no clean twin** were genuinely missing from the
  books, so they were kept and renamed.
- The books ended with **2,412 Petpooja bills, 79 sheet bills, 211 older bills,
  0 duplicates, 0 flags**.

**The fix, in two places**, because either one alone would leave the trap
half-closed:

- `cleanVendorName()` now strips **any** trailing bracketed tag
  (`/\s*\[[^\]]*\]\s*$/`), not just the one we happened to know about.
- `scripts/petpooja-sync.mjs` keys the rows **already in the books** with
  `cleanVendorName(row.vendor_name)`, so a tag on **either side** of the
  comparison cannot give a bill a second identity.

**The lesson.** A bill's identity must not depend on how one particular
export happened to spell its supplier. **Clean the name before comparing it,
on both sides** — the row from Petpooja and the row in the books.

## The copies that bug left behind were still on the books

**183 bills were still written down twice on 1 December 2026**, and each of them
was counted twice. The repair above cleared the **tagged** copies — the ones
carrying a bracketed tag — but the bug had also written a second copy of every
bill whose name carried **no** tag, and those copies were left behind. The
books said 2,717 bills; 183 of them were a second copy of a bill already there.

**Every field on the two copies was identical** — amount, invoice number, date,
paid state, payment date, payment mode, bank reference, category, cost type,
entry type, status and description. They were the same bill, written down
twice.

**₹6,37,865 of the "money owed to suppliers" figure was that double count**:
the figure said ₹16,02,371 where the money owed was ₹9,64,506. Nothing caught
it, because the refresh's own comparison keys a bill by supplier, number and
day — so the two copies were one key, and one of them matched Petpooja's
report perfectly.

**It was found by a new page.** The supplier's own page lists its invoices one
by one, and on COCHIN BAKERS AND SPICES the same invoice — A 5037/ 26-27, ₹1,440
— appeared twice, once from the older import and once from Petpooja.

**The repair**, on 1 December 2026, after a full backup
(`.backups/atelier_20261201041216._data.sql`):
`scripts/remove-duplicate-bills.mjs` finds every bill with more than one row —
by **supplier, invoice number and day**, the bill's own identity — and keeps the
copy from **Petpooja**, which is the record of its own bills and the row the
pull writes to from then on. **183 rows were taken out**, the money owed to
suppliers went from ₹16,02,371 to **₹9,64,506**, and the books ended with
**2,534 bills and 0 written twice**.

**What that ₹9,64,506 is.** It is the unpaid bills at their full amount. What
is actually owed is that **less the debit notes raised in the period those
bills sit in** — see `supplier-detail.md`. On 1 December 2026 that took the
figure down to **₹9,31,792**. The other **₹2,54,492** of debit notes sat in
already-paid periods and came off nothing.

**The lesson.** A repair is not done until the books say so. The bug was fixed
in the code on 24 November and the damage it had done was still in the books a
week later, because the two are different work: one stops the next copy, the
other takes back the copies already written.

## The vendor list had the same disease

**The Suppliers page joins two tables by a name.** `vendors` says who the
restaurant buys from; `expenses` carries the supplier's name on every bill.
The join was **the text as typed**, on both sides — so one supplier written
two ways was **two rows**, and the money split between them.

On 27 November 2026 the vendor list held **60 rows for 54 suppliers on the
bills**, with three pairs of twins:

| Kept | Folded in | Why it is the same supplier |
|---|---|---|
| `Wholegrains - The Baker's Hub` | `WHOLE GRAINS - THE BAKER S HUB` | the same shop, spacing and a missing apostrophe |
| `Ambrosia - The Classic Bakehouse` | `Ambrisia - The Classic Bakehouse` | a typo in the second one |
| `COCHIN LIMRA SALES` | `COCHIN LIMRA SALES-TVM [BR]` | the branch tag the rule already strips |
| `KR Agency` | `K R Agency` | one agency — **the only pair where the money was split** |
| `THOMSON TRADING AGENCIES` | `Thompson Traders` | one supplier, two spellings |

`SREE ANJANEYA ENTERPRISES` was looked at too and **left alone** — it is a
supplier of its own, with its own bill. **What the rule cannot decide, the
owner decides.**

**What it cost.** Each twin held **no bills and no assets** — the money was
already on the other row — so the totals were not wrong. But the twins were
**rows a certificate could be filed against and never be seen**, which is the
whole point of the compliance register that is being built.

**Three bills had no supplier at all** — `ANANDAM HOME CATERING`, `S IBRAHIM
& CO` and `More Retail private limited`. They were added to the list, so the
yellow panel on the Suppliers page is gone: **every bill now has a supplier**.

**The fix, in three places**, because any one alone would leave it half-closed:

- **`lib/vendorName.js`** — one way to name a vendor. `vendorNameKey()` is the
  name cleaned of a trailing bracketed tag, case, punctuation and a trailing
  legal form (`& CO`, `private limited`). The common Indian trade words —
  `ENTERPRISES`, `STORES`, `TRADERS` — are **not** stripped: they are part of
  the name. The rule is deliberately conservative: **a missing apostrophe is
  not folded** (`Baker's` vs `Bakers`), because that is a judgement, not a
  rule. Those pairs were merged by hand.
- **`app/api/finance/vendors/route.js`** — the bills are joined to the vendor
  list **by the key, on both sides**, and **adding** a vendor whose key
  matches one already on the list is **refused by name** — the same way the
  invoice entry refuses a bill that is already on the sheet.
- **`scripts/merge-vendor-duplicates.mjs`** — the pairs are listed **in the
  script, on purpose**, because which two names are the same company is the
  owner's judgement. It moves the bills, the assets and the petty-cash
  entries over to the vendor being kept, then deletes the twin. It writes a
  record beside the backups.

**The lesson.** The same one, on the other side of the join: **a name is an
identity only if there is one way to write it.** The bracketed tag that was
stripped from a bill has to be stripped from a vendor row too — and where
the rule cannot decide, the merge is written down by hand rather than
guessed at.

## What it costs

A 90-day pull is one browser login plus two exports: **84 seconds** end to end
on this machine, and a purchase group on Vercel costs ~20s with the session
reused — far inside the 300-second serverless cap. Two runs a week, no new
infrastructure.

**Measured on the deployed site, through the button:** the healthy run took
**87 seconds**. The very first run — the one that had to write 651 flags, one
row at a time — took **262 seconds**, because 651 × ~250 ms ≈ 176 s of it was
writing the flags. That per-row flag write is still a slow path if a whole
batch of extras ever appears again, so a run that finds many extras is the one
to watch.

The nightly run is left exactly as it was: the current pay cycle, every day.
**The window it reads is not the accounting month** — the cycle belongs to
payroll; finance is the calendar month, and the refresh is what keeps it
current.

**And on demand:** the Bills page has a **"Check Petpooja for payments"**
button (`POST /api/finance/sync/purchases`). It runs the same 90-day refresh
on the spot, so the list of what is outstanding can be brought up to date
without waiting for the next scheduled run — which matters when the bills are
paid together on one day and the answer is wanted the same afternoon. The
route is for administrators only, and it says what the refresh found —
including anything it took out of the books. **Pressing it twice in a row
cannot delete anything**: a bill has to be missing for three days as well as
twice (see *The two strikes must be days apart*).

## A bill that was paid long after its date (20 Dec 2026)

**The 90-day window is about *edits*, not about payments.** Petpooja lets a
bill be edited or cancelled up to 90 days after its date, so the refresh
re-reads that much. But a **payment** can be recorded months later, and from
then on nothing reads that bill again.

More Retail private limited, invoice **207411**, dated **19 Sep 2026**, ₹73,
was still shown as due on **20 Dec 2026**. What had happened:

- every refresh from **20 Nov to 15 Dec** covered 19 Sep and read Petpooja's
  answer, which was still **Unpaid** — so the books faithfully carried it;
- the **18 Dec** refresh's window began at **20 Sep**, so the bill had just
  fallen out of it, and no scheduled run would ever read it again;
- when the window was widened, Petpooja said **Paid** and the books followed.

**The cure is a wider window, and the machinery already allows it.**
`parseRefreshRequest` takes any window up to **365 days**
(`MAX_REFRESH_DAYS`), and the scheduled workflow takes a `days` input:

    gh workflow run petpooja-refresh.yml -f days=120

That is the run the Bills page's button makes, with a wider window: it pulls
the purchase reports for **23 Aug → 20 Dec** and puts the books right — 928
bills in the report, 928 in the books, 928 matched, 0 missing, 0 extra, 0
mismatched, and the one bill that had changed came back **paid**.

**What a pull does to a bill is worth knowing.** The purchase report has
**no payment date column** — its columns are From, Invoice No., PO Reference
No., Type, Total, **Payment**, Paid Amount, Invoice Date, Status, Created By.
So the pull takes the paid state from the *Payment* column and **clears
`payment_date`** (the row it writes always carries `payment_date: null`). A
bill whose date was written **by hand** loses it on the next pull. Put it
back if the date was real: the books keep what they know, and the pull has no
date to give.

**How to apply:** when a bill is shown as due and the owner says it is paid
in Petpooja, **read the month the bill belongs to before touching the
books** — the paid state is Petpooja's to say, and a wider refresh says it.
Do not mark a Petpooja bill paid by hand.

## A report that was read and holds nothing is a success (20 Dec 2026)

**The run counts the reports it *read*, not the reports that had rows in
them.** A window with no bills in it is an answer — nothing was bought that
day — and the run has to say so rather than fail.

It did not, and the nightly pull failed on **20 Dec 2026**: the purchase
report for the day came back with no bill in it, the run counted nothing as
read, the route answered **HTTP 500**, and the whole pull was reported as
failed on a day when it had done everything it could. The bills it was there
to fetch then had to be fetched another way — and a bill that fell between
two pulls was one the owner had to ask for by hand (More Retail 207411,
dated 19 Sep 2026).

The rule lives in `lib/purchaseRefresh.js` (`purchaseReportOutcome`), and the
engine asks it before it counts: a report that could not be **read** is a
failure, and a report that was read is a success whatever it holds. The
debit-note group already behaved this way — the purchase-bill group did not,
and the difference is what failed.

## A report that did not cover the window cannot say a bill is gone (24 Dec 2026)

**The refresh compares Petpooja's report with the books, and takes a bill out
of the books when Petpooja no longer has it.** That is safe only while the
report really covered the window being compared.

It did not, for a while. The **Debit Notes list** moved its From / To boxes
behind a date-range control, so the pull never set the window and the report
came back with **the seven days the page opens with** — while the refresh was
comparing it with **ninety days** of bills. Every debit note older than seven
days would have looked like a note Petpooja had deleted, and **the second
refresh would have taken them out of the books**. Nothing had gone wrong with
the books; the comparison was being made against a report that had never
looked at those bills.

So the comparison is now bounded by **the window the report really covered**,
and that window is read back from the page after it is set
(`comparisonWindow()` in `scripts/petpooja-sync.mjs`):

- the report covered the whole window — everything may be compared;
- the report covered **less** — only what it covered may be compared;
- the report **did not say** which window it covered — **nothing** is
  compared, and the run says so.

The rule is checked on its own: `npm run test:report-window`.

## A bill and a debit note are never the same row (24 Dec 2026)

**The number on a document is not an identity.** Petpooja numbers bills and
debit notes in separate series that overlap, and two suppliers can each have
a bill numbered 236.

The pull looked a row in the books up by **its supplier and its invoice
number** — and by the invoice number **on its own** when the row came from the
accountant's sheet. So a debit note numbered **262** from Ambrosia took over
the row of the accountant's bill **262** (SREE ANJANEYA ENTERPRISES, ₹4,860,
dated 17 July 2026). The bill of ₹4,860 was gone from the books, and the row
kept the sheet's `source_key` — so the **sheet pull could no longer write its
own row**: it hit the unique index on `source_key` and failed. One row was
affected, and it was enough to stop a bill being written.

A row's identity now says **what the row is**
(`expenseRowKey()` in `scripts/petpooja-sync.mjs`):

- **the supplier** — compared the way the rest of the app compares a
  supplier's name (`vendorNameKey()` in `lib/vendorName.js`), so this pull and
  the accountant's sheet cannot disagree about it;
- **the invoice number**;
- **what it is** — a debit note is a **credit** against a supplier and a bill
  is money owed to one, and one row cannot be both.

And a row from the sheet is only taken over when **the supplier agrees as
well** (`sheetRowFor()`): the number on its own is not an identity.

The app already knew a debit note is not a bill — the sheet pull refuses to
take one over, and a row Petpooja has claimed is left alone. **Only the
Petpooja pull did not.** The rule is checked on its own: `npm run
test:identity`.
