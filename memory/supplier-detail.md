# The supplier list, and one supplier in full

**Finance → Suppliers** is the list: who the restaurant buys from, and what is
still owed to each of them. Every supplier on it opens onto its own page, which
shows the details on file, the invoices still due, the whole invoice history and
the debit notes on file.

## One supplier is one supplier, however it is spelled

A bill carries its supplier's name as text, and the same supplier can be written
more than one way. `lib/vendorName.js` is the one rule, and it is applied to
**both** sides of every comparison — the name on the bill and the name on the
supplier list. It:

- strips a trailing bracketed tag (`COCHIN LIMRA SALES [BR]`) and a trailing
  legal form (`S IBRAHIM & CO`);
- ignores case, punctuation and spacing;
- **joins up initials written apart** — `K R Agency` is `KR Agency`.

That last rule was added on 1 December 2026. The agency was two rows on the
books: `KR Agency` (six bills) and `K R Agency` (one bill, invoice 5781). The
owner had merged the two on 27 November by hand — but the merge moved the bills
by their **exact text**, and the night's pull then wrote the sheet's spelling
back over it, so the split came back the next morning.

**The rule is deliberately conservative.** It does not guess that two
different-looking names are the same company — a missing apostrophe
(`Baker's Hub` / `Bakers Hub`) is a judgement the owner makes, and
`scripts/merge-vendor-duplicates.mjs` is where those pairs are recorded.

## A correction has to be made in the sheet as well as in the books

The sheet is the record for the owner's own bills, and the night's pull reads
it. So when a bill's supplier name is wrong, fixing the row in the books is not
enough — the pull writes the sheet's spelling back the next night. The
correction is made in **both** places: the `Supplier` cell on the sheet and the
row in the books.

## A debit note is a purchase return, and only some of them come off what is owed

There are **no credit notes** in this app. What Petpooja pulls are **debit
notes** — purchase returns: goods sent back to the supplier. They are the
`debit_note` column on `expenses`, and every row of them has `amount = 0`,
because a return is not a bill of anything.

The owner's rule, given on 1 December 2026:

> Money owed = the unpaid bills **less the debit notes raised in the period
> those unpaid bills sit in**.

A debit note in a period whose bills were **already paid** was already
deducted from the payment made for that period, so it has nothing left to
reduce — it comes off nothing. A debit note raised in the period where the bills
are **still unpaid** has not been absorbed by anything, so it comes off what is
owed.

So the period is the one a supplier's unpaid bills sit in: **a debit note
dated on or after that supplier's oldest unpaid bill** is one that still has
something to come off.

The rule lives in **`lib/debitNotes.js`** — `isDebitNote()`, `supplierDue()` and
`dueBySupplier()` — so the panel, the Bills page, the supplier list and the
supplier's own page cannot disagree about it.

On the books on 1 December 2026 there were **246 debit notes worth ₹2,87,206**,
and only **₹32,714 of that** came off what was owed; the other **₹2,54,492**
sat in already-paid periods. The money owed to suppliers went from
**₹9,64,506** to **₹9,31,792**.

**A debit note is never a bill.** It is never counted as one, and it is never
the thing that is paid. It only ever comes off.

## The supplier's own page

`/finance/vendors/[id]` — read by `app/api/finance/vendors/[id]/route.js`, which
finds the supplier's bills by the **normalised** name, so every spelling of the
supplier's bills lands on the same page.

It shows:

- **still owed** — the unpaid bills, less the debit notes that come off them.
  This is the figure the panel carries for that supplier, so the two cannot
  disagree;
- **the ledger** — every bill that is not paid and every debit note **that still
  has something to come off**, in **date order**, in one table with a **running
  total** down the side. The table is **two amount columns**: **Payable** for
  what was bought, **Deductible** for what was sent back. The invoice number
  and the debit-note number share **one** column, and the date has **one**
  column. **A debit note is a line in green** — its number and its amount, with
  a leading **−** in the Deductable column. There is **no "For" column**: it said
  "vendor" or "goods returned", and the two amount columns already say which is
  which.
  **A note from a period whose bills were already paid is not drawn at all** —
  it is on file in the list under the ledger, but it is not part of what is
  due, and the ledger is a statement of what is due. The summary says how much
  was absorbed by payments made, so the missing lines are accounted for;
- **a date range** — two date boxes, **From** and **To**, and an **"All time"**
  button. The page opens on everything on record, so the all-time net is
  exactly the figure on the tile above it. Set a range and the ledger shows
  that period only: *"the bills not paid in this period, less the goods
  returned in it — the net due for this period"*, with *"across every period,
  ₹X is still owed"* underneath, so the two numbers cannot be confused. The
  range is **not** hard-coded to the pay cycle; the owner's 20-to-19 was only
  an example;
- **the invoice history** — every bill, newest first, with how it was paid and
  where it came from;
- **the debit notes on file** — every debit note and what it is worth, with where
  it came from and whether it comes off anything.

The debit notes used to have a table of their own. They do not any more: the
ledger carries the ones that come off, and the list under it carries the ones
that were already in a payment made — so the same rows are not shown twice on
one page.

A debit note only comes off when it still has something to come off, and that
is the same rule as everywhere else (`lib/debitNotes.js`). The ledger does not
make up a second rule for a period.

A supplier's **GST number** is on the `vendors` table (`gst_number`, added
1 December 2026). It is typed in on the Suppliers page, which is where a
supplier is added and edited — the supplier's own page only shows it.

## One name for one thing

The debit-note family is called `returns` / `returnsOpen` / `returnsCount` in
the API and in `lib/debitNotes.js` — never `credit`. The P&L side keeps the
accounting word, because there a purchase return genuinely **is** a credit
against cost of purchases.
