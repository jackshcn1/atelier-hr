# The petty cash voucher book

The petty cash float (`/finance/invoice-entry/petty`) keeps **two books**, and
both of them are numbered.

## The voucher number

Every entry in the float carries a voucher number:

| | what it is | the kind of entry |
|---|---|---|
| **EXP0001** | an expense | money **out** of the float |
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

## The money comes from the bank, or by UPI

**"Money came from" is two things only**: *Bank withdrawal* (the default) and
*UPI*. The till, an owner top-up and cash collected are gone — they were
never how this float is topped up.

## A bill paid by UPI is recorded as a pair

The owner paid a petty bill himself, by UPI, so **no cash passed through the
drawer**. But the expense is real and has to be counted, and the float must
not be drawn down by something that never left the cash.

So the entry is written **twice**: the expense (payment method UPI) and the
same amount coming in. The two carry a voucher number each, and the float is
left exactly as it was.

The cost breakdown counts **only the expense rows** (`lib/financeCosts.js`), so
the cost is counted once and the float is untouched. The paired top-up carries
the bill's own reference, so the two halves can be found together.

## The printable voucher

Every entry has a voucher of its own, on its own page:
`/finance/invoice-entry/petty/voucher/[id]`.

**One A4 sheet**: the logo and the title at the head, the voucher number, the
details in a ruled table, **the amount in words**, **the receipt on the sheet
when it is a photograph**, the two signatures, and the foot.

- The amount in words is how a voucher says it — Indian counting, lakh and
  crore, and the paise too (`amountInWords` in `lib/pettyCash.js`).
- **The receipt is served back from Drive by the site**
  (`/api/finance/petty-cash/receipt/[id]`), so nobody needs a Google account
  to see it and the sheet can carry it. **The file id is never taken from the
  request** — it is read from the entry, so the route can only ever hand out a
  receipt the site has on record.
- **The kind of file is written down when it is uploaded** (`receipt_mime`),
  because the sheet can only carry a photograph — a PDF is said to be on file
  instead.
- The print button waits for the receipt to load, so the receipt is not left
  off the printed voucher.
- `@page { size: A4; margin: 0 }` is at the top level of the stylesheet, not
  inside `@media print`, because that is where the print dialog looks for it.

**The old popup chellan is gone.** It opened a small window that browsers can
block, and it could not carry the receipt.

## The float may go short

An employee paid from their own hand and the cash is yet to come from the
bank. **That is a normal state, not an error** — the page says the float is
short and explains why, rather than treating it as a fault.

The ledger shows **the float after each entry** (`pettyRunningBalance`), worked
out oldest first even though the list is newest first. So the cash entry that
comes later is seen to cover the shortfall and then fill the rest.

## The tests must give their numbers back

`npm run test:petty-cash` and the sheet check in the finance-route suite
both write rows into the real float. **They give the voucher numbers back
afterwards**, so the owner's own petty cash book starts at EXP0001 and does
not carry a gap left behind by a test.

A number can only be given back while it is still the latest one, so the
numbers are handed back from the highest down.
