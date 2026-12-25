# The re-ordering layer

*What should be on its way to us right now — worked out from what we use, what
is in the rack, and how often the vendor comes.*

**The owner's ask (24 Dec 2026):** *"I want to automate the re-stocking and
re-ordering of items (both retail and kitchen ingredients). The current process
is that our Kitchen head or counter head prepares the list. The benefit is that
all retail products come from either Ambrosia or Wholegrains so it's currently
handled through a whatsapp group. I would like to move this to petpooja PO
system. For all kitchen items, since it's multiple different vendors, they are
called and informed of what is required… I need this AI layer to analyse past
sales, understand seasonal ups and downs, analyse wastage (return and logged
wastage) and prepare POs based on minimum orders set by AI based on seasonality
and weekend/weekday trends. This i believe would be a recurring AI layer. Tell
me what would be the best way to tackle this in the most effective manner."*

And the four calls that shaped it:

| The question | The answer |
|---|---|
| Where do the retail POs land? | **Draft in this app, then pushed into Petpooja's PO system on approval.** |
| How does the kitchen list reach a vendor? | **A call list in the app, per vendor, to read out or print.** |
| Who signs off? | **The kitchen head for kitchen items, the counter head for retail.** |
| Which half first? | **Retail only — Ambrosia and Wholegrains into Petpooja POs.** |

## The finding that changed the plan

**Petpooja already holds the recipe.** Its *Orderwise Consumption Report* gives,
for every order of a window, the item that was sold **and the raw materials it
consumed, with the quantities and the units** — and it is read through its own
endpoint, so a month of history is one request:

```
POST https://inventory.petpooja.com/inventory_reports/consumptionreport/
  data[ConsumedItemDetail][search_date]   "25 Nov 2026"
  data[ConsumedItemDetail][to_date]        "24 Dec 2026"
  data[restaurant_id]                      428501
```

One request for 25 Nov → 24 Dec 2026 returned **49.7 MB and 3,482 orders**.
A month is one request; the whole history is ten.

**So there is no recipe book to build**, and no need to wait for the layer to
accumulate its own history. The consumption report only reaches back to
**5 June 2026** — March, April and May answer empty — so the history is seven
months, which is still twenty-nine of every weekday.

**The same report is the recipe *and* the bill of materials**, and the two have
to agree for the numbers to be believable. They do: over the last ninety days
the bills say **₹60,761 a day** and the consumption report says **₹48,920 a
day** — the same order of size, the difference being packaging, fuel and the
things that are bought but not eaten. And the retail packs reconcile item by
item: what arrives in a day is what goes out in a day (Plum Cake 500gm, 78.7 in
against 67.6 used; Chicken Cutlet, 18.17 against 18.03; Veg Puff, 10.00
against 10.03).

## The chain, and where each part comes from

| What it needs | Where it comes from |
|---|---|
| What we use, on each day | `petpooja_material_use` — the consumption report, rolled up by day |
| What was sold | `petpooja_item_sales` — the same report, the sold side |
| What is in the rack now | `stock_items.system_stock` — Petpooja's closing stock, refreshed every night |
| Who brings what | `vendor_items` — **read out of the bills themselves** (see below) |
| How often a vendor comes | `vendors.order_cycle_days` — the middle gap between their bills |
| How long a vendor takes | `vendors.lead_time_days` — **only a person knows this** |
| What we bought, and for how much | `petpooja_purchase_items` — the bill's own batch details sheet |
| What is already on its way | `reorder_drafts` — a draft that has been approved is an order |
| Which vendor Petpooja knows | `vendors.petpooja_vendor_id` — the supplier id in Petpooja's own list |

## The bills carry their own lines — in a PDF

**Petpooja's purchase list does not say what was in a bill.** It says who sent
it, how much and when. The lines live in the bill's *batch details* sheet, a
printable PDF, and it is the only place they exist:

```
https://inventory.petpooja.com/inventory_export/generate_consumption_batch_expiry/
  <restaurant id>/<bill id>/UFU=/PU     (each part base64)
```

The sheet is a printed page with a subset font, so its text is written as
numbered glyphs. `lib/pdfText.js` reads it: the font's own ToUnicode map, then
the cell order the sheet prints in. **No library — the PDF is opened with
`zlib`, which Node has.**

The purchase list's own export does **not** carry the lines — its columns are
`From | Invoice No. | PO Reference No. | Type | Total | Payment | Paid Amount |
Invoice Date | Status | Overdue Status | Created By` — so the sheet is the way.

**This is what makes the vendor map automatic.** A vendor's goods, written down
from the bills rather than typed in by a person.

**What came out of it (24 Dec 2026):** **9,825 lines from 1,657 bills** over
180 days, and **313 packs** assigned to the vendor that actually brings them —
504 of them from Ambrosia, 123 from Wholegrains.

## The three pagination traps

**Every one of these cost a wrong number, and every one of them is the same
mistake: a client that reads a thousand rows at a time and does not say so.**

1. **The purchase list answers fifty bills to a page.** The next page is in its
   own path — `/inventories/purchaselist/page:2`, a **colon**, not `page=`. The
   window is posted again with every page, so each page is a page *of that
   window*. Without this, only 36% of the bills were read and Wholegrains had
   no packs at all.
2. **The vendor names came back as HTML entities** — `Wholegrains - The
   Baker&#039;s Hub` — so the name never matched the name we hold and that
   vendor was never found.
3. **The bills of every vendor were read in one request.** `expenses` holds
   2,825 rows and the client answers with the first thousand — the *oldest* —
   so a vendor whose bills were all in the first thousand was given a rhythm of
   eighty-one days, and a cover of eighty-two days with it.

**So: read every table a page at a time, and say so in the code.**

## A paged read is a slow read, and it does not have to be

**The page opened in twenty-four seconds on the hosted site, and the browser
gave up before it was ready.** The figures were right; the wait was not.

The reason was the shape of the read. The ninety-day window holds about
**fifteen thousand rows** of use — fifteen pages of a thousand — and each page
was asked for **after** the one before it, so the page was fifteen round trips
and each round trip is a wait. Worse, the same fifteen thousand rows were read
**twice**: once for the suggestion and once more for the shortlist of packs.

**Three things fixed it, and none of them changed a figure:**

1. **The pages are asked for together.** `readAllRows` in `lib/supabaseServer.js`
   takes the pages in one wave, using a **count** to know how many there are.
   Fifteen round trips become the time of one. The count is one cheap request
   that carries no rows; without it the read falls back to the old way.
2. **The shortlist comes out of the read the suggestion already made.** It is
   worked out by `buildPacks()` from the same figures — the two lists were
   compared and are **byte for byte the same list**.
3. **The lines are not sent twice.** The page draws `groups[].lines`, so the
   flat `lines` list was a second copy of the same 449 lines in the answer.
   Dropping it **halved the response** — 546 KB became 287 KB.

**And one more thing was wrong while it was there.** The paged reads had **no
order** — `readUsage`, `readStock` and `readLatestRates` all asked for a range
without saying which order the rows come in. A paged read with no fixed
sequence can serve the same row on two pages and miss another. They are now
ordered by the row's own `id`, which is unique in all four tables.

**The lesson, for the next table that is too big:** the distance is the cost, not
the rows. Fifteen thousand rows in one wave is the same work as fifteen thousand
rows in fifteen waves — but the first is one wait and the second is fifteen.

### One wave, and the guard that keeps it honest

**A wave of forty pages costs no more than a wave of fifteen** — the requests
go out together and the database answers them together — so the wave is asked
for in full and **the pages past the end of the table come back empty**. The
**count** rides along with the wave rather than in front of it, so it is free.

**And the wave can never quietly cut the read short.** If the last page of the
wave comes back **full**, there may be more rows than the wave held, and the
read does not stop there: it asks the count and fetches every page the count
says there is. The check on this is a test that reads the window with a wave
of **two** pages — far too small on purpose — and insists it still brings
every row.

**The wave is sized per table** (`wavePages`), with room for today and
headroom: twenty pages for the use, four for the stock, twelve for the
purchase lines. If a table outgrows its wave, the count takes over and the
read stays whole — it just costs a second wait.

### And two more waits, removed

**Each read is a wave, and the waves were in a row.** The page was four waits
deep: the use, the stock and the open orders were read, and then the open
orders were **read again** on their own. So:

- **The open orders are read once, and used for two things.** The same rows
  are the ones the page shows (the draft a person is about to approve) and
  the ones that say what is **already on its way**. They are read once, inside
  the same batch as everything else, so the page does not wait a second time
  for them.
- **A table that fits in one page is read in one request.** The count that
  says how many pages there are to be is asked for **with** the first page,
  not before it — so a table of eight hundred rows costs one round trip
  instead of two.

**And the rule that came out of it:** **only an order that has left counts as
being on its way.** A draft sitting in the app has not gone anywhere — it is
not stock we have, so it must not be subtracted from what we need to order.
Only an *approved* or *pushed* order counts.

## The rules (`lib/reorder.js`)

```
  what a normal day uses          the rate      — the mean over every day of
                                                  the window, the quiet days
                                                  included
× how busy that weekday is         the weekday factor
× how that month differs           the seasonal factor
= what today needs                 the expected daily
× how long the cover is            the cover days
= the level to hold                the minimum and the target
− what we have and what is coming
= what to order                     the suggested quantity
```

**The rate is a mean, not a median.** A pack used once in ten days is used at
0.1 a day, and a ten-day cover then asks for one pack — which is right. A
median would say zero, and nothing would ever be ordered.

**The seasonal factor is the month against the ordinary day of the year**, so
the two multiply back to the month's real rate. Measured against "the other
months" instead, a single busy month comes out at twice its true rate, and
December's order is then asked for twice over.

**The cover is the longer of the lead time and the order cycle, plus the
safety.** The lead time and the cycle are the same kind of thing — how long we
are without a delivery — so the longer of the two is the cover and the safety
sits on top of it. The lead time is **not** added on top of the cycle: the days
it takes to answer are already inside the days between one delivery and the
next.

**The safety is sized by how much the days vary**, with a floor of one day and
a ceiling of **half the order cycle**. A buffer bigger than that is a stock
policy, and not one anybody has chosen.

**The rack is never below nothing.** A count that has gone below zero is a
count of the ledger, not of the shelf: **the bills are not credited to
Petpooja's stock**, so the ledger drifts down by everything we use. Treating
that as stock we owe added the whole drift to every order — for the retail
packs, more than the order itself. The shortfall is worked out from an empty
rack and the count is carried in the working, so a person can see it.

**And what that means for the retail half, said plainly:** of the 144 retail
lines the suggestion makes, only **8** have a real rack figure behind them —
57 read zero and 79 have drifted below zero. So **the retail number is an
upper bound**: it is worked out as though the shelf were empty. That is the
honest reading of a stock list that has drifted, and it is the number the
counter head should judge until the drift is put right. The bakery packs
*are* on the stock list and *do* carry Petpooja's own raw-material id — the
id a purchase order line is written with — so what is missing is the stock,
not the entry.

**Every line carries its working**, and the page shows it under the number. A
suggestion nobody can question is a suggestion nobody will act on.

## Pushing an order into Petpooja

**The purchase order is one screen and two addresses:**

```
  GET  https://inventory.petpooja.com/inventories/purchase_order/428501/add/
  POST https://inventory.petpooja.com/inventories/purchase_order/428501/yes/
```

**The form carries its own dictionary.** Every raw material on the form arrives
with the unit it is bought in, its HSN code, its SAP code, its tax array and
its conversion — as hidden fields holding JSON keyed by the raw material's id.
So the one request that opens the form also tells us how to write a line for
every one of the things we buy. **The raw material id is the same id we hold in
our own stock list** (`stock_items.rm_id`), so a pack we know is a pack
Petpooja can be told about.

**It is written as a draft.** Petpooja's own "Save as draft" posts to the same
address with `submit_type=draft`, and that is what we use: the order exists in
Petpooja, it is visible in Petpooja's purchase order list, and nothing is
committed and nobody is notified until the counter head opens it there and
submits it. **A live order cannot be taken back**, and a button in our app
should not be able to make one.

**The number is read back, not worked out.** Petpooja answers the save with the
order's id and not its number, so the purchase order list is asked for and the
row that carries our id is read — and that proves the order is really there.

**The outlet had never used a purchase order** — the list was empty and no bill
carried a PO number — so ours are the first. Two were created while proving
the connection works (24 Dec 2026) and **both are cancelled**; Petpooja
cancels a purchase order rather than deleting it.

**The two supplier numbers** (Petpooja's own ids for our two retail vendors):
Ambrosia **1245918**, Wholegrains **1245916**. Both are on the vendor row in
the app, and a vendor without one cannot be pushed — the page says so.

## The tables

- `petpooja_material_use` — what we used, on each day
- `petpooja_item_sales` — what was sold, on each day
- `petpooja_purchase_items` — the lines of each bill
- `vendor_items` — which vendor brings which pack
- `vendors` — `kind` (retail / kitchen), `lead_time_days`, `order_cycle_days`,
  `pack_size`, `pack_unit`, `petpooja_vendor_id`
- `reorder_levels` — the minimum level and its working
- `reorder_drafts` + `reorder_draft_lines` — the draft order and its lines
- `expenses.po_reference` — the purchase order a bill came from (**Petpooja's
  bills already carry it, and the books were throwing it away**)

## The scripts

- `node scripts/backfill-consumption.mjs` — the consumption history, a month
  at a time (`--from=YYYY-MM`, `--dry-run`)
- `node scripts/backfill-purchase-items.mjs --days=N --assign` — the bills'
  own lines, and the vendor map that falls out of them. `--assign-only` works
  the map out from the bills already in the books, without opening a browser.
- `node scripts/set-vendor-rhythm.mjs` — **how often each vendor comes**,
  worked out from the middle gap between their bills

## The page

`/operations/reorder` — two tabs: **the suggested order** (by vendor, with the
working under every number, and the open orders with their approval and the
push) and **vendors & packs** (the three facts only a person knows: how long
the vendor takes, how much a pack holds, and which packs they bring — plus the
number Petpooja knows them by).

## What is not built yet

- **The kitchen call list as a printed sheet.** The same maths serves it — a
  vendor of kind `kitchen` gets a list to read out rather than a purchase
  order — but the sheet to print it on is not written.
- **The wastage allowance.** Petpooja's Wastage Report is nearly empty at the
  outlet (one entry in the window we hold), and returns do not name the item,
  so the buffer starts from the variability of the days and sharpens as the
  wastage log fills.
- **The pack size, from the bills.** How much a pack holds is still a number a
  person types, though the bills could say it: the last delivery of Plum Cake
  1kg was 120 NOS. Until it is derived, the order is not rounded to whole
  packs.
- **A cross-check against the last delivery.** The suggestion knows what we
  use; it does not yet show what the vendor last brought, which is the anchor a
  counter head would judge it against.

## One thing the layer has found

**The kitchen's recipe and the kitchen's buying do not always agree.** Petpooja
says the kitchen consumes 109 kg of whole chicken a day; the bills say 0.27 kg
a day of that material — because the chicken actually arrives marinated, from
the bakery. The suggestion therefore asks for 874 kg of a raw material the
outlet buys almost none of. **That is worth knowing and worth the layer's
attention**, and it is a question for the kitchen head rather than a bug in the
arithmetic. Every other material reconciles.
