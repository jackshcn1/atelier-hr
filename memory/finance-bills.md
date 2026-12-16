# The Bills page: the same list, read two ways

The Bills page (`/finance/bills`) answers two different questions, and
they were the same page all along.

## Who do we owe?

**By supplier** — the default. One panel per supplier: how many bills are
unpaid out of how many, what is owed, what has been paid, what was
returned. The suppliers are ordered by **who we owe the most to** (the
default) or **A–Z**, for finding one supplier in a long list.

That is the list you **act** on.

## When did this arrive?

**Bill by bill** — one row per bill, no supplier grouping, in the order it
was **entered into the books**.

That is the list you **check**, and it answers a question the other one
cannot: *when did this arrive?*

**"Entered" is not the date on the bill.** The books keep two moments for
every bill and they are often far apart:

| | what it is | where it comes from |
|---|---|---|
| **Entered** (`created_at`) | the moment the bill came into the books | the moment it was typed in, or the moment the nightly pull brought it in |
| **Dated** (`invoice_date`) | the date on the bill | the supplier's own date |

A bill dated **ahead of today** is possible — a supplier can issue an
invoice for goods that have not been billed yet — and there is one on the
books right now: Koluthara Towers, invoice 931, ₹2,62,663, dated
**30 Dec 2026** and entered **10 Dec 2026**.

**Why the order matters.** Two copies of the same bill were entered one
after the other, so in this order they sit **one under the other** — a
duplicate is *seen* rather than hunted for. The order is by entry, newest
first, because the question is "what came in most recently?"; the other way
round is there for walking the list from the beginning.

Bills that came in at the very same moment — the whole batch from one
nightly pull — are ordered by their id, so the list reads the same way every
time it is read.

## One rule, two layouts

The rule for **which bills the filter names** is in
`lib/financeBills.js` (`billMatchesFilter`), not in the page, so the two
layouts can never answer "which bills are unpaid?" differently:

- **not paid yet** — the unpaid bills, and the debit notes, because goods
  returned to a supplier are still something the books account for;
- **paid** — the settled bills, and never a debit note;
- **debit notes** — goods sent back to the supplier;
- **all bills** — everything.

The **cells of a bill row** are written once (`BillCell`, `SupplierCell`,
`EnteredCell`, `DateCell`, `AmountCell`, `StatusCell`, `ActionCell`) and
both layouts use them, so the two lists cannot drift apart.

The **"See"** control chooses the layout and the **"Order"** control follows
it — *Owed most / A–Z* for the suppliers, *Newest entered / Oldest entered*
for the bills. Everything else is shared: the period filter, the payment
filter, the tiles, picking several bills and marking them paid under one
transfer, and the "Check Petpooja for payments" button.

## The cards are the way into the list

The four cards at the top of the page — **Still owed**, **Already paid**,
**Debit notes**, **Suppliers owed** — are **buttons**.

The owner's question after a figure is always *which bills make this up?* —
and the list below the cards is those bills. So a card names the filter that
finds them, and clicking it opens that list, says which one is open, and
brings the list into view. The card that is open says so on its face
(*Showing*, in the accent, and an accent border).

**A card and the list behind it cannot disagree.** That is the whole point of
putting the rules in `lib/financeBills.js`:

- the figure on a card is the **sum of the bills the list shows** — the money
  already paid is the money in the paid list, the goods returned are the
  debit notes in the debit-note list, and what is still owed is what the
  supplier list adds up to;
- the **suppliers owed** card counts exactly the rows its list holds, so the
  number on the card is the length of the list;
- the two layouts answer "who is owed?" the same way, because
  `supplierMatchesFilter` is the supplier-side twin of `billMatchesFilter`.

**The suppliers owed card opens the supplier list** — its figure is a count of
suppliers, so a list of bills cannot answer it. The other three leave the
reader in the layout they chose, because a bill-by-bill list answers "which
bills" just as well as a supplier list does.

**The line above the list says what is in it** — *"Showing 53 of 55 suppliers
— the ones that have been paid."* — so the reader can tell, without counting
rows, whether the list has been narrowed.

The chip row (*Not paid yet / Paid / Debit notes / Suppliers owed / All
bills*) says the same thing in plain words, so the open list can be seen from
either place.

## A page that could not load shows no figure

**A figure that is unknown must never look like a figure.**

The page fetches the bills once, when it opens. When that fetch fails — the
site being replaced under the page, the network dropping — the bills are
**unknown**, and the old page drew its four cards at ₹0 anyway. ₹0 is a
number a reader believes, and it was a lie: nothing had been read at all.

So now, when the bills do not arrive:

- the four cards are **not drawn** — no figure of any kind is on the page;
- the page says *The bills could not be loaded*, and why;
- it offers a **Try again** button;
- and it retries **once on its own**, a few seconds later, because the usual
  cause is a momentary one and by then it is over. One retry, not a loop.

The check for it is `tests/bills-page-verify.mjs` (`npm run test:bills-page`),
which breaks the API on purpose and proves that no ₹0 appears, that the page
offers the retry, and that the figures come back when the bills do.

## The times are read in IST

The books keep the moment in UTC and the people reading them are in IST.
`entryStamp()` in `lib/financeBills.js` shifts the moment and reads the
calendar fields as **UTC** off the shifted value — reading them any other
way counts the offset twice, and the page may be read on a computer set to
any timezone. The same shift is `nowInIST()` in `lib/financePeriod.js`.

## Checking for duplicates

The books are clean as of 10 Dec 2026 — measured, not assumed:

- **no bill is entered twice** by supplier and invoice number;
- **no bill is entered twice** by supplier, amount and date, for the bills
  that carry no invoice number (23 of them).

The entry form refuses a duplicate that is already on the sheet, naming the
bill it found. The bill-by-bill list is the check for the ones that came in
another way.

## The times of day, in the data

The nightly pull brings a batch in, so bills from Petpooja share one
timestamp, and the ones typed in by hand each carry their own:

| | entered at |
|---|---|
| Petpooja, one pull | one moment, shared by the whole batch |
| The accountant's sheet | the moment it was typed in |
