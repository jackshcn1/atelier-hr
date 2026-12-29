---
name: platform-settlements
description: "The platform's own settlement statement — what it sold, what it took and what it paid, month by month and avenue by avenue; the record the platform charge is worked out from."
metadata:
  node_type: memory
  type: project
  modified: 2026-12-29T09:00:00.000Z
---

# The platform's settlement statement

**Zomato and Swiggy publish a settlement statement** — for each month and each
listing, what was sold on it, what they deducted from it, and what they paid
for it. The statement is the platform's own account of the month, and **its two
halves are exact**:

```
what was sold  -  what the platform took  =  what the platform paid us
fees + discounts + ads  =  what the platform took
```

**The statement is the record for what the platform took** — see
[what the platforms take](platform-charges.md) for the charge that is worked out
from it and where that charge lives. This note is about the statement itself.

## What arrived

The owner supplied the statements for **April to October 2026** — seven months,
three listings each, **21 avenue-months**. The platform's own total row is
skipped: the totals are worked out from the listings beneath it, so a total row
that disagrees with them is caught rather than counted twice.

Across those seven months:

- **₹49,58,002 was sold** on the platforms, by the platforms' own count.
- **₹22,88,792 was taken** — 46.2 paise in the rupee.
- **₹26,69,210 was paid out** — 53.8 paise in the rupee.

By listing:

- **Zomato** — ₹23,58,731 sold, ₹11,75,612 taken (49.8%), ₹11,83,119 paid.
- **Swiggy — Ambrosia** — ₹13,68,707 sold, ₹5,30,962 taken (38.8%), ₹8,37,745 paid.
- **Swiggy — Atelier** — ₹12,30,564 sold, ₹5,82,218 taken (47.3%), ₹6,48,346 paid.

**The two Swiggy listings are kept apart, and they must be.** They are charged
at rates that differ by about nine points — Ambrosia at 38.8% and Atelier at
47.3% — so a blended rate would hide the thing the owner most wants to see. The
two are one platform and one cost on the books (Swiggy is a single row in
`expenses`), but the statement holds them apart, and the description of the
Swiggy charge says how it was made up.

**November and December have not arrived.** The charge is on file for no month
after October, so those months' profit still reads too high, and the cash
record cannot name their payout.

## The order counts agree, and the money does not

**The statements and our order ledger count the same orders.** 9,944 orders on
the statements over April to October; 9,941 kept orders in the ledger. The
three-order difference is the thirteen early April orders booked against a
bare `swiggy` platform, which the platform counts as Swiggy — Atelier.

**But the money does not agree.** The platforms say ₹49,58,002 was sold; our
order ledger says ₹45,37,730. **Our ledger is ₹4,20,272 short — 8.5%.** The
gap moves month by month (Zomato was 27.7% short in April, narrowing to 2.6% in
October; Swiggy — Ambrosia read about 3.6% *over* from July; Swiggy — Atelier
about 9% short every month).

**The cause is not established.** It is not missing orders — the counts match.
It is not a clean GST or delivery-fee story either — the ratio moves, and at
times crosses 100%. It looks like a data-completeness problem on some days.
Cross-checking the December day closings: Petpooja's own `online` takings equal
our platform gross to the paisa on 11, 14, 15 and 16 December, but our ledger
is short on 10, 12 and 13 December, and Petpooja shows no online takings at all
on 9 December against ₹13,689 of platform orders. There are also 126
`platform=''` Delivery orders on the books for the year (16 in April,
₹48,181) — the restaurant's own delivery, not the platforms'.

**This is a finding, not a fix.** The platform revenue in the books has not been
changed; the difference is reported on the page beside the statement so the
owner can see it. It changes the revenue in the P&L, so it needs the owner, not
a quiet edit.

## The rule

```
what was sold  -  what the platform took  =  what the platform paid us
```

**A row that does not add up is refused.** The three deductions must add up to
the total, and what was sold less the total must be what was paid; a rupee of
rounding is allowed. A statement row is a transcription of the platform's own
sheet, and a row that does not add up is a transcription error — so it is
refused with the reason rather than written.

**The rate is worked out against the platform's own sales figure** — the one its
percentages are of — and not against our ledger, which can read a little under
it. The blended rate is shown *alongside* the per-avenue rates, never instead
of them.

**The month is the month the orders were sold in, not the month the money
arrived.** The platform settles one to three weeks behind, so the statement
gives the *cost* month and not the *cash* month: the owner still adds the
payout as a line of his own, in the month it arrived. The cash record names
what each platform paid for the month, so that figure is the one to add.

## Where it lives

- **`lib/platformSettlements.js`** holds the rule — the avenues, the reading of
  the rows, the check that a row adds up, the write, and the rate.
- **`platform_settlements`** is the table the statement is kept in — one row per
  month per avenue, unique on `(month, avenue)`, so a statement entered twice is
  still one statement. Migration
  `supabase/migrations/20261229090000_platform_settlements.sql`.
- **The charge is worked out from the statement** by `saveChargeFromSettlements()`
  in `lib/platformCharges.js` and written into `expenses` as one row per
  platform per month — so it cannot be mistyped, and every Finance page reads
  it from where the other costs live.
- **The page is `/finance/platform-charges`**, which shows the statement per
  listing (sold, fees, discounts, ads, took, paid us, rate), the difference
  against our own ledger, and a box to paste the next statement into.
- **The route is `/api/finance/platform-charges/settlement`** — GET reads the
  statements, POST reads a pasted statement, writes it, and writes the charges
  that follow from it.
- Reading and writing are the platform charges' own powers:
  `view_platform_charges` and `manage_platform_charges`.

## The checks

`npm run test:platform-settlements` — **25 checks**. They cover the reading
(the platform's own total row is skipped, the header is optional, a row that
does not add up is refused), the rate (against the platform's own sales), the
write (one statement per month per avenue, one charge per platform per month,
Swiggy being the two listings added up), the cash record naming what the
platform paid, and the route. They write rows of their own and take them away
again, and they check the owner's own 21 statements for arithmetic **without
repeating what they are** — the repository is public, so no figure of the
owner's is written into the code.
