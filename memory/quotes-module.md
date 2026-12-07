# The Quotes

The quotes are the B2B proformas. The owner used to prepare each one by hand
in a Google Sheet, export it to PDF and email it; now the team raises it in the
app and prints it.

It is its own main module in the navbar ("Quotes" — All Quotes, New Quote) and
its own card on the home page.

## The number

`PI/ATL-053/Dec26` — the prefix, the serial, and the month and year the quote
was raised.

- The serial **does not restart** with the month. One run of numbers, for ever.
- The last number the owner had handed out was **052** (`PI/ATL-052/Dec26`, the
  Guidehouse quote). So the counter is seeded at 52 and the first quote in the
  app is **053**.
- **The number is taken by the database**, not by the page — `next_quote_serial()`
  in `supabase/migrations/20261207120000_add_proforma_quotes.sql`. Two people can
  save a quote at the same moment, and one number must not be used twice.
- **A number is never given back.** If a quote cannot be written, the number is
  released only if it is still the last one out; a gap in a quote sequence is
  better than a number used twice. Deleting a quote retires its number for good.
- The number the next quote will carry is **offered before anything is saved**
  (`peek_quote_serial()`), as a preview — the number itself is taken on save.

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
  CGST, SGST, Round-off, Total. The round-off line is there because the tax is
  worked out on the subtotal and both are rounded to the paisa.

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

## The Discounted Rate column

**The column appears only when the quote has a discount.** A column that is
always there is a column that asks for a discount.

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

## What may be written

- `quotes` — one quote: the number, the date, the company, the totals
- `quote_lines` — the lines, in the order they were typed, **each with its own
  `tax_rate`**
- `quote_companies` — the companies on record, so the next quote is quicker
- `quote_counters` — the serial. **Written only by the functions**, never by the
  page.

The migrations are `supabase/migrations/20261207120000_add_proforma_quotes.sql`
and `supabase/migrations/20261207150000_add_line_tax_rates.sql`.

**Who may work with the quote book:** an administrator, or somebody holding the
`manage_quotes` permission. A quote carries our prices and a customer's GST
number, so it is not everybody's business. The permission is in Settings →
Users ("Manage Proforma Quotes"), and it is part of the Department Head preset.

## The PDF

The quote page **is** the document: it prints as it stands, with the toolbar
and the navigation taken out. "Print / Save as PDF" opens the browser's print
dialog, and "Save as PDF" is the destination — the same pattern the onboarding
packet already uses, so no library was added and it costs nothing.

"Email it" opens the mail client with the quote number and the total filled in;
the PDF is attached by hand, exactly as it is today.

## Where the rules live

`lib/quotes.js` holds the arithmetic and the rules, apart from the pages and
the routes, so every reader says the same thing about the same quote:

- `quoteNumber(serial, date)` — the number
- `quoteScopeKey(date, scope)` — which counter a quote takes its serial from
- `splitTax(rate)`, `taxDivisor(rate)` — the tax, in half
- `lineTaxRate(line, fallback)` — the rate a line is charged at
- `lineAmounts(line, taxRate)` — one line, worked out
- `hasDiscount(lines)` — whether the column appears
- `quoteRows(lines)` — the rows as they print, and the two column answers
  (`showDiscountColumn`, `showTaxColumn`)
- `quoteTotals(lines)` — the breakdown and the total, **one set of tax rows per
  rate**
- `cleanLines(lines)` — the lines, checked
- `companyKey(name)`, `addressLines(address)`, `money(value)`, `round2(value)`
- `SELLER`, `BANK`, `DEFAULT_TERMS`, `LINE_TAX_RATES`, `DEFAULT_TAX_RATE` —
  our own details, the terms the owner already put on his sheet, and the rates
  a line may be charged at

`app/components/QuoteDocument.js` is the document itself, and both the quote
page and the printer use it.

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
including the serial counter it moved.
