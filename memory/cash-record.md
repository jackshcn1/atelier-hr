# The Cash Record

The cash book: where the money was in the month, and what the bank says.

The owner asked for it on 25 Dec 2026, and he chose the shape himself: **from the
books plus his own lines**, reconciled against **a bank balance he enters each
month**, as **one combined figure** for all the accounts.

The page is `/finance/cash-record`. The old `/finance/cashflow` page redirects
to it — it was the same thing, half built, and its table was empty.

## The rule

    opening balance  +  money in  −  money out  =  the closing balance
    the balance at the bank  −  the closing balance  =  the difference

The rule lives in `lib/cashRecord.js`, and the page and the checks read it from
there.

## The opening balance is the bank's own figure

**The months chain: the balance at the end of one month is the opening balance
of the next.** The opening is not the books' closing — it is what the bank
said at the end of the month before, because the owner writes that number in.

This is what makes the difference worth reading. Because the opening is the
bank's, the difference is **this month's** difference and not this year's — a
month that is wrong does not make the next month wrong too. A month whose
opening is not on file says so and works out no closing balance at all.

## The record is the bank, not the drawer

Three things look like money and are not movements of the bank:

- **The cash in the till.** It is in the drawer until it is banked, and
  banking the till is not on record. It is named on the page, with what it was
  worth.
- **The petty float.** A float that was loaded came from somewhere — the till
  or the bank — and which one is not on record, so it is not counted as money
  out. An expense paid **in cash** came out of the drawer and is not a movement
  either; one paid by UPI or card did leave the bank and is. The rule is
  `isCashPayment()` in `lib/pettyCash.js`, the same one the float uses.
- **The platform's cut.** Zomato and Swiggy settle net of their share, so what
  arrives is already less than what was sold. Counting the cut again would
  take it off twice. It is a cost, and it lives with the other costs in
  `expenses`.

## Only money with a date on it moving is counted

**A bill marked paid with no date on the payment belongs to no month.** It is
not spread across the months and it is not left out quietly — it is named on
the page, with what it is worth. On 25 Dec 2026 that was **₹92,00,368 across
2,178 bills**, so the books cannot say when most of the money left. That is
the largest thing the cash record has to be honest about.

The movements it counts:

| Movement | Which way | The date on it |
|---|---|---|
| Card takings | in | the day closing |
| UPI takings | in | the day closing |
| A bill paid | out | the payment date |
| The salary | out | the day it was paid |
| A float expense paid by UPI or card | out | the day it was entered |
| The owner's own lines | either | the day he gives it |

**The online takings are not in the record.** In the day closing, `online_sales`
is the platform's business — the money comes from Zomato and Swiggy weeks
later, net of their cut — so counting it would put it in the bank a fortnight
early and would count it a second time when the payout is entered.

## The owner enters one number a month

The **balance at the bank** for the month, read off his statement. **The
statement itself never comes into the app** — no transaction-level bank data is
stored anywhere, and none of it is in the repository. The table is
`cash_balances`: one row per month, one number, and a note.

Writing the same month again replaces the figure, so a wrong number is put
right by writing it once more. It can also be taken out.

## The owner's own lines

The movements the books cannot know about: a platform's payout, a transfer, the
owner's drawings, the money that came through for somebody else. They live in
`cashflow_transactions` — the table that was there, and was empty.

A line can be **corrected** and **taken out**: the owner said so about the
petty float ("Removing too"), and it holds here.

**The kind field learns from what has been used.** It offers the kinds entered
in the past, most used first, and the two ways the money can go are kept apart
— a kind of money coming in is not a kind of money going out.

## The powers

`view_cash_record` (read) and `manage_cash_record` (write, which carries the
read). **The old `view_cashflow` was carried over** — the migration copies the
grant onto every profile and onto the blanket, so nobody loses a page they
could open yesterday.

## What the owner still has to do

The record is only half the story until he enters a balance a month, and until
the platform's settlement statements arrive — those are still pending, so the
platform's cut is on file for no month and every month's profit still reads
too high.

Also still open: **only 103 of 2,281 paid bills carry a payment date.** Until
the rest are stamped, the record is thin on where the money went, and the page
says so rather than pretending.
