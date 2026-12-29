---
name: platform-charges
description: "What Zomato and Swiggy keep from the orders sold on them — the cost that was never in the books, and how it is entered now, from the platform's own settlement statement."
metadata:
  node_type: memory
  type: project
  modified: 2026-12-29T09:00:00.000Z
---

# What the platforms take

**Zomato and Swiggy sell the outlet's food, and they keep a share of every
order — the commission, the GST on the commission, and the delivery the
customer paid. None of it was ever entered as a cost.** The Finance pages
counted the whole platform sale as revenue and never charged the platform's
share against it, so the profit on the page was higher than the money that
reached the bank by the whole of it.

**The owner found it himself (25 Dec 2026).** He compared the *Month by Month*
figures on the Costs & Expenses page — where most months looked profitable —
against his own bank statements, and found the bank never saw a profitable
balance: *it always felt like we were just breaking even*. The statements
confirmed it, and they said why.

## The numbers the statements proved

March to December 2026, from the two bank statements:

- **The books said ₹27,13,920 of profit. The bank said ₹11,51,230.** April,
  May, June and September were negative in the bank; October was ₹3,585.
- **₹63,76,527 was sold on Zomato and Swiggy (the order ledger's own figure);
  only ₹35,18,298 came back.** The platforms kept ₹28,58,229 — about 44
  paise in the rupee. Checked week by week, the rate is steady: from June
  on, every single week the platforms paid out 56–59% of what was sold in
  that week. Zomato pays back a median 57.6%, Swiggy 58.0%. **It is a rate,
  not a delay.**
- **₹1,47,48,043 of counter sales, and only ₹1,20,59,432 arrived as UPI and
  cash.** The other ₹26,88,611 — card sales — went to an account that is in
  neither statement. **Not one rupee of card sale has ever landed in the two
  accounts the owner gave.** On 6 March ₹20,00,000 was moved out to account
  **5116185819**, which is not in either statement.
- **₹81,35,708 came in that is not the business's**: ₹20,00,000 from the
  bakery marked "URGENT", ₹4,80,804 of rent the bakery passed through,
  ₹5,00,000 "Atelier Loan", ₹1,50,000 from the bakery, ₹46,460 of income-tax
  refund, ₹40,00,000 of transfers between the owner's own accounts.
- **₹6,09,202 of tax was paid and never charged**: GST ₹1,43,118 and
  income/advance tax ₹4,66,084.
- **The rent is wrong in the books**: the books carry ₹2,62,663 a month and
  have no bill at all for March, April or December, while the landlord is
  actually paid ₹2,40,403 a month.

**What the books got right**, and it matters: revenue is right (the ledger and
the Executive Sales Summary differ only by GST), salary is right, and the
costs on file agree with the cash actually paid to suppliers and staff to
within **₹16,979 over ten months** (₹1,74,21,600 on file against
₹1,74,38,579 paid). The supplier books are trustworthy; the platform's
share was simply never in them.

## The rule

```
what was sold on the platform  -  what the platform paid us  =  the cost
```

The first half is the app's own — the order ledger knows what was sold on
each platform, and to the month. The second half is the platform's own
settlement statement, and that statement is the record: it says what it
deducted and what it paid.

**The month is the month the order was sold, not the month the money
arrived.** The platforms settle one to three weeks behind, so a month charged
when the money lands would put the cost in the wrong month — and the same
rule as every other cost in the books, which is that a cost belongs to the
month it was incurred (`lib/costPeriod.js`).

**Cancelled bills are left out**, the way the Executive Sales Summary leaves
them out, so the ledger and the report count the same trade.

## Where it lives

`lib/platformCharges.js` holds the rule. The charge is **a cost, so it lives
with the other costs in `expenses`** — one row per platform per month, keyed
`platform_charge:<platform>:<month>`. Every Finance page reads that table, so
the cost shows up in the P&L, in Costs & Expenses, in Month on Month and in
the forecast without any of them knowing where it came from.

- **The page is `/finance/platform-charges`** (Finance module). It shows what
  the ledger says was sold on each platform that month, asks what the
  platform took, and shows the rate that implies against the rate on file.
  **It also shows the platform's own settlement statement** per listing — sold,
  fees, discounts, ads, took, paid us and the rate — and the difference
  against our own ledger; and a box to paste the next statement into, which
  reads it, writes it and works out the month's charge. See
  [the platform's settlement statement](platform-settlements.md).
- **Reading and writing are two separate powers**: `view_platform_charges`
  and `manage_platform_charges` (which carries the read).
- **A second write replaces the first** — the month has one charge, so a
  correction is a correction and never an addition.

## What it did to the profit

**With the platform's cut in the books, every month from April to October 2026
now reads as a loss.** April to October together went from **+₹12,60,805 to
−₹10,27,987**. March 2026 was already a loss of ₹1,61,484, and its platform
charge is still not on file, so that loss is understated.

**November 2026 is the only profitable month left (+₹3,72,503), and it is
profitable only because its statement has not arrived.**

This is what the owner said on 25 Dec 2026 — *"it always felt like we were
just breaking even"* — now showing in the books rather than only in the bank
statement.

## The honesty about what is missing

A month whose platform sold and whose charge is not on file shows a profit
that is too high, and **the page has to say so**. The readiness line on
Costs & Expenses and on the P&L carries a "Platform charges" item, and the
month is listed under "This month is not fully on the books yet".

**This is the general rule, not a special case**: a profit shown without its
costs is not a real profit, and the pages are told which parts of the month
are still waiting (`lib/financePosition.js` `monthReadiness`).

## What is still open

- **The settlement statements are here for April to October 2026**, and the
  charge for each of those months is worked out from them — see
  [the platform's settlement statement](platform-settlements.md).
  **November and December have not arrived yet**, so those two months still
  have no charge on the books and their profit reads too high.
- **The card money is still in the dark.** Account **5116185819** is not in
  either statement, and ₹26,88,611 of card sales went somewhere the owner
  has not shown.
- The other blind spots the statements exposed, all still open: a cash record
  in the app (`cashflow_transactions` is empty, and only 103 of 2,281 paid
  bills carry a paid date), the petty float (₹2,14,000 of cash withdrawals and
  ₹1,92,399 of small UPI spending are not in the books), the taxes, the rent,
  the owner's own money (drawings, loans, transfers — so the P&L never counts
  them as profit), and the day-closing drawer short of **₹25,211** over 8
  closed days (₹11,291 of it on 13 December).
