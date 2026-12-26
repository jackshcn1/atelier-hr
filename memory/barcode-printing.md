# The barcode printer

*How a label for the shelf is printed, what is on it, and the second sticker
that goes on the box.*

**The owner's ask (21 Dec 2026):** *"I need a barcode printing tool. Basically,
Petpooja has the short codes for these items which should be converted to the
respective barcode. What I will need on the barcode: 1. Name of outlet: Atelier
by Ambrosia 2. Item Name 3. MRP (optional) 4. Atelier Outlet Price 5. Batch
Number (optional) 6. Ingredients (optional) 7. Date of Manufacturing (optional)
8. Best Before (optional)… When we select menu item, short code (which is then
converted to barcode) is automatically updated there. Then they will have the
option to select how many stickers they require and which all details they need
in the barcode print. Once selected and finalised, make it ready to be sent to
printer (Zeprint ZP401 Direct Thermal Printer | 4-Inch Desktop Label Printer
with 203 DPI Resolution & Up to 152 mm/s Printing Speed | USB & Bluetooth
Connectivity for Shipping Labels, Barcodes & Waybills)… While I mentioned
barcode, I'm also okay with QR code if that's easier as both my readers are 2d."*

**And the second ask (22 Dec 2026):** *"for some items, there is absolutely no
details on the box. So, we would have to print the mandatory details on the
sticker itself. I'm thinking that would be too crowded for a 4 x 2 sticker. In
such cases, I'm thinking of adding a toggle button. When we toggle this button,
the system understands to generate a second sticker for each barcode… 1.
Manufactured by (always fixed — two options): Ambrosia The Classic Bakehouse,
Krishna Complex, Bakery Junction, Trivandrum +91-9497442211 OR Wholegrains
The Baker's Hub, Kinfra Industrial Park, Menamkulam, Trivandrum 2. FSSAI
License No (always fixed): 11316001000790 3. Ingredients (entered per item) —
let's remove this as an option from the base barcode 4. Nutrition Information
(entered per item)… Thing we forgot to include from the other barcode — Net
Weight… after each barcode is layed out, lay out the secondary print."*

## The two stickers

**A price label (Label 1) and a details sticker (Label 2).**

The owner (22 Dec 2026): *"for some items, there is absolutely no details on the
box. So, we would have to print the mandatory details on the sticker itself. I'm
thinking that would be too crowded for a 4 x 2 sticker."* — and then, the same
day, the two of them drawn out:

**Label 1 — the bare minimum, and every product has it:**

1. the product's name — from Petpooja;
2. the **MRP** — from Petpooja, the price configured for Swiggy;
3. the **outlet price** — from Petpooja's base price, optional;
4. the **batch number** — *mandatory*, typed in each time;
5. the **date of manufacturing** — *mandatory*, typed in each time;
6. the **best before** — *mandatory*, typed in each time; and
7. **who markets it** — always the same: *Atelier Next Plate Innovations LLP,
   Koluthara Towers, Pattom, Trivandrum, Kerala*.

**Label 2 — only where the box has none of this already:**

1. the **net weight** — *mandatory*, from Petpooja, editable;
2. the **ingredients** — optional, from Petpooja, editable;
3. the **nutritional information** — optional, from Petpooja, editable;
4. **who made it** — one of two fixed addresses;
5. the **FSSAI licence number** — which follows the maker; and
6. the **customer care** — which follows the maker too.

| | the maker | the FSSAI licence | the customer care |
|---|---|---|---|
| **Ambrosia** | Ambrosia, The Classic Bakehouse, Bakery Junction, Trivandrum | `11316001000790` | ambrosiathecbh@gmail.com · 9497442211 |
| **Whole Grains** | Whole Grains, The Baker's Hub, Plot No. 41 KINFRA Small Industries Park, Menamkulam, Kazhakoottam, Trivandrum | `11315001000343` | wholegrainsmail@gmail.com · 9388343568 |

**The details sticker carries the item's name** (so it can be matched to its
box) **and no barcode** — two barcodes on one box would be counted twice by the
scanner on the Stock Checking page.

**The order is the owner's:** *"after each barcode is layed out, lay out the
secondary print"* — so three products are six stickers, price then details,
price then details, price then details. The rule is `labelPrintOrder()` in
`lib/label.js`, so the page and the checks cannot disagree about it.

**The print waits for what is mandatory** — the batch number, the two dates and
the MRP on the price label, and the net weight on the details sticker. The
ingredients and the nutrition are optional on Label 2, so they do not hold the
print up.

## Where Petpooja keeps the details

**The ingredients and the nutrition are on the item itself**, in a `nutrition`
block beside the price:

```json
"nutrition": {
  "sodium": { "unit": "mg", "amount": 93 },
  "protien": { "unit": "g", "amount": 20 },
  "calories": { "unit": "kcal", "amount": 1300 },
  "totalFat": { "unit": "g", "amount": 6 },
  "totalSugar": { "unit": "g", "amount": 31 },
  "ingredients": "Refined wheat flour, sugar, butter…",
  "per_product": { "unit": 1, "amount": 100 },
  "carbohydrate": { "unit": "g", "amount": 120 }
}
```

The numbers are turned into the words a label uses by `nutritionText()`.

**Every nutrient is printed, in the order the food label rules ask for** —
energy, total fat, sodium, total carbohydrate, total sugars, protein. **The
salt and the sugars were missing**: the label used to print the energy, the
protein, the fat and the carbohydrate only, so a compliance sticker went out
with an incomplete panel. Two of the six products have no sodium in Petpooja
at all, and for those the panel carries what Petpooja holds.

**Petpooja's item master has no net-weight field.** Its API for an item carries
the code, the price, the description and the nutrition, and nothing that says
how much is in the pack. But **Atelier names every packaged product with its
pack size** — *"Luscious Plum Cake [800 G]"*, *"Plum Cake [500 Gm]"*, *"Plum
Cake 400 Gm"* — and **that is the pack size**, so `netWeightFromName()` reads it
out of the name: the bracketed size wins, and where there is no bracket the last
size in the name is the one. **370 of the 883 codes carry one.**

**The details come down with the codes**, in the same read, and are kept on the
barcode book (`stock_barcodes.ingredients`, `.nutrition`, `.net_weight`, added
by `20261222110000_add_label_details.sql`). **A detail that was not read is
left as it was** — the same rule as the prices.

### How much of it there is to pull

**Petpooja holds ingredients and nutrition for 8 of its 890 products** — read
straight from Petpooja on 25 December 2026 with the app's own reader, all 890
channels answering. Every one of the eight came down, and the ninth code in
our book is the **second code for one of those eight** (`QB102` for the
`CA550` Pineapple Jam Roll), which correctly carries the same details. The
other 882 products have an **empty nutrition block**, so there is nothing to
pull and the boxes come up empty.

**So an empty box says so.** The hint under the field used to read *"From
Petpooja, and editable."* under an empty box, which reads as a pull that is
broken — and the owner's words were *"You're not pulling ingredients and
nutritions from petpooja for the barcode 2 (2nd sticker)."* **Now it says what
is true:** *"Nothing has come down from Petpooja for this product — type it
here, or sync from Petpooja."*

### What the employee types is not remembered

**There is no save path for the ingredients and the nutrition.** The only route
on the barcode book is a `GET`; the two writes that exist are the **sync**
(which fills the details from Petpooja) and the **binding** (which remembers
what a code means). So what a person types into the details sticker is held in
the page for that print and **is gone the next time the product is picked** —
it has to be typed again for every print of that product.

**That is the other half of the owner's ask.** *"I need those to autopopulate
in the system based on whats there in petpooja"* is Petpooja → us, and that
half works for the eight products Petpooja holds. **Us → us is the half that
is missing:** a detail typed once should come back on the next print.

### The test string that is really in Petpooja

**`CA231` "Luscious Plum Cake [800 G]" holds the ingredients
`Testing 125123123, testing 12312, testing 123123`** — in **Petpooja itself**,
in the item's own channel record, read back from Petpooja on 25 December 2026.
It came down with the sync and it is in our book. **Print a details sticker for
that product and that text goes on a compliance sticker.** It is a line to fix
in Petpooja, not in this app.

### One product, two codes

**The menu read returns each product once, under one of its codes.** Two
products in the books answer under two codes each — `CA550`/`QB102` (Pineapple
Jam Roll) and `CH198`/`GH853` (Christmas Hamper) — because Petpooja changed the
short code and the books still carry the old one.

**So a code that points at a product we have just read takes that product's
details and prices** (`writeBarcodeBook()`). Before, the second code kept a
nutrition panel from months earlier — one that was missing the salt and the
sugars — while the other code for the same product had them.

### A code with a bracket in it

**The books hold codes like *"126 (A)"*.** The search's `or` filter reads a
bracket and a comma as its own punctuation, so they are taken out of the
pattern — and **the cleaned pattern no longer matched the code it came from**,
so typing that code found nothing. The code is now looked for on its own, with
no cleaning at all.

## The four answers that shaped it

| The question | The answer |
|---|---|
| Code 128 or QR? | **Code 128B** — it is the standard for an alphanumeric code, it prints narrow on a 25 mm roll, and every 2D scanner reads it. The owner accepted either. |
| What is the MRP? | **The delivery apps' price.** *"Basically what is in Swiggy Ambrosia / Zomato / Swiggy Atelier will be the MRP. The base price will be outlet price."* |
| How does the label reach the printer? | **The browser's own print dialog** — *"Print from the browser. The printer is connected to another device."* |
| Who may print? | **Everybody.** The **sync** stays with the administrator (`refresh_stock_items`). |

## The flow

1. **Sync with Petpooja** — the codes and the prices are the latest. It calls the
   **existing** refresh route (`/api/stock/refresh`), so there is one place that
   reads Petpooja.
2. **The roll** — eight common rolls, from 50×25 mm to 101×152 mm. The size is
   across the roll and along it.
3. **The item** — type the name (or the code); the list suggests from what
   Petpooja last told us, and choosing one fills the code and the two prices.
4. **How many, and which details** — the five optional fields of the price
   label, and the values typed in.
5. **The details sticker** — the switch, the maker, the ingredients and the
   nutrition information. Off by default, because most products do not need one.
6. **Print** — the browser's dialog, one sticker to a page, at the roll's size.

## What is on the label

**The outlet's name, the item's name, the outlet's price, the MRP, the barcode
and the code underneath it** are always there. **The batch, the ingredients, the
date of manufacturing and the best before** are optional, and are typed in —
**no Petpooja item carries ingredients** (0 of 881 do), so there is nothing to
pull them from.

## The code is Petpooja's own short code

**The barcode is the short code the billing module already holds** — `PC465`,
`A465`, `PC0089`. So **one code serves both the shelf and the count**, and the
Stock Check page scans the same bars the printer makes.

**The encoder is written by hand** (`lib/barcode.js`): the 107-pattern table,
the start symbol, the checksum, the stop, and **a decoder that reads the bars
back**. The round trip is the proof — the encoder is not trusted because the
table looks right, but because what it draws can be read back as the code it
was given. The module count is checked against the standard (`11 + 11×(n+1) +
13`).

> **The bug worth remembering:** the start symbol was counted in the checksum
> but not encoded — the bars were drawn without it, and the checksum was right
> for a different barcode. **A checksum that is right for the wrong bars is
> worse than no checksum**, because it says "this is correct".

## The prices

**Petpooja has no MRP field and no area pricing.** It prices an item once for
the outlet and again for the delivery apps, and the apps' number is the higher
one. So:

- **the outlet price** — the base price, and what the outlet charges;
- **the MRP** — the **highest** of the apps' prices (Zomato, Swiggy_Ambrosia,
  Swiggy_Atelier), because that is the number the item is listed at.

**The apps are found by their names** in the channels, and **one item that will
not answer does not cost the other 879 their prices** — a single unreadable
item leaves its own price as it was.

Both prices may be **typed over** on the page, because a price on a label is a
promise.

## The MRP is worked out three ways

The owner (21 Dec 2026): *"Where we have the MRP price, provide the option to
increase by a set % or set a new custom size. The reason I mention that is
because in most cases, we just do a markup % over normal price when deciding
Swiggy/Zomato price. Round that to the nearest zero (eg. 256 to 260 or 254 to
250)."*

So the employee chooses:

1. **As Petpooja has it** — the apps' price, untouched (₹478.80).
2. **A markup over the outlet's price** — *"normal price"*, so ₹380 at 25% is
   ₹475. **And the result is rounded to the nearest ten** — so the label
   carries **₹480**.
3. **A price of its own** — typed in.

**The rule lives in `lib/label.js`** (`mrpFor()`, `markedUpPrice()`,
`effectiveMarkup()`, `roundToNearest()`), so the number in the box and the
number on the label cannot disagree.

**The percentage starts as the one Petpooja's own MRP stands for** (₹380 →
₹478.80 is 26%), so the field is never empty and never a guess — and once the
employee types a percentage of their own, that one stands for every item after
it.

**The label says "Outlet Price", not "Price"** — it carries two prices, so the
one the outlet charges is named for what it is.

> **The bug worth remembering:** `Number(null)` is `0` and `Number('')` is `0`.
> So a percentage nobody had filled in read as *no markup at all*, and the
> label would have carried the outlet's price as its MRP — a silent wrong
> number on a shelf. **A blank is not a zero.**

## The label is laid out at the roll's true size

**Millimetres, one label to a page, `@page { size: Wmm Hmm; margin: 0 }`.** The
preview on the page is the same drawing that is printed, at the same
millimetres — so what the employee sees is what comes out of the printer. The
printer is a **Zeprint ZP401** (4-inch, 203 DPI, USB and Bluetooth), so
**8 dots to the millimetre**, and the media size is set **once in the ZP401's
own driver**.

**The print area is portalled onto `document.body`**, so what the printer is
given is the label and nothing else — content that is merely invisible still
takes up room, and every room it takes is a blank page. The portal needs the
document, and the server has none, so it is drawn only after the page has
mounted.

## The label fills its own height

**The owner's words (22 Dec 2026):** *"it looks like all the details are cramped
to the top and lot of space at the bottom. Is there a better way to align
dynamically as each component is selected?"*

**It was a plain block, so every line sat at the top and a quarter of the label
was empty** — **53 px of the 193 px** of a 4 × 2 label. Now the label is a
**column** (`display: flex; flex-direction: column; justify-content:
space-between`):

- the outlet's name and the item's name at the top;
- **the barcode in the middle, and it grows into the room that is left over** —
  the bars get taller and **the bar widths never change**, because that is what
  the scanner reads. It may **double its height** and no more; past that it
  would be a picture rather than a barcode, and the room that is left is
  shared out between the blocks;
- the code, the prices and the **"Marketed by" section** at the bottom — the
  last of them with **a rule above it**, so it cannot be read as part of the
  line above it and cannot be missed.

**So when a component comes or goes — the MRP off, the batch off, a different
roll in the printer — the column closes up and opens out by itself.** There is
no hole at the bottom and nothing is crammed at the top.

**The measurements live in `lib/label.js`** (`priceLabelLayout()`,
`detailsLabelLayout()`), so the page draws them and the checks test them.

**The details sticker fills its height the same way**, and its lines are in
**three sections** — *what the product is*, *what is in it*, *who made it* —
with a rule above each but the first, so it reads as a document and not as one
long list. **A section with nothing in it is not drawn at all**, and **a rule
needs room, so the smallest roll (25 mm) carries the words and nothing else.**

> **The lesson worth keeping:** the label looked *right* — the wording, the
> barcode, the price — and was still wrong, because it was a block and not a
> column. **A layout that does not fill its box is not proved by reading it.**

## The outlet price is optional on the label

**The owner (22 Dec 2026):** *"Make Outlet price also optional. Basically, if i
only want to show MRP, make that possible with the possibility of disabling
outlet price."*

**It was on his own list as optional all along** — *"3. Atelier Outlet Price -
(optional - prefilled from base price from petpooja)"* — and the label printed
it every time. Now there is a switch beside the outlet price field — **"Print
the outlet price on the label"**, on by default — and the row carries the MRP
alone when it is off.

**This is about what is printed and nothing else.** The outlet price is still
what the outlet charges, the MRP is still worked out from it (in the markup
mode), and the books are untouched: the field still holds 1300 with the switch
off, and the MRP still says 1640.

**The rule lives in `lib/label.js`** (`priceLabelRows()`) — the price row of the
price label, in the order it is printed, with the outlet price marked as the
one that is in bold. **`ALWAYS_ON_FIELDS` no longer carries `outlet_price`** —
it is not on every label any more.

## One sync, one book

The codes and the prices live on **the barcode book** (`stock_barcodes`), with
`outlet_price`, `mrp` and `menu_category` added by
`20261221100000_add_label_prices.sql`. The tool's **Sync with Petpooja** button
calls the **same** refresh route the Stock Check uses — **one place reads
Petpooja**, and the two features cannot disagree about a code.

**The menu read moved out of `lib/stockPetpooja.js` into `lib/petpoojaMenu.js`**,
because two features need it now.

## Setting the printer — the scale is the setting that is got wrong

**The label is laid out at exactly the roll's size, and the PDF that comes out
of it is that size too** — for the 4 × 2 roll, the PDF's page is **101 × 51 mm**
(286.4 × 144.96 pt), and it holds the label and nothing else. **That was
checked on the file itself, not assumed.** (The 3 × 2 roll gives 76 × 51 mm.)

**What goes wrong is on the way to the printer.** Something scales the page
**up** — the PDF viewer's "scale to fit" (a small page is enlarged to fill the
paper), or the printer driver's "fit to printable area" — and a label a third
too big **runs onto the label next to it**. This is what the owner's first
print looked like: the words and the bars spread across two and a half labels.

**So the three settings, and they are named on the page:**

1. **In the printer's own setup** (on the computer it is plugged into): the
   **paper width = the roll's width** (**101 mm / 4 inch** for the 4 × 2 roll —
   which is the ZP401's own width, so this one now matches) and the **scale =
   100%** — *not* "fit to page". **Leaving the scale at "fit" is what enlarges
   the label and runs it onto the label next to it.**
2. **In the browser's print window:** Scale **100%**, and **headers and footers
   off**.
3. **Print straight to the printer** — choose the ZP401 as the destination. A
   saved PDF works too, but open it with the scale at 100%, or the viewer
   enlarges it to fill the paper.

**And print one first** and check that the bars and the words sit inside a
single label.

> **The lesson worth keeping:** a page size that is *correct* in the file can
> still be *wrong* on the printer. **Check the artefact that actually reaches
> the machine**, and remember that "fit to page" scales **up** as well as down
> — a small page on a big sheet is enlarged, not left alone.

**The roll offered first is the roll in Atelier's printer (4 × 2).** It used to
offer the 3 × 2 roll, and **that was the cause of the owner's first bad print**:
a 76 mm page on a 101 mm roll, which the printer scaled up to fill its head.
The **default is now `4x2`**, and a check holds it there (`DEFAULT_LABEL_SIZE
=== '4x2'`, 101 mm wide, and 101 mm ≤ the 104 mm printable width of a four-inch
203 DPI thermal).

## The proof

`npm run test:barcode` — **45 checks**: the round-trip decode, the module count,
the pattern table (107 symbols, Start B at 104, the Stop's seven elements), a
broken barcode refused, the barcode fitting every roll, the dot grid, the SVG,
**the roll offered first being the roll in the printer**, the outlet name and
the fields, **who markets the product, the price label waiting for the batch
and the dates, the details sticker carrying the maker, its own licence, its own
customer care and what was typed, following its own price label, carrying no
barcode, and waiting for the net weight**, **the pack size read out of the
item's name, the nutrition written the way a label writes it, and an item
carrying what its details sticker needs**, **the label filling its own height,
the details sticker in its three sections, and the outlet price being
optional**, the MRP and the outlet price from the channels, **the rounding to
the nearest ten, the markup, the percentage Petpooja's own MRP stands for, and
the label's wording**, `money`, `labelDate`, and **live checks that the books
carry the prices and the details and that the search finds by name and by
code**.

`npm run test:barcode-layout` — **14 checks, in a real browser** (the dev
server on :3000, or `VERIFY_APP_URL`): the label **is a column**, **there is no
dead space at the bottom**, **the barcode grows into the room and keeps its
width**, **the "Marketed by" line is there with a rule above it**, **the outlet
price can be left off the label and the MRP stays**, **the smallest roll fills
too and nothing falls off the bottom**, the details sticker fills its height,
**what is printed is what is on the screen**, and the PDF that comes out is the
size of the roll.

**The live read:** 883 codes with the outlet price and the MRP, **370 of them
with a net weight** and **one with ingredients and nutrition** — the item the
owner filled in by hand. The label on the **4 × 2″ roll** draws at **382 × 193
css pixels = 101 × 51 mm** with **nothing overflowing**, and the print view
shows the label and nothing else.

**Both stickers were measured on all eight rolls**, with a deliberately long
ingredient list and a long nutrition line — **0 px of overflow everywhere** — and
**again with the two longest product names in the catalogue** (a 64-character
burger and a 59-character pizza), because the longest name is the one that
breaks a label. **0 px everywhere.**
Three products with the details sticker on are **six pages** of PDF, all of them
**101 × 51 mm**, in the order **price, details, price, details, price, details**.

> **The smallest roll needed two fixes once the marketed-by line was added.** It
> is 25 mm tall, and with the name, the barcode, the code, the prices, the
> batch, the dates and the marketed-by line there was not room: the last line
> was being **cut off the bottom**. So the barcode takes **less of the height**
> on a short label, and the **name is clamped to one line** there. The name is
> already truncated on that roll — *"The smallest common label — a code and a
> name"* — so nothing is lost that was not lost before.

> **The printed label was not the label on the screen.** The wrapper around each
> printed sticker carried a padding of its own, and the label inside carries one
> too — so with `box-sizing: border-box` the label was **squashed four
> millimetres shorter** than the drawing on the screen and sat two millimetres
> lower on the page. The wrapper now adds **no padding**, and the page break is
> on the wrapper alone (`#print-area > .label`), because the label carries the
> same class and a break on both would put a blank page between every two
> stickers.

**Three of the first-run failures were the test's expectations, not the code**:
`snapToGrid(0.3)` is 0.25 (two dots), a label is *at least* as wide as it is
tall (the 4×6 is 4″ across and 6″ along), and the money grouping is `en-IN`
(₹12,34,567).

## What it does on the deployed site

- **The sync takes 105 seconds** — the browser comes up, the session is
  restored, and 881 items are read one request at a time for their app
  prices. It is inside the 300-second cap, but not by a wide margin, which
  is why the job has **one deadline**: the read stops at it rather than being
  killed halfway.
- **The search's first call of the day takes about ten seconds** — that is
  the serverless function's cold start, not the query. **The page says
  "Looking for it…"** while it waits, because ten seconds of silence looks
  broken. A warm call is about a second and a half.
- **An ordinary employee can print.** The page opens, the list comes and the
  label draws; the **"Sync with Petpooja" button is not offered**, and the
  employee is told to ask an administrator.
- **The PDF is the right size.** A PDF made from the page — the way Chrome's
  "Save as PDF" makes it — has a page of **101 × 51 mm** for the 4 × 2 roll and
  holds the label and nothing else. So a label that comes out wrong is **the
  printer's scale**, not the label.
