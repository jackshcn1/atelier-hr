# The Bills page: the same list, read two ways

The Bills page (`/finance/bills`) answers two different questions, and
they were the same page all along.

## Who do we owe?

**By supplier** — the default. One panel per supplier: how many bills are
unpaid out of how many, what is owed, what has been paid, what was
returned. The suppliers are ordered by **who we owe the most to** (the
default) or **A–Z**, for finding one supplier in a long list.

That is the list you **act** on.

## The net payable is the headline, and the working is under it

The owner, 23 Dec 2026, looking at the supplier summary: two suppliers on the
same list were **reported differently** — Wholegrains showed *₹12,82,341 less
₹2,644 returned*, Ambrosia showed *₹12,22,007* and nothing about its debit
notes — and both of them had debit notes. The difference was real, but nothing
said so, and the owner asked for more:

> *"Even if I can see the difference, I'd rather the net payable be more clear.
> The boldest red text should be the net payable… Right below the red, show,
> like a summary the working of total dues - total debit notes."*

So each supplier line now reads, in this order:

| | |
|---|---|
| **₹12,82,341** | **the net payable — the largest red on the line** |
| *₹12,84,985 dues − ₹2,644 debit notes* | **the working**, right below it |
| *₹40,874 of debit notes belong to bills already settled* | only when there are notes that did **not** come off |
| *₹7,87,957.66 paid* | what has been settled |

**The net payable is the total dues less the debit notes that come off them** —
the rule in `lib/debitNotes.js`, unchanged.

**A debit note that does not come off is named.** Ambrosia has **142 debit
notes worth ₹2,28,309** and none of them come off, because they were all
raised before 21 November, when its bills were paid. Without naming them, a
supplier with ₹2,28,309 of debit notes reads as a supplier with none at all —
which is the difference the owner saw and wanted explained.

A supplier with **no debit notes at all** is shown as its dues and nothing
more: there is nothing to subtract, and a subtraction of nothing is noise. A
supplier with **nothing owed** shows no figure and no working.

The words live in `lib/debitNotes.js` (`dueWorking`, `payableWorking`, `rupees`),
so the page and the checks cannot disagree about them. The **Still owed** card
at the top of the page carries the same working in the same words, so the card
and the list below it read alike.

**The same words are already used** on the Finance overview's *Money owed to
suppliers* panel and on a supplier's own page — the working and the settled
notes are named there too.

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
invoice for goods that have not been billed yet. There was one on the
books until **17 Dec 2026**: Koluthara Towers, invoice 931, ₹2,62,663,
dated **30 Dec 2026** and entered **10 Dec 2026**. It was a **typing slip**
— the invoice itself is dated **30/11/2026** — and the date has been
corrected. A bill dated ahead of today is still possible in principle, so
the case is not closed, but there is none on the books now.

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

The books are clean as of 17 Dec 2026 — measured, not assumed:

- **no bill is entered twice** by supplier and invoice number;
- **no bill is entered twice** by supplier, amount and date, for the bills
  that carry no invoice number (20 of them).

The entry form refuses a duplicate that is already on the sheet, naming the
bill it found. The bill-by-bill list is the check for the ones that came in
another way.

## The audit of 17 Dec 2026 — what the old data was hiding

The owner asked for a sweep of the Bills section, because the data carried
in from before the Petpooja pull had had no such look. The sweep read
**every** bill (2,474) and every standing cost, and then **read the actual
invoice photographs** off the Drive for the bills that looked wrong.

**The rent was counting July twice.** Koluthara Towers bills ₹2,62,663 a
month, and the landlord writes the month the rent is for **on the invoice**:

| invoice | the bill says | the books said | |
|---|---|---|---|
| 864 | dated 01/05/2026, **April 2026** | May | ✗ |
| 873 | dated 01/06/2026, **May 2026** | June | ✗ |
| 882 | dated 01/07/2026, **June 2026** | July | ✗ |
| 891 | dated 31/07/2026, July 2026 | July | ✓ |
| 900 | dated 31/08/2026, August 2026 | August | ✓ |
| 909 | dated 30/09/2026, September 2026 | September | ✓ |
| 919 | dated 31/10/2026, October 2026 | October | ✓ |
| 931 | dated **30/11/2026**, **November 2026** | December | ✗ |

Four bills were filed a month late, so **July carried two months of rent
(₹5,25,326)** and the books had rent in April, May, June, July ×2, August,
September, October and December — with **December's bill dated 30 December,
thirteen days in the future**. The truth is **one bill for each month from
April to November**, and December not yet billed.

**The correction was made in the accountant's sheet** — Cost From and Cost
To on the four rows, the date on invoice 931, and the two invoice numbers
(864 and 873) that were never captured — and the sheet was pulled into the
books. **The sheet is the record, so the sheet is where a correction goes.**

**July's costs were overstated by ₹2,62,663** and are now right. Every other
month carried the same money as before, under the right bill instead of the
wrong one.

**The pest control had two bills a month early.** Sequire's invoices say
"For the month of Oct 2026" and "For the month of Nov 2026" in as many
words; the books filed them a month early, because the supplier's rule
("the month before") was applied to bills that are dated at the end of the
month they cover. Both are corrected.

**Three bills were never received at all**, and no bill exists for them
anywhere — not on the sheet, not in Drive:

| | |
|---|---|
| **May 2026 electricity** | the bill dated 1 June never came. About **₹1.2 lakh** |
| **July 2026 pest control** | ₹4,248 |
| **September 2026 pest control** | ₹4,248 |

Everything else that was missing is already carried: the standing-cost list
holds broadband, marketing, pest control, rent and the rest, so a month
with no bill still carries the expected amount and says so.

**Which standing costs have no invoice, month by month** (17 Dec 2026):

| standing cost | months with no bill |
|---|---|
| **Petpooja Annual Bill** | **every month** — never invoiced |
| **Staff Accommodation Rent** | **every month** — no bill; the owner records the payment each month |
| Internal Signage Rental | April, May (invoiced from June on) |
| Digital Marketing Retainer | April, May, July, December |
| Sequire Pest Control | **July and September** (the two bills never received), December |
| Airtel Broadband | July, November, December |
| Outlet Rent | December (not yet billed), March (before the records) |

**Only the electricity is a real hole** — it is the one cost that is *not*
on the standing-cost list, so a month with no power bill carries nothing.
**And a bill pending over 90 days is not a thing here**: on 17 Dec 2026
there was exactly **one**, GREEN MALABAR TRADING, ₹5,650.02, dated 18 Mar
2026 — 274 days — and it was written off the same day. **With that done, no
bill is over 90 days any more.** The next oldest batch is **A J AGENCIES**:
72 bills, ₹33,750, the oldest from 1 October (77 days on 17 Dec) — **it
crosses 90 days on 30 December**, so it is the one to chase. After that comes
**Wholegrains** (95 unpaid, ₹10,81,892, the oldest from 6 November) and
**Ambrosia** (85 unpaid, ₹6,47,405, the oldest from 21 November).

**What the audit did not find:** no bill written twice by Petpooja, no bill
with a missing period, no bill spanning two months, no bill filed more than
62 days away from its own date, and no debit note without a bill it could
come off. **The machinery is sound; the entries were wrong** — which is
why the fix was to the entries, not to the rules.

## What the owner decided, and what is still owed

The owner was given the findings and chose, on 17 Dec 2026:

1. **May 2026's electricity is closed at the real figure — ₹1,27,711.** It
   was written into the accountant's sheet (as a variable cost, *Outlet
   Electricity*, dated 1 June, Cost From 1 May, Cost To 31 May, marked paid)
   and pulled into the books. **Its month was stated, not derived** — the
   paper bill could not be found, so only the owner could settle which month
   the power is for — and a stated period is never moved by a rule.
2. **GREEN MALABAR TRADING (₹5,650.02, 274 days) is written off.** It is
   recorded honestly as `payment_mode: 'Written off'`,
   `bank_reference: 'Written off after 274 days'`, settled 17 Dec 2026 —
   **not as a payment**. It is a Petpooja bill and the purchase refresh reads
   only the last 90 days, so the write-off stays put. **Money owed fell from
   ₹21,20,679.02 to ₹21,15,029.00** (265 unpaid bills).
3. **The Petpooja Annual Bill stays on the standing-cost list** (₹40,000 a
   year → ₹3,333.33 a month) until the owner uploads the invoice. **When it
   arrives it is recorded with a 12-month period**, so the ₹40,000 spreads
   evenly over twelve months and each month carries its share — the period
   machinery already does this for a bill that covers several months.
4. **Staff Accommodation Rent stays at ₹17,000 a month** on the standing-cost
   list, with no bill — the owner records the payment each month. The books
   already carry ₹17,000 a month for it.
5. **A J AGENCIES is left pending** — 72 bills, ₹33,750, the oldest from
   1 Oct 2026, to be chased. Touched by nothing.

**Still owed, by the owner:**

- **July 2026 and September 2026 pest control (₹4,248 each)** — to be chased
  from Sequire; no bill exists for them anywhere.
- **May 2026's power bill** — its **invoice number, the attachment and the
  date it was paid**; the books carry the invoice date as the payment date,
  which is the app's fallback for a paid bill with no date.
- **The Petpooja Annual Bill invoice** — to be uploaded and recorded with a
  12-month period.

**Electricity was deliberately NOT added to the standing-cost list.** It would
have moved power out of *cost of revenue* and into operating costs, changing
the gross margin on **every** month — and the owner chose the real figure
over an estimate.

## The bills of 17 December 2026 — what came in

Three bills came in from the owner that day, and **one of them was already in
the books** — filed against the wrong month.

### The Petpooja annual bill — ₹47,200, over twelve months

Petpooja's annual bill is split by Petpooja into **two invoices**: an advance
and a balance. Both are on the sheet now, and both are paid.

| invoice | what it is | the year |
|---|---|---|
| **CT523075** | POS subscription for a year — Atelier Pattom | ₹10,000 + 18% GST = **₹11,800** |
| **CT525157** | Petpooja Scale Plan, service plan for one year — Atelier Gitanjali | ₹30,000 + 18% GST = **₹35,400** |

**₹40,000 + 18% GST = ₹47,200**, which is **₹3,933.33 a month**. Each bill
carries a **twelve-month period**, so the money is spread evenly over the
twelve months of service it covers — March 2026 to February 2027. The service
runs to 1 March 2027, but that last day is February's service, so the cost
falls in **twelve** months and not thirteen.

**The standing cost now says ₹47,200 a year**, because that is what the year
costs. The standing-cost list carries the amount **with** the GST in it — the
pest control's does too (₹4,248 is a bill with GST already in it).

### The July pest control bill was already in the books — filed against June

TVM/0333/26-27, dated 27 July 2026, ₹4,012 — *"For the month of Jul 2026"*.
**The books already had that bill, against June**: the audit had left it
there, because the supplier's rule ("the month before") was applied to it.

Reading **every** Sequire invoice off the Drive copy showed that rule was wrong
for four of the seven:

| invoice | dated | says it is for | the books had it in |
|---|---|---|---|
| TVM/0098 | 30 Apr 2026 | **April 2026** | March ✗ |
| TVM/0164 | 31 May 2026 | **May 2026** | April ✗ |
| TVM/0274 | 30 Jun 2026 | **June 2026** | May ✗ |
| TVM/0333 | 27 Jul 2026 | **July 2026** | June ✗ |
| TVM/0462 | 01 Sep 2026 | August 2026 | August ✓ |
| TVM/0549 | 31 Oct 2026 | October 2026 | October ✓ |
| TVM/0633 | 28 Nov 2026 | November 2026 | November ✓ |

**Sequire's invoices come in two shapes.** Four of them are dated **inside the
month they cover** (April, May, June, July), one is dated on the **first of
the next month** (August), and the last two are dated inside their month again
(October, November). So no rule fits them all — which is why the four were set
**by hand**, in the sheet's own *Cost From* and *Cost To* columns.

Each of the four was moved to the month its own invoice says, and the two
invoice numbers that were never captured (TVM/0098 and TVM/0164) were written
in. The rates went up as the contract went on: ₹2,360 in April, ₹4,012 for
May, June and July, and ₹4,248 from August — which is what the standing cost
says.

### The months with no pest control bill carry nothing

**September** — the owner: *"They didn't invoice us in September. Let's skip
their expense value from the September books."* **March** has no invoice
either: the first invoice of the year is dated 30 April, for April's service,
so March had no pest control to carry. Both months are marked on the standing
cost, so they carry nothing for it. **December is not marked** — its bill has
not come yet, but it is coming.

The standing-cost page is where a month is marked: **Not expected in
September 2026**, for the month being looked at.

## The times of day, in the data

The nightly pull brings a batch in, so bills from Petpooja share one
timestamp, and the ones typed in by hand each carry their own:

| | entered at |
|---|---|
| Petpooja, one pull | one moment, shared by the whole batch |
| The accountant's sheet | the moment it was typed in |
