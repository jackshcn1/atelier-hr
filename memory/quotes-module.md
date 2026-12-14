# The Quotes

The quotes are the B2B proformas. The owner used to prepare each one by hand
in a Google Sheet, export it to PDF and email it; now the team raises it in the
app and prints it.

**The quote book now lives inside the Tools module** — the toolbox the owner
asked for, holding every tool an employee needs to use (quotes, invoice entry,
petty cash, feedback, checklists, tasks) in one window. The Tools module has its
own card on the home page, and its dropdown is in the menu on every page. The
quote book's own pages are unchanged: All Quotes, New Quote, and the document
itself. See `lib/tools.js` for the list of tools.

**A card in the toolbox is a link, not a copy.** The tool still lives where it
lived — the quote book is still the quote book, with its own rules below.

## The number

`PI/ATL-053/Dec26` — the prefix, the serial, and the month and year the quote
was raised.

- The serial **does not restart** with the month. One run of numbers, for ever.
- The last number the owner had handed out was **052** (`PI/ATL-052/Dec26`, the
  Guidehouse quote). So the counter is seeded at 52 and the first quote in the
  app is **053**.
- **The dummies are gone.** Every quote and every saved company name raised
  while the module was being built was a test — the owner cleared them all on
  8 Dec 2026, so the book starts empty again. The counter stands where it was
  (55) unless the owner asks for it to go back.
- **The number is taken by the database**, not by the page — `next_quote_serial()`
  in `supabase/migrations/20261207120000_add_proforma_quotes.sql`. Two people can
  save a quote at the same moment, and one number must not be used twice.
- **A number is never given back.** If a quote cannot be written, the number is
  released only if it is still the last one out; a gap in a quote sequence is
  better than a number used twice. Deleting a quote retires its number for good.
- The number the next quote will carry is **offered before anything is saved**
  (`peek_quote_serial()`), as a preview — the number itself is taken on save.

### The month is locked at creation

`Dec26` says **the month and year the quote was raised in**, and it never moves.
It is written into `quotes.number_month` when the quote is raised, and every
revision copies it.

So a quote raised in December 2026 and revised in January 2027 still reads
`PI/ATL-054-3/Dec26` — not `Jan27`. The month belongs to the quote, not to the
day it was last touched.

**The date on a version is its own**, and can be a different day — and a
different month. The number keeps the quote's month; the Dated line on the
document says the day that version goes out.

`monthTag(date)` in `lib/quotes.js` writes it (`Dec26`, not `DEC26`), and the
migration's backfill writes it the same way, so the two can never disagree.

## A quote can be revised

**An edit is a new version.** The quote itself does not change: it gains a
revision.

- The master is `version 0`, and it keeps the number it was raised with.
- A revision is `version 1`, `2`, ... and takes the number after the serial:
  `PI/ATL-054-1/Dec26`. **Only the master takes a number from the counter** — a
  revision reuses its master's serial, so a number is never handed out twice.
- The version number is taken by the database too (`next_quote_version()`), so
  two people revising at the same moment cannot end up with the same number.
- **The company name is locked on a revision**, because it says *which* quote
  this is and not what is on it. The address, the GST number, the date, the
  lines, the terms and the note are all editable.
- **The date starts on today** and is typed on the form — a further discounted
  version may go out days after the first quote, and it is dated the day it
  goes out.
- **The book shows the quotes, not the versions.** A row carries the master's
  number, and clicking it opens the versions underneath it — newest first, with
  the latest one marked.
- **The figures are the latest version's total.** A quote revised twice has not
  been sold twice, so adding its versions up would count the same money twice.
- **A quote stays in the period of the month it was raised in**, even when a
  revision is dated in another month — the master's date is what the book
  filters on, exactly as the quote's month is what the number says.

## A quote can be cancelled

A quote entered in error can be cancelled. **It stays on the book** with its
status showing — a quote that has been sent to a customer must never vanish.

- `quotes.status` is `active` or `cancelled`.
- **Cancelling a quote cancels every version of it.**
- **A cancelled quote is left out of the figures** — that is the point of
  cancelling it — but it is still listed in the book, marked cancelled.
- A cancelled quote cannot be revised until it is brought back.
- It can be **brought back**, because a quote cancelled by mistake is exactly
  the sort of error this is for.

## What is being looked at

The book opens on **the current month**, and a filter on top changes it:

| Period | What it shows |
|---|---|
| A month | The calendar month, with the arrows to move between them |
| Last 90 days | The last 90 days, to today |
| Last 6 months | The last six months, to today |
| Last 12 months | The last twelve months, to today |
| This year | January to today |
| All time | Everything on the book |
| Custom range | From and To, any dates you choose |

The figures say which period they are about — "Quotes in December 2026",
"Quoted in the last 90 days", "Quotes on the book".

**A quote is in the period of the month it was raised in** — the master’s own
date. A revision does not move its quote into another month, because the month
in its number does not move either.

`periodBounds(mode, options)` and `dateInPeriod(date, window)` in
`lib/quotes.js` do the arithmetic, so the book and the figures cannot disagree.


## The prices

**The prices are tax-inclusive, the way an MRP is** — what the customer pays
for one thing. This is the owner's own sheet's model: the sheet's `H13` is
`=J13/1.05`, so `J` (the price as it is typed) is the tax-inclusive one.

```
Rate (incl of tax)   what the customer pays for one thing
Rate                 the same thing before the tax — the price ÷ (1 + GST)
Discounted Rate      the same thing before the tax, at the discounted price
Amount               the rate that is billed × the quantity
```

- The tax is **split evenly into CGST and SGST** (5% → 2.5% + 2.5%), which is
  what the owner's sheet does.
- **The total is the number the customer was quoted** — the billed price × the
  quantity, tax included. The breakdown under it is made to add up: Subtotal,
  CGST, SGST, Discount, Round-off, Total. The round-off line is there because
  the tax is worked out on the subtotal and both are rounded to the paisa.
- **The final total is rounded off to the nearest rupee**, and the round-off row
  says what was added or taken off — so the customer is not billed a stray
  paisa, and the rows still add up to the total printed.

The owner's own quote — four items at 100 NOS, 5% GST — comes to **exactly
10,000.00**, with a round-off of zero. `npm run test:quotes` proves it.

## The tax type is per line

**The rate belongs to the line, not to the quote.** The owner knows a product's
price as an MRP — tax included — and the tax type of the product; the rate
before the tax is worked out from the two. So the form asks for **the MRP and
the tax type** and nothing else, and the **Rate (before GST) is worked out and
cannot be typed into**.

- The rates on offer are **5%, 12% and 18%** — `LINE_TAX_RATES` in
  `lib/quotes.js`. 5% for the food, 12% and 18% for the rest (canned juices and
  the like).
- **A quote can carry more than one rate** — the bakery at 5% and the canned
  juice at 12%. So the tax at the bottom is worked out **on each rate's own
  subtotal**, and the document breaks it out: one CGST and one SGST for each
  rate, each pair together, the way a GST invoice reads them.
- The **GST column appears only when the quote carries more than one rate** —
  with one rate the customer already knows it, and the tax at the bottom says
  so. With two, each line has to say which is which.
- A rate that is not one of ours is **refused** by the server, so the books do
  not fill up with rates nobody meant.
- `quotes.tax_rate` is gone — **the rate lives on the line and nowhere else**.
  `quotes.cgst` and `quotes.sgst` are the halves summed over the rates; the
  breakdown itself is on the lines.

## The discount

**A discount can be on each item, or on the whole bill — and it can be written as
a percentage or as an amount.** The owner asked for exactly this: *"a discount
option on the top, where we can select whether to apply a discount per item or
discount on the final total bill value… the discount on the total bill value will
also be an after tax amount… for %, the discount should be calculated on the
before tax amount."*

The two are not the same thing, and the difference matters:

| | Where it sits | The tax is charged on |
|---|---|---|
| **On each item** | Part of the line's price | What the item is sold at |
| **On the bill** | Off the total, after the tax | The full value |

- **A discount on each item is before the tax.** It is part of the line's price,
  so the GST is charged on what the customer actually pays for the item.
- **A discount on the bill is after the tax.** The GST is charged on the full
  value, and the discount comes off the total.
- **A percentage on the bill is worked out on the before-tax amount** — 10% of
  9,523.80 is 952.38, and the customer pays 9,048. A percentage on an item is
  worked out on that item's own price.
- **A value on the bill is the amount off it** — a flat 1,000. **A value on an
  item is the price it is being sold at** — "this item becomes ₹150".
- **The same choice sits over both modes** — one selector says how the discount
  is written, and the per-line input follows it.
- **The final total is rounded off to the nearest rupee**, and the ROUND-OFF row
  says what was added or taken off — so the rows still add up to the total
  printed.
- A discount bigger than the bill it comes off is **refused**, and so is a
  percentage over 100.

On the form the discount sits **under "What is on it"** — where it applies, how
it is written, and the figure as it is typed, so the owner sees what the
customer will pay before saving. The button that adds a line is **a small "+"
under the last line**, so a quote can be built in sequence without reaching
back up to the panel's head. The lines table below it **fits inside the
panel**, with no sideways scrolling — the columns are sized to the box rather
than to a minimum width. On the document it is a **DISCOUNT row under the tax**,
with the percentage under the Rate column and the amount under the Amount
column.

A quote saved before the discounts were written this way carries the price on the
line itself, and the form reads that as **a discount on the items** — so the
discount survives the next revision instead of being quietly dropped.

## The Discounted Rate column

**The column appears only when the quote has a discount on the items.** A column
that is always there is a column that asks for a discount. A discount **on the
bill** does not need it — that one prints as a line under the tax.

- One line with a discount is enough for the whole quote to carry it — a quote
  is one document, and a column on some lines and not others is worse than
  either.
- When the column is there, **a line without a discount of its own shows its
  normal rate in it**, exactly as the owner's sheet does.
- A discounted price the same as the MRP is not a discount.

## The company

The quote form **suggests the companies we have quoted before** while the name
is being typed, and choosing one fills in the address and the GST number.

- The list is `quote_companies`, keyed on a **folded** company name
  (`companyKey()`): "GUIDEHOUSE INDIA PVT LTD" and "Guidehouse India Pvt Ltd"
  are one company.
- The company writes its own name its own way, so the name is kept **as it was
  typed** — the folded key is what tells two spellings apart.
- The GST number is optional. A company with none is still quoted.

## The GST number

**The owner asked on 13 Dec 2026 whether the GST portal could be plugged in**,
so that an employee types a GST number and the legal address comes back by
itself. The honest answer is what the app does.

### The portal itself is not plugged in — and will not be

- **GSTN publishes no free, open API.** Its APIs are issued only to licensed
  *GST Suvidha Providers* (GSPs) under a signed agreement.
- **The public taxpayer search is deliberately a human form** — a captcha, a
  page for a person, no documented request format, no rate contract, no support
  obligation.
- **Automating it would be circumventing an anti-bot control**, in breach of
  GSTN's terms, brittle in the worst way (a silent break means a quote goes out
  with the wrong address), and it risks the outlet's own IP being blocked for
  its own filings.

So **nothing in this app touches the captcha'd portal.**

### What the app does instead

**The number is checked offline, as it is typed.** A GSTIN is fifteen
characters and the last one is a **check digit** computed from the other
fourteen, so a number typed by hand with one character wrong is caught the
moment it is typed. The number also says:

- **the state** it was issued in (from the first two characters),
- **the PAN** inside it (ten characters),
- **and who it belongs to** — the PAN's fourth character says *a company*, *an
  individual*, *a firm or LLP*, *a trust* and so on. **That is the sort of
  thing that is easy to get wrong when a number is copied out of an old
  invoice**, and it is worth saying out loud.

**A number that is not written correctly is refused by the server** — and the
refusal is **narrow on purpose**. Most GST numbers are two digits of state, a
PAN, a registration number, `Z` and a check digit, and **that** is the shape
the check digit can be tested on. But there are others, and they are legal: a
number on a **TAN** instead of a PAN (a tax deductor may register on one), a
**UIN** (an embassy, a UN body), a **non-resident's** number such as
`0717USA12345NF1`, a **temporary ID** or a **tax return preparer's** ID.
**None of those carries a check digit**, so the check digit cannot be tested
on them — and **refusing one would be refusing a real number**. So:

- **The ordinary shape** → the check digit must match, or the number is
  refused with the character it would have to be ("There is a typo — the last
  character should be “B”").
- **Any other shape** → let through, with a note saying it is not the usual
  format and to check it on the portal.
- **A state code we do not have on file** → said, not refused. The check digit
  covers the state code, so a number that gets that far is internally
  consistent.

**The refusal happens before a quote number is taken**, so it leaves no gap in
the owner's numbers.

**The check digit was proved against the source, not against a blog.** GSTN's
own manual uses `07AEFPA4963B1ZY` and it agrees; so do the seller's own
`32ACLFA9308E1ZL` and the customers on the books. The example on
`indianperson.com` (`27AACCM9910C1Z5`) is **wrong** — that page's weights and
its own worked answer disagree with each other — so it is not used.

**A link to the GST portal is one click away**, and the number can be copied
for pasting into it.

### The free answer, and the paid one

**Our own records answer first, and they are free.** `quote_companies` already
holds the legal name, the address and the GST number of every company we have
quoted — so a customer we have quoted before is answered instantly, for
nothing, and the address comes back from our own master.

**The automatic pull from the register is one environment variable away.**
`GST_LOOKUP_API_KEY` in the environment turns it on: the route then asks a GST
verification API run by a licensed provider (`gstinapi.in` is the one wired
up) and brings back the legal name and the registered address. **Without the
key the app is exactly as it is today** — and the route says so plainly rather
than pretending. The key needs adding to `.env.local` **and to Vercel**, and
the app redeployed, before it takes effect on the live site.

**The provider's own terms are the owner's to accept**, and the key is his —
nobody else can open the account for him.

### What this never claims

**A correct check digit proves the number is *written* correctly, not that the
business exists.** Only the register can say that. The wording on the page is
deliberately careful about the difference.

### Where it lives

- `lib/gstin.js` — **the rules of a GST number**: the check digit, the states,
  the holder types, and the one reader (`readGstin`) that everything asks.
- `lib/gstLookup.js` — **the one place that talks to the register**, and the
  one place that asks our own records first.
- `app/api/quotes/gst/route.js` — the route the form asks. `GET` with no number
  says whether automatic lookup is set up; `GET ?gstin=…` asks about a number.
  It asks for `manage_quotes`, like the rest of the quote book.
- The form and **both** quote routes (`/api/quotes` and the revision) ask
  `readGstin()`, so the three cannot disagree about whether a number is right.

## What may be written

- `quotes` — one quote: the number, the date, the company, the totals, and the
  discount (`discount_mode`, `discount_type`, `discount_value`, `discount_amount`
  — the amount **actually applied**, so the document prints the figure and not
  the instruction)
- `quote_lines` — the lines, in the order they were typed, **each with its own
  `tax_rate`** and its own discount (`discount_type`, `discount_value`)
- `quote_companies` — the companies on record, so the next quote is quicker
- `quote_counters` — the serial. **Written only by the functions**, never by the
  page.

The migrations are `supabase/migrations/20261207120000_add_proforma_quotes.sql`,
`supabase/migrations/20261207150000_add_line_tax_rates.sql`,
`supabase/migrations/20261208090000_add_quote_versions.sql` and
`supabase/migrations/20261208150000_add_quote_discounts.sql`.

**Who may work with the quote book:** an administrator, or somebody holding the
`manage_quotes` permission. A quote carries our prices and a customer's GST
number, so it is not everybody's business. The permission is in Settings →
Users ("Manage Proforma Quotes"), and it is part of the Department Head preset.

## The PDF

The quote page **is** the document: it prints as it stands, with the toolbar
and the navigation taken out. "Print / Save as PDF" opens the browser's print
dialog, and "Save as PDF" is the destination — the same pattern the onboarding
packet already uses, so no library was added and it costs nothing.

**The browser's own headers and footers are off.** Chrome prints the page's URL
and the date in the margin unless it is told otherwise, and that has no
business on a quote a customer is meant to read. The page's print stylesheet
carries `@page { margin: 0 }` — with no margin, Chrome has nowhere to put a
header and greys the "Headers and footers" option out in the print dialog. The
sheet keeps its own margin in millimetres, because the page has none.

### The letterhead

The sheet is **the owner's own proforma**, measured off the PDF he sends out:
the **Atelier by Ambrosia logo** at the top left (`public/atelier-logo.jpg`,
the logo he attached), a **golden rule** trailing down the left of the sheet
from the logo's own monogram, and the **gold band** at the foot carrying the
contact details and our name.

- **The sheet is always one A4 page** — 210 × 297 mm — however small or big
  the quote is. The logo and the rule sit at the head of it, the band is
  pinned to its foot, and the table sits in between. A quote with one line and
  a quote with twenty lines are printed on the same sheet.
- **The space between the lines and the tax belongs to the template, not to the
  quote.** It is the same on every quote, so the tax and the total always land
  in the same place on the sheet; it gives ground only when the quote is long
  enough to need it.
- **The band is one path, not two shapes.** A flat strip on the left, a curve
  that rises to a taller strip on the right — drawn as a single SVG path, so
  nothing can paint over it and the shape is the reference's own shape.
- The colours are the reference's: the band and the icons `#efbd7e`, the rule
  `#ec8a61` (the logo's own line, so the join is seamless), the body text
  `#1a1613`.
- **The rule stops 57 mm above the foot**, the way the owner's sheet has it —
  it trails down the page, but it does not run into the band.

### Our own details

The billing address, the bank details, the default terms and the contact
details on the letterhead are **ours, and ours to change**.

- They live in **one row of one table** — `quote_settings` — and the document,
  the form and the route that raises a quote all read them from there. The
  values in `lib/quotes.js` are what the owner's own proforma carried, and
  they are the **fallback**: if the row is missing or a field is empty, the
  document prints what it printed before, so a broken table can never leave a
  customer with a blank sheet.
- **The address is a list of lines**, so the seller block on the sheet breaks
  the way it is written.
- **A quote with no terms of its own carries the terms in the settings**, and
  a revision keeps the terms its quote carries, whatever the settings say.
- The route is `app/api/quote-settings/route.js` — reading needs the quote
  book, changing needs `manage_quote_settings`.
- **The form lives in the Settings module, on its Quotes tab** — the owner's
  decision (8 Dec 2026), and `app/components/QuoteSettingsForm.js` is rendered
  there and nowhere else. The **quotes landing page carries a "Quote settings"
  panel with a "Change these" link** to `/settings?tab=quotes`, so the way in is
  on the quotes page as well — but the form is in one place, not two.
- The migration is `supabase/migrations/20261208200000_add_quote_settings_and_access.sql`.

### Printing

- **A4 is the default paper.** The `@page { size: A4; margin: 0 }` rule sits at
  the **top level** of the quote page's stylesheet — not inside `@media print` —
  because that is where the browser's print dialog looks for it when it decides
  what paper to offer. Inside a media block it still applies to the page, but
  the dialog does not read it, so the owner gets whatever the printer last used.
- **The whole quote is one page.** The foot is pinned to the sheet with
  `position: absolute`, so the body's bottom padding is wasted height — it was
  58 mm and it is 20 mm now. Nothing may add to the height of the sheet when it
  is printed, so `html`, `body` and `main` have their padding and their
  min-height taken out in `@media print`.
- **The line items carry no rule of their own.** The quote keeps its box: the
  head of the table, the total and the outer frame are all still ruled. The
  lines, the tax rows, the discount and the round-off sit in the open area,
  with the vertical rules carrying on down the page — the way a tally quote
  reads. The rows that are plain carry `quote-row-plain`, which takes the rule
  above them and the rule below them away.
- **The golden rule is a border, not a background.** Chrome leaves backgrounds
  out of the print unless "Background graphics" is ticked in the print dialog;
  a border always prints. That is why the rule used to vanish the moment the
  quote was printed, and it is why the rule is checked in the test.
- **The line height is measured, not guessed.** `LINE_MM` in the document is the
  height of one line of the quote as it is now — 6.545 mm, which is the type and
  the padding with no rule of its own. It was 6.9 mm when the lines were ruled,
  because the rule was part of the line's height. If the type or the padding is
  ever changed, measure the line again and change it with it: the gap between
  the lines and the tax is measured against it, so a wrong number makes the tax
  drift down the sheet a little further with every line on the quote.
- **The proof is in the PDF's own drawing instructions.** A PDF keeps its
  content in compressed streams, so inflate them and look for the golden colour
  — that is how we know the rule is really on the printed page, and not only in
  the browser's preview.

### How the document is laid out

- **The "Rate (incl of tax)" column is not printed** — not on a discounted
  quote and not on a plain one. The Amount column is the pre-tax figure and the
  tax rows below reconcile it to the total.
- **Every figure lines up under the column it belongs to**: the CGST and SGST
  labels under the **Quantity** column, the rate (2.5%, 6%) under the **Rate**
  column, and the amounts under the **Amount** column. The quantities are
  right-aligned too, so the labels sit under the quantities.
- **The band's contact details are ours** — the email, the phone and the short
  address — and they live in `lib/quotes.js` with the seller's own details,
  because there is one place for each thing.
- **The seller's block starts one line lower than the buyer's**, so
  "ATELIER NEXT PLATE INNOVATIONS LLP" sits on the same line as the buyer's
  company name — the way the owner's own sheet had it.
- A revision prints its own number and says **"Revision 1"**, with the date it
  was revised.
- **A discount on the bill prints as a row of its own under the tax** — the
  label under the Quantity column, the percentage under the Rate column and
  the amount under the Amount column — and the round-off row below it. Both
  write the sign in front of the amount, so the sheet reads the same way all
  the way down.

"Email it" opens the mail client with the quote number and the total filled in;
the PDF is attached by hand, exactly as it is today.

## Where the rules live

`lib/quotes.js` holds the arithmetic and the rules, apart from the pages and
the routes, so every reader says the same thing about the same quote:

- `quoteNumber(serial, date)` — the number
- `monthTag(date)` — the month and year the number carries (`Dec26`)
- `revisionNumber(serial, version, tag)` — the number a revision carries
- `quoteScopeKey(date, scope)` — which counter a quote takes its serial from
- `splitTax(rate)`, `taxDivisor(rate)` — the tax, in half
- `lineTaxRate(line, fallback)` — the rate a line is charged at
- `lineAmounts(line, taxRate)` — one line, worked out
- `lineDiscountedPrice(line)` — the price a line is sold at, after its discount
- `hasDiscount(lines)` — whether the column appears
- `quoteDiscount(body)` — the quote's discount, as the server reads it
- `invoiceDiscount(subtotal, discount)` — the amount off the bill, and how it is
  worked out
- `quoteRows(lines)` — the rows as they print, and the two column answers
  (`showDiscountColumn`, `showTaxColumn`)
- `quoteTotals(lines, fallback, discount)` — the breakdown and the total, **one
  set of tax rows per rate**, with the discount on the bill and the round-off
- `cleanLines(lines)` — the lines, checked
- `groupVersions(quotes)` — the quotes with their versions, and which is the
  latest one
- `quoteFigures(masters)` — the figures, off the latest version, with the
  cancelled ones left out
- `periodBounds(mode, options)`, `dateInPeriod(date, window)` — the period
- `companyKey(name)`, `addressLines(address)`, `money(value)`, `round2(value)`
- `SELLER`, `BANK`, `DEFAULT_TERMS`, `LINE_TAX_RATES`, `DEFAULT_TAX_RATE`,
  `DISCOUNT_MODES`, `DISCOUNT_TYPES` —
  our own details, the terms the owner already put on his sheet, the rates
  a line may be charged at, and the two lists a discount may be written in

`app/components/QuoteDocument.js` is the document itself, and both the quote
page and the printer use it.

`app/components/QuoteForm.js` is the form — **one form for both a new quote
and a revision of one**, so the two can never drift apart. The month picker is
`app/components/MonthPicker.js`, shared with the finance pages.

## There is deliberately no product catalogue

The owner was asked whether the quote form should suggest products with their
prices, and said no: *"a lot of these items are new most times (eg. canned
juices and such)"*. **The items change from quote to quote**, so a catalogue of
them would be out of date before it was useful. The lines are typed freehand.

What is remembered is the **company** — that is what repeats, and it is what
the form suggests.

## The proof

`npm run test:quotes` — the rules (no database) and the real books (the
routes, a real signed-in session, a real browser), cleaning up after itself,
including the serial counter it moved. It covers the revision, the locked
month, the cancellation, the period filter, the discount on the bill and on the
items, the document's alignment and the print rule.

The owner's own sheet is the anchor: four items at 100 NOS and 5% GST come to
**exactly 10,000.00**, and the Guidehouse sheet — the same four items at 261
NOS — comes to **26,100.00**. Both are proved by the test.

**Anything that raises a quote has to put the counter back** — and it must
**read the counter before it raises the quote**, not after. Read after, the
counter already holds the number the test quote just took, and putting that
back is putting back nothing: the owner's numbers grow a gap that no one can
see. The test run now fails loudly if the counter is not put back, and says
which quotes still hold numbers past it.

`npm run test:gstin` — the rules of a GST number (the check digit, the states,
the PAN, the holder types) and the quote book's answer to one: a malformed
number is refused by the real route **without taking a quote number**, a right
one is accepted and written cleanly, a customer already on file is answered
from our own records, and the page says what it says while the number is being
typed. It raises its own quote and takes it away afterwards, and puts the
serial counter back.
