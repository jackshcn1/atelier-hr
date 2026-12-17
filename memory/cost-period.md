# The month a cost belongs to

**A bill is dated when it is raised, and a cost is incurred when it happens.** They are not the
same day, and for a restaurant they are often a month apart.

The owner on 16 December 2026: *"with some invoices, the date that it's effective for matters. For
example, an invoice from KSEB that we receive in the first few days of September would be for usage
from August. Same with something like Pest control, where they generate the invoice in the first
half for the previous month."*

**Before this, every bill was counted in the month it was dated in.** So August's power sat in
September, September's power in October, and the bills that arrived on the first of the month —
KSEB's ₹1.15 to ₹1.4 lakh of electricity — were all one month out. The month a cost was counted in
was not the month it was incurred.

## The rule

**Every bill carries a period: the dates the cost covers.** A bill for August's power carries 1
August to 31 August, whatever day the invoice was raised. The cost pages then ask a bill for its
share of a month, not for its date.

There are three ways a period is decided, and they are tried in this order:

1. **By hand** — a period set on the bill itself. It is **never** moved by a rule; the owner's own
   figure stays where he put it.
2. **By the supplier's rule** — a supplier who always bills for the month before has that said
   once, on the supplier's own page, and every bill from them follows it. The three rules are
   *the month it is dated in*, *the month before* and *the month after*.
3. **By the date on the bill** — when there is no rule, the bill belongs to the month it is dated
   in.

The owner chose this on 16 December 2026: **both** — the rule fills it in, and any single bill can
be changed by hand — and he asked for the bills already in the books to be re-tagged.

**The two rules he named** are on **KSEB** and **Sequire Pest Control**, both *the month before*.
The rule lives on the supplier, so it is changed on the supplier's own page and can be changed back
just as easily. The other suppliers keep the default, and each one bills on its own day — rent on
the first, broadband on the 24th, marketing on the 5th — so **there is no single rule that fits
them all**.

## But those two suppliers changed how they bill, and a rule cannot say both

**A rule is one rule, and a supplier is not obliged to keep to it.** The audit of
17 December 2026 read the actual invoice photographs and found that **KSEB and Sequire
both changed**:

- a bill **dated on the first of the month** is for **the month before** — the rule holds;
- a bill **dated at the end of the month** is for **that same month** — the rule does not.

Sequire's bills say it in as many words: TVM/0462 dated 01-Sep-2026 says *"For the month of
Aug 2026"* (the rule holds), and TVM/0549 dated 31-Oct-2026 says *"For the month of Oct 2026"*
(the rule does not). Koluthara Towers' rent behaves the same way — the first three bills are
dated on the first for the month before, and from July onwards they are dated at the end of the
month they cover.

**So a bill whose date sits at the end of its month is not "the month before".** The rule was
right for the bills it was written for and wrong for the ones that came later, and **the rule
cannot be right for both** — so those bills were set **by hand** in the sheet's own *Cost From*
and *Cost To* columns, where a period set by hand is never moved by a rule again. The bill's own
invoice is the only thing that can settle which month it is for, and **the invoice says it**.

## A bill outside its supplier's rule can only have been set by hand

**A rule puts a bill in one place and one place only.** So a bill that sits in any other month
can only have got there by hand — the owner's own figure. That is worth saying out loud, because
**changing a supplier's rule moves the bills that follow it and leaves the ones set by hand
alone**: a bill filed in a month the rule did not give, but marked as the rule's own work, would be
moved the moment the rule changed and the owner's figure lost.

So the books must say, for every bill, **where the period came from** — and the check
`npm run test:cost-period` holds them to it: a bill whose month is not the one its supplier's
rule would give **must** be marked `manual`. A bill whose month *is* the rule's answer may be
marked any of the three (`manual`, `rule` or `invoice`), because the owner may have stated it by
hand and happened to agree with the rule.

**A rule-derived bill and a hand-set bill are not the same thing, and the check does not confuse
them.** The May 2026 power bill (₹1,27,711) is the clearest example: its month was **stated**,
because only the invoice could settle it, so it is `manual` — and it is never moved by a rule, even
though a rule would have reached the same month.

## A period that covers more than one month

A bill may cover part of several months — a quarterly contract, a service from 15 August to 15
September. Its amount is then **spread evenly over the months it touches**, so each month carries
its share and the whole bill is still counted once. A bill that covers one month carries all of it.

## Where it lives

`lib/costPeriod.js` — the rules, in one place, so the page, the route and the checks cannot
disagree about what month a bill is in:

- `periodForInvoice(invoiceDate, rule)` — the month a bill is for, under a supplier's rule;
- `resolvePeriod(bill, rule)` — the period of a bill, and **where it came from** (`manual`, `rule`
  or `invoice`);
- `monthShares(period)` — the months a period touches, and the share each one carries;
- `vendorRuleMap(vendors)` — every supplier's rule, keyed the way a supplier is compared.

**The columns**

- `expenses.period_start`, `expenses.period_end` — the period the cost covers;
- `expenses.period_source` — `manual`, `rule` or `invoice`, so a rule can be changed and the bills
  that follow it moved **without** touching the ones set by hand;
- `vendors.bill_period_rule` — `same`, `previous` or `next`.

**The sheet** carries the period too, in two columns of its own — **Cost From** and **Cost To**.
The sheet is the record, so a period written there is what the books follow. The pull reads the
columns by their heading, like every other column.

**Where the cost pages read it**

- `lib/financeCosts.js` — `expensesInWindow()` reads the rows whose **period** touches the window,
  not the rows whose date on the bill falls in it, and gives each row the share of it that falls in
  the month being looked at;
- `lib/financeForecast.js` — the same, month by month.

## The bills page

The **Bills** page still filters by the date on the bill — it answers *what do we owe, and when
did it arrive* — and it now shows a **For** column: the month the cost belongs to. Clicking it
changes the period, which is written into the sheet and pulled into the books, the same way a
payment is recorded.

## A standing cost and its invoice

A standing cost is the **checklist** — what the month is expected to cost — and the month's
invoice replaces the expected amount rather than adding to it. With the period in place, the
invoice that replaces it is the one that **covers** the month: KSEB's bill dated 1 September is
August's power, so it replaces August's expected electricity and September's is still outstanding.

**Electricity is not on the standing-cost list** — it is counted as a running cost, so a month
shows no electricity at all until the bill lands. That is a gap in the list, not in the rule.
