# The petty cash voucher book

The petty cash float (`/finance/invoice-entry/petty`) keeps **two books**, and
both of them are numbered.

## The voucher number

Every entry in the float carries a voucher number:

| | what it is | the kind of entry |
|---|---|---|
| **EXP0001** | an expense | money spent — **out of the float** if it was paid in cash |
| **CAS0001** | a cash entry | money **into** the float |

They are numbered separately because they are two different books: what the
float was spent on is one, and what was loaded into it is another. A chellan
for ice is EXP0001; the cash that paid for it is CAS0001.

**The number is taken by the database, not worked out by the page.** Two
people can save an entry at the same moment, so the serial has to be taken in
one step — `next_petty_voucher` — or two entries would carry the same
voucher. The same rule the quote numbers follow.

A number is given back (`release_petty_voucher`) **only when nothing at all
was written**. Once the receipt is in Drive under a number, that number is
spent and is not given back: the book shows it as used.

`lib/pettyCash.js` says how a serial is written out — four digits, so the
numbers line up in a column. Past 9999 the number grows (`EXP10000`) rather
than starting again.

## Every entry has one, whichever way it came in

A petty entry can arrive from two places:

- **the site's own form** — `app/api/finance/petty-cash/route.js`
- **the accountant's sheet** — `lib/invoiceSheet.js` (`writeInvoiceSheet`)

Both take a number from the same counter, so the book is one book. A sheet
row that is edited later keeps the number it already had — the voucher is
not reissued.

## The receipt

An entry can carry its **receipt**: a PDF or a photograph, ten megabytes at
the most. It goes into a **Drive folder of its own**,
`Atelier - Petty cash receipts` — **not** the accountant's invoice folder,
because a receipt for ₹200 of vegetables is a different record from a bill.

Each file is **named after its voucher** (`EXP0042-ice-receipt.pdf`), so the
folder reads as the voucher book and a receipt can be found by its number.

Because the file needs the number in its name, **the details and the receipt
go up in one request** — the route takes the serial, uploads the file, and
writes the entry. Two separate requests would have meant the file had to be
uploaded before the number was known.

## The float is the cash in the drawer

The owner said it plainly: *"if an expense is registered paid by anything other
that 'Cash', don't reduce from Balance in the Float (as the float only shows
cash in drawer for float)."*

So the float moves on three cases, and only three:

| Entry | What it does to the float |
| --- | --- |
| A cash entry | **+** the amount — money loaded into the drawer |
| An expense **paid in cash** | **−** the amount — cash came out of the drawer |
| An expense paid any other way | **nothing** — no cash went near the drawer |

An expense paid by UPI, by card or by bank transfer is still a **cost** and is
still counted against the month — it just does not draw on the drawer.

An expense that says nothing about how it was paid is treated as **cash**:
petty cash is cash, and the drawer is the thing being counted.

**The rule lives in one place** — `lib/pettyCash.js`, in `floatEffect()` and
`isCashPayment()` — and the page, the route and the checks all read it from
there, so they cannot disagree about what the balance is.

The ledger's columns say the same thing in words: **"Into the float"**, **"Out
of the float"** and **"Float after"**. An expense paid another way shows its
amount against *"not from the drawer"* and nothing against "Out of the float",
so the columns still add up.

## A cash entry does not say where the money came from

There is no "Money came from" field — not on the form, and not on the printed
voucher. The owner: *"for Cash entry, let's skip the Money Came From field all
together."*

The float is the cash in the drawer, and cash in the drawer is a cash entry,
whatever route the money took to get here. So the form asks for the amount,
the date and what it was for, and the voucher says **"Cash loaded"**.

## A bill paid by UPI is recorded on its own

It used to be recorded as a **pair** — the expense, and the same amount coming
in — because that was how the float was kept unchanged: the owner paid the
bill himself, so no cash passed through the drawer, and the float must not be
drawn down by something that never left the cash.

**The rule itself now keeps it unchanged**, so the pair was taken away: one
row, one voucher number, and no top-up that never happened. The route's answer
no longer carries a `pair`.

The cost breakdown counts **only the expense rows** (`lib/financeCosts.js`), so
the cost is counted once — and it did so before as well, because the paired
top-up was a deposit and not an expense.

## The printable voucher

**There is one printable, and it is the cheque-sized one.** Several vouchers on
one A4 sheet, each the size of a bank cheque.

The owner asked for it: *"make it so multiple vouchers fit into an A4 sheet.
For a simple ₹10 purchase, I don't want a full A4 sheet printed… we can click
and select which all vouchers need to be printed in bulk and the system auto
aligns them as individual vouchers (as many as will cleanly fit in an A4 —
normal voucher size, almost like a bank check)."*

So the ledger has a **box beside each entry**, and the picked ones are printed
on `/finance/invoice-entry/petty/vouchers?ids=…` — **each voucher the size of a
bank cheque**, packed onto the sheet: **two across, five down, ten to a sheet**.

- **The sheet is A4 (210 × 297mm) with a 10mm margin**, so 190mm is left across
  and 277mm down. Two tiles of 92mm with a 6mm gap between them fill the width
  exactly; five rows of 52mm with 4mm gaps fill the height. **The arithmetic is
  checked, not trusted** (`voucherGridFits()`): a tile a millimetre too wide
  would push the second column off the paper, and a row too tall would push the
  fifth row onto a second sheet — so the sheet would carry nine and the tenth
  would be alone.
- **The numbers live in `lib/pettyCash.js`** (`VOUCHER_SHEET`, `VOUCHER_TILE`)
  and the page sets them from there, so the layout and the arithmetic cannot
  drift apart.
- **A voucher that does not fit is not lost** — it goes onto the next sheet
  (`packVouchers`), and each sheet says which it is ("Sheet 1 of 2") so a pile
  can be put in order.
- **The order is the order the entries were written in** (oldest first), the
  same order the float is read in.
- **The size never changes.** The grid is fixed — ten positions — so picking six
  prints six at exactly the same size and leaves the other four positions
  blank. The owner was explicit: *"Keep the size of the vouchers standard, just
  leave blank space on the rest. Just because there is blank space, don't
  generate larger vouchers."*
- **The signatures are on it.** An **expense** carries two — *Issued by* and
  *Received by*. A **cash entry** carries one — *Cash received by*.
- **The receipt is not printed.** The owner said *"the attached receipt doesn't
  need to be on the printout… just a digital record will do"*. The receipt stays
  attached to the entry, is opened from the ledger, and **the site serves it
  back from Drive** (`/api/finance/petty-cash/receipt/[id]`), so nobody needs a
  Google account to see it. **The file id is never taken from the request** — it
  is read from the entry, so the route can only ever hand out a receipt the site
  has on record. **The kind of file is written down when it is uploaded**
  (`receipt_mime`).
- **The amount in words is on it** — Indian counting, lakh and crore, and the
  paise too (`amountInWords` in `lib/pettyCash.js`).
- **The wordmark is written out, not printed from the logo**, because a picture
  that has not loaded yet prints as a blank space.
- `@page { size: A4; margin: 0 }` is at the top level of the stylesheet, not
  inside `@media print`, because that is where the print dialog looks for it.
- The print dialog opens by itself when the page is ready; a browser that will
  not open it on its own leaves the sheets on the screen with the button there.

**The one-voucher page is gone.** There was a page at
`/finance/invoice-entry/petty/voucher/[id]` that printed a single voucher on a
full A4 sheet, with the receipt on it. The owner said: *"I don't understand the
need for the full A4 sheet one. All vouchers are now in smaller sizes within the
A4 sheet."* **A voucher that can be printed two different ways is a voucher that
can be printed the wrong way** — so there is one printable now, and the old
address **redirects** to the sheet with that one voucher on it. The row's own
"Print voucher" link is gone too: **the box beside the entry is the one way to
print**. The route that read one entry on its own went with it; the ledger is
read once, and the receipt route still reads the entry it serves.

**The old popup chellan is gone.** It opened a small window that browsers can
block, and it could not carry the receipt.

## The float may go short

An employee paid from their own hand and the cash is yet to come from the
bank. **That is a normal state, not an error** — the page says the float is
short and explains why, rather than treating it as a fault.

The ledger shows **the float after each entry** (`pettyRunningBalance`), worked
out oldest first even though the list is newest first. So the cash entry that
comes later is seen to cover the shortfall and then fill the rest.

## A mistake in the float is put right by an administrator

The owner, 20 Dec 2026: *"Make petty cash entries editable by the super-admin
(only by admin). So if there are any corrections or mistakes, this can be
corrected by an admin."*

Two things were asked and both were answered:

- **the kind of an entry is fixed** — a cash entry and an expense are two
  separate books (CAS0001 and EXP0001), so the kind may not be changed, only
  the details;
- **removing too** — an administrator may also take an entry out of the float
  altogether.

### What may change

The amount, the date, who it was paid to, what it was for, the category, how
it was paid and the receipt reference — and nothing else. **The voucher number
is not changed** (it is the entry's identity, and a number is not reissued)
and **the receipt is not changed** (the file sits in Drive under the voucher
number, and a correction does not move it).

The list lives in `lib/pettyCash.js` (`PETTY_CORRECTABLE`), so the route, the
page and the checks cannot disagree about what an administrator may change.
`pettyCorrections(before, after)` says what a request actually changed — a
field the request does not name is left alone, and a field that is the same
before and after is not a change and is not recorded. The amount is compared as
a number, so ₹450 and ₹450.00 are the same money.

### Where the record is kept

**One table for both** — `petty_cash_corrections` (migration
`20261220120000_petty_cash_corrections.sql`). A correction is one row per
field that changed; a removal is one row carrying the entry's own figures, who
took it out and why.

A removal is a **hard delete**, not a cancelled flag. A flag would have to be
excluded from the float, the running balance, the cost breakdown, the
forecast, the P&L and the dashboard — the "computed two ways" trap. A removed
row is gone from every computation by construction.

**A removed entry's voucher number stays spent** — the book keeps the gap.
`release_petty_voucher` can only give back the latest serial, so it cannot be
returned reliably.

**The receipt file stays in Drive.** A signed receipt is never deleted.

### Who may do it

Only an administrator: the permission is `edit_petty_cash`, in
`lib/permissions.js` under Finance, with `adminOnly: ['write']` — so it
cannot be given away in the access matrix, and the route checks
`canAdminOnly()` as well. The float is the cash in the drawer, and a change to
it is a management act, not a biller's.

### The accountant's sheet is the record of its own rows

**A sheet-sourced entry cannot be corrected in the app** — the route answers
409 and says it is corrected there, because the sheet is the record of its
rows and the next pull would put the sheet's figures back over any
correction. The same rule the bills follow.

### One form, not two

The ledger page's form switches into "correcting voucher EXP0042" mode — the
same form, with the kind toggle locked, the receipt box hidden, a **Why?**
field and a Cancel. The corrections are shown under each entry, and the
entries taken out of the float are listed at the bottom — because a removed
entry has no row left to carry the note, and that is what lets the drawer be
counted against the float.

The route's answer tells the page what the person may do (`canEdit`), so the
controls it draws are the controls that are allowed.

## The tests must give their numbers back

`npm run test:petty-cash` and the sheet check in the finance-route suite
both write rows into the real float. **They give the voucher numbers back
afterwards**, so the owner's own petty cash book starts at EXP0001 and does
not carry a gap left behind by a test.

A number can only be given back while it is still the latest one, so the
numbers are handed back from the highest down.
