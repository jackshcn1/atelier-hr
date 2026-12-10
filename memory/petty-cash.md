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

## The tests must give their numbers back

`npm run test:petty-cash` and the sheet check in the finance-route suite
both write rows into the real float. **They give the voucher numbers back
afterwards**, so the owner's own petty cash book starts at EXP0001 and does
not carry a gap left behind by a test.

A number can only be given back while it is still the latest one, so the
numbers are handed back from the highest down.
