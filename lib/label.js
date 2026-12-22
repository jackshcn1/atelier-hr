/**
 * lib/label.js — what a label is, and how big it is.
 *
 * ## The label is printed, not shown
 *
 * The outlet's printer is a **Zeprint ZP401** — a 4-inch desktop thermal
 * printer at 203 dots per inch, fed with a roll of labels. So a label's size
 * is the size of the **roll in the printer**, and the page has to lay the
 * label out at exactly that size in millimetres: one label to a page, no
 * margin, so the printer's own feed takes it off the roll where it belongs.
 *
 * ## What is on it
 *
 * The owner's list, in their order:
 *
 *   1. the outlet's name;
 *   2. the item's name;
 *   3. the MRP — **optional**, because not every label carries one;
 *   4. the outlet's price — **always**, because it is the price the label is
 *      for;
 *   5. the batch number — optional;
 *   6. the net weight — optional;
 *   7. the date of manufacturing — optional; and
 *   8. the best before — optional.
 *
 * And the **barcode itself**: Petpooja's short code for the item, drawn as a
 * Code 128 barcode with the code written under it, so a person can read it
 * too.
 *
 * **The MRP and the outlet price come from Petpooja.** Petpooja prices every
 * item once for the outlet and again for the delivery apps, and the apps are
 * the higher number — so the apps' price is the MRP and the base price is
 * what the outlet charges. The employee may type over either.
 *
 * ## The two stickers
 *
 * **A price label and a details sticker.**
 *
 * The owner (22 Dec 2026): *"for some items, there is absolutely no details on
 * the box. So, we would have to print the mandatory details on the sticker
 * itself. I'm thinking that would be too crowded for a 4 x 2 sticker."*
 *
 * And then (22 Dec 2026), the two of them drawn out:
 *
 * **Label 1 — the bare minimum, and every product has it:**
 *
 *   1. the product's name;
 *   2. the MRP;
 *   3. the outlet's price;
 *   4. the batch number;
 *   5. the date of manufacturing;
 *   6. the best before; and
 *   7. **who markets it** — always the same.
 *
 * **Label 2 — only where the box has none of this already:**
 *
 *   1. the net weight;
 *   2. the ingredients;
 *   3. the nutritional information;
 *   4. **who made it** — one of two fixed addresses;
 *   5. the **FSSAI licence number** — which follows the maker; and
 *   6. the **customer care** — which follows the maker too.
 *
 * **The details sticker carries no barcode.** Two barcodes on one box would be
 * counted twice by the scanner on the Stock Checking page, so the box's code
 * stays on the price label.
 */

/**
 * The name of the outlet the labels are for.
 *
 * **It is printed on every label**, so it lives in one place and nowhere else.
 */
export const OUTLET_NAME = 'Atelier by Ambrosia';

/**
 * The printer's own resolution — 203 dots per inch.
 *
 * **Every width is snapped to this grid**, because a printer rounds a width
 * it cannot lay down, and a barcode whose bars are not the widths it was told
 * to print may not read.
 */
export const PRINTER_DOTS_PER_MM = 8;

/**
 * The rolls the outlet uses.
 *
 * **The width comes first, then the height** — that is how a roll of labels
 * is described: 2-inch by 1-inch, 4-inch by 2-inch. The millimetres are what
 * the page actually lays out, so the person matches the roll by either.
 */
export const LABEL_SIZES = [
  { key: '2x1', name: '2 × 1 inch', widthMm: 50, heightMm: 25, widthIn: 2, heightIn: 1, note: 'The smallest common label — a code and a name' },
  { key: '2x1_5', name: '2 × 1½ inch', widthMm: 50, heightMm: 38, widthIn: 2, heightIn: 1.5, note: 'A little room for the price' },
  { key: '2x2', name: '2 × 2 inch', widthMm: 50, heightMm: 51, widthIn: 2, heightIn: 2, note: 'Room for the batch and the dates' },
  { key: '3x1_5', name: '3 × 1½ inch', widthMm: 76, heightMm: 38, widthIn: 3, heightIn: 1.5, note: 'A wider code and the full name' },
  { key: '3x2', name: '3 × 2 inch', widthMm: 76, heightMm: 51, widthIn: 3, heightIn: 2, note: 'Room for the ingredients' },
  { key: '4x2', name: '4 × 2 inch', widthMm: 101, heightMm: 51, widthIn: 4, heightIn: 2, note: 'The full width of the printer' },
  { key: '4x3', name: '4 × 3 inch', widthMm: 101, heightMm: 76, widthIn: 4, heightIn: 3, note: 'A big label — a cake box' },
  { key: '4x6', name: '4 × 6 inch', widthMm: 101, heightMm: 152, widthIn: 4, heightIn: 6, note: 'The largest — a full shipping label' },
];

/**
 * The size to offer first.
 *
 * **The roll that is in Atelier's printer: 4 × 2 inch.** The ZP401 is a
 * four-inch printer and this is the four-inch roll, so the page the browser
 * sends is **101 mm wide — the printer's own width** — and it prints at 1:1.
 *
 * It used to offer the 3 × 2 inch roll, and that is what caused the owner's
 * first print to come out wrong: a 76 mm page on a 101 mm roll, which the
 * printer scaled **up** to fill its head, so the label ran onto the label
 * next to it.
 */
export const DEFAULT_LABEL_SIZE = '4x2';

/**
 * The fields the employee fills in on the price label.
 *
 * **All three are mandatory** — the owner (22 Dec 2026): *"Batch No (mandatory
 * — human input needed each time), Manufacturing Date (mandatory — human input
 * needed each time), Best Before (mandatory — human input needed each time)"*.
 *
 * So there is no tick box for them any more: they are asked for every time,
 * and the print waits for them.
 *
 * The name, the MRP, the outlet's price and the barcode are on the label
 * whatever the employee does — and the name, the MRP and the price come from
 * Petpooja.
 */
export const LABEL_FIELDS = [
  { key: 'batch', label: 'Batch number', hint: 'Typed in', type: 'text' },
  { key: 'manufactured', label: 'Date of manufacturing', hint: 'Typed in', type: 'date' },
  { key: 'best_before', label: 'Best before', hint: 'Typed in', type: 'date' },
];

/**
 * **Who markets the product.** It is on every price label.
 *
 * **It never changes** — it is the company that sells the product, whatever
 * bakery made it. So it is written out rather than typed in.
 */
export const MARKETED_BY =
  'Atelier Next Plate Innovations LLP, Koluthara Towers, Pattom, Trivandrum, Kerala';

/**
 * The two bakeries the details sticker may name.
 *
 * **The "Manufactured by" is one of these two, and it is never typed in** — a
 * wrong address on a compliance sticker is worse than no sticker at all. The
 * owner gave both, and each one carries **its own FSSAI licence number and its
 * own customer care**, because a licence belongs to the kitchen and not to the
 * product.
 */
export const MANUFACTURERS = [
  {
    id: 'ambrosia',
    name: 'Ambrosia, The Classic Bakehouse',
    address: 'Bakery Junction, Trivandrum',
    fssai: '11316001000790',
    care: 'email: ambrosiathecbh@gmail.com, phone: 9497442211',
  },
  {
    id: 'wholegrains',
    name: "Whole Grains, The Baker's Hub",
    address: 'Plot No. 41 KINFRA Small Industries Park, Menamkulam, Kazhakoottam, Trivandrum',
    fssai: '11315001000343',
    care: 'email: wholegrainsmail@gmail.com, phone: 9388343568',
  },
];

/**
 * The FSSAI licence number of the first bakery — the outlet's own.
 *
 * **It is fixed** — a licence belongs to the kitchen, not to the product, so
 * it does not change from one product to the next. Each maker carries its own,
 * and this is the one for the first of them.
 */
export const FSSAI_LICENSE_NO = '11316001000790';

/**
 * The maker on the details sticker.
 *
 * @param {string} id one of the `MANUFACTURERS`
 * @returns {object} the maker, and the first one when the id is not known
 */
export function manufacturer(id) {
  return MANUFACTURERS.find((maker) => maker.id === id) || MANUFACTURERS[0];
}

/**
 * The order the labels are printed in.
 *
 * **The details sticker follows its own price label.** The owner's words:
 * *"after each barcode is layed out, lay out the secondary print"* — so three
 * products with the details sticker on are six labels: price, details, price,
 * details, price, details.
 *
 * @param {number} count how many products
 * @param {boolean} [withSecondary] whether the details sticker is on
 * @returns {Array<'main'|'secondary'>} the labels, in the order they print
 */
export function labelPrintOrder(count, withSecondary = false) {
  const total = Math.max(0, Math.floor(Number(count) || 0));
  const order = [];
  for (let index = 0; index < total; index += 1) {
    order.push('main');
    if (withSecondary) order.push('secondary');
  }
  return order;
}

/**
 * What the price label still needs.
 *
 * **The batch number, the date of manufacturing and the best before are
 * mandatory** — the owner: *"Batch No (mandatory — human input needed each
 * time)"*. So the print waits for them. The MRP is mandatory too: it comes
 * from Petpooja, and where an item is on no app the employee types it.
 *
 * @param {{batch?: string, manufactured?: string, best_before?: string, mrp?: number|null}} [values]
 * @returns {string[]} what is missing, in words
 */
export function priceLabelMissing({ batch = '', manufactured = '', best_before = '', mrp = null } = {}) {
  const missing = [];
  if (!String(batch || '').trim()) missing.push('the batch number');
  if (!String(manufactured || '').trim()) missing.push('the date of manufacturing');
  if (!String(best_before || '').trim()) missing.push('the best before date');
  const price = Number(mrp);
  if (!Number.isFinite(price) || price <= 0) missing.push('the MRP');
  return missing;
}

/**
 * What the details sticker still needs.
 *
 * **The net weight is the one that is mandatory** — the owner: *"Net Weight
 * (mandatory — pre-set inside petpooja for the product — editable if
 * required)"*. The ingredients and the nutrition information are **optional**
 * on this sticker; they are carried when the product has them.
 *
 * @param {{net_weight?: string}} [values]
 * @returns {string[]} what is missing, in words
 */
export function detailsLabelMissing({ net_weight = '' } = {}) {
  const missing = [];
  if (!String(net_weight || '').trim()) missing.push('the net weight');
  return missing;
}

/**
 * What the details sticker carries.
 *
 * **The maker, the licence number and the customer care are always there**,
 * and all three follow the maker that was chosen. The net weight, the
 * ingredients and the nutrition information are there when they have been
 * typed in. The item's name is on it too, so the sticker can be matched to the
 * box it belongs to.
 *
 * @param {{itemName?: string, manufacturerId?: string, net_weight?: string, ingredients?: string, nutrition?: string}} [values]
 * @returns {Array<{key: string, label: string, text: string, detail?: string, section: string}>} the lines, in order
 */
export function detailsLabelLines({
  itemName = '',
  manufacturerId = 'ambrosia',
  net_weight = '',
  ingredients = '',
  nutrition = '',
} = {}) {
  const maker = manufacturer(manufacturerId);
  const where = [maker.address].filter(Boolean).join(', ');
  const lines = [];

  const name = String(itemName || '').trim();
  if (name) lines.push({ key: 'name', label: '', text: name, section: 'product' });

  const weight = String(net_weight || '').trim();
  if (weight) lines.push({ key: 'net_weight', label: 'Net Weight', text: weight, section: 'product' });

  const whatIsInIt = String(ingredients || '').trim();
  if (whatIsInIt) lines.push({ key: 'ingredients', label: 'Ingredients', text: whatIsInIt, section: 'contents' });

  const fuel = String(nutrition || '').trim();
  if (fuel) lines.push({ key: 'nutrition', label: 'Nutrition Information', text: fuel, section: 'contents' });

  lines.push({ key: 'made_by', label: 'Manufactured by', text: maker.name, detail: where, section: 'maker' });
  lines.push({ key: 'fssai', label: 'FSSAI License No', text: maker.fssai, section: 'maker' });
  lines.push({ key: 'care', label: 'Customer Care', text: maker.care, section: 'maker' });

  return lines;
}

/**
 * **The sections of the details sticker.**
 *
 * **The sticker's lines are in three parts** — what the product is, what is in
 * it, and who made it — and each part is a section of its own, with a rule
 * above it. So the sticker reads as a document and not as one long list, and
 * the room it has is shared out between the sections rather than between the
 * lines.
 *
 * **A section with nothing in it is not drawn at all** — most products have no
 * ingredients and no nutrition in Petpooja yet, and a rule above an empty
 * space would be a rule about nothing.
 */
export const DETAILS_SECTIONS = ['product', 'contents', 'maker'];

/**
 * The fields that are on every label, whatever was ticked.
 *
 * **The outlet price is not one of them** — the owner (22 Dec 2026): *"Make
 * Outlet price also optional. Basically, if i only want to show MRP, make that
 * possible with the possibility of disabling outlet price."* It was on every
 * label from the start, and now it is not.
 */
export const ALWAYS_ON_FIELDS = ['outlet', 'item', 'mrp', 'barcode'];

/**
 * **What the price row of the price label says.**
 *
 * **The outlet price is optional.** It was on the owner's own list as
 *"Atelier Outlet Price - (optional - prefilled from base price from
 * petpooja)"*, and the label printed it every time. Now the employee says
 * whether it goes on: *"Make Outlet price also optional. Basically, if i only
 * want to show MRP, make that possible with the possibility of disabling outlet
 * price."*
 *
 * **This is about what is printed, and nothing else.** The outlet price is
 * still what the outlet charges, and the MRP is still worked out from it (in
 * the markup mode) — turning the row off does not change a single number in
 * the books.
 *
 * @param {{mrp?: number|null, outletPrice?: number|null, batch?: string, manufactured?: string, best_before?: string, showOutletPrice?: boolean}} [values]
 * @returns {Array<{key: string, label: string, text: string, strong?: boolean}>} the rows, in the order they are printed
 */
export function priceLabelRows({
  mrp = null,
  outletPrice = null,
  batch = '',
  manufactured = '',
  best_before = '',
  showOutletPrice = true,
} = {}) {
  const rows = [];

  if (showOutletPrice) {
    const price = givenNumber(outletPrice);
    if (price !== null && price > 0) {
      rows.push({ key: 'outlet_price', label: 'Outlet Price', text: money(price), strong: true });
    }
  }

  const top = givenNumber(mrp);
  if (top !== null && top > 0) rows.push({ key: 'mrp', label: 'MRP', text: money(top) });

  const batchNumber = String(batch || '').trim();
  if (batchNumber) rows.push({ key: 'batch', label: 'Batch', text: batchNumber });

  const made = String(manufactured || '').trim();
  if (made) rows.push({ key: 'manufactured', label: 'Mfg', text: labelDate(made) });

  const best = String(best_before || '').trim();
  if (best) rows.push({ key: 'best_before', label: 'Best before', text: labelDate(best) });

  return rows;
}

/**
 * The layout of a price label, in millimetres.
 *
 * **The label fills its own height.**
 *
 * The owner's words (22 Dec 2026): *"it looks like all the details are cramped
 * to the top and lot of space at the bottom. Is there a better way to align
 * dynamically as each component is selected?"*
 *
 * So the label is a **column**: the outlet's name and the item's name at the
 * top, the barcode in the middle, the code and the prices and the legal line
 * at the bottom. **The room that is left over goes to the barcode**, which
 * grows into it — a taller barcode reads more surely — and whatever is left
 * after that is spread between the blocks.
 *
 * **So when a component comes or goes the label closes up and opens out by
 * itself**: with the MRP off, or the batch off, or a different roll in the
 * printer, the column re-flows and the barcode takes the room that is left.
 * There is no hole at the bottom and nothing is crammed at the top.
 *
 * @param {{widthMm?: number, heightMm?: number}} size the roll
 * @returns {object} the measurements, in millimetres
 */
export function priceLabelLayout(size) {
  const widthMm = Number(size?.widthMm) || 0;
  const heightMm = Number(size?.heightMm) || 0;
  const margin = 2;

  // **The type scales with the label**, so a small roll does not carry a big
  // label's words.
  const scale = Math.max(0.62, Math.min(1, heightMm / 51));

  // **The smallest roll carries one line of the name.** It is 25 mm tall, and
  // with the barcode, the code, the prices, the batch, the dates and the
  // marketed-by line there is not room for two — the last line was being cut
  // off the bottom.
  const short = heightMm < 30;

  // **The barcode takes a quarter of the label's height** — but on a short
  // label it takes less, so the words under it still have room. The 2 × 1 inch
  // roll is the tight one.
  const barcodeHeight = Math.max(5, Math.min(16, heightMm * (short ? 0.2 : 0.26)));

  return {
    margin,
    scale,
    short,
    /** The width the barcode may use, in millimetres. */
    usableWidth: Math.max(10, widthMm - margin * 2),
    /** The barcode's own height, in millimetres. */
    barcodeHeight,
    /**
     * **How far the barcode may grow.** Twice its own height, and no more: a
     * barcode that keeps growing stops being a barcode and starts being a
     * picture. Whatever room is left after that is spread between the blocks.
     */
    barcodeMaxHeight: barcodeHeight * 2,
    /** How many lines the item's name may take. */
    nameLines: short ? 1 : 2,
    titleSize: 3.1 * scale,
    smallSize: 2.4 * scale,
    outletSize: 2.1 * scale,
    marketedBySize: 1.9 * scale,
  };
}

/**
 * The layout of the details sticker, in millimetres.
 *
 * **The same rule as the price label** — the sticker fills its own height, so
 * there is no dead space at the bottom of it either. The lines are spread over
 * the sticker instead.
 *
 * @param {{widthMm?: number, heightMm?: number}} size the roll
 * @returns {object} the measurements, in millimetres
 */
export function detailsLabelLayout(size) {
  const heightMm = Number(size?.heightMm) || 0;
  const scale = Math.max(0.62, Math.min(1, heightMm / 51));
  return {
    margin: 2,
    scale,
    nameSize: 2.9 * scale,
    detailSize: 2.05 * scale,
    /**
     * **A rule between the sections needs room, and the smallest roll has none
     * to spare** — it carries the words and nothing else. So the rules are
     * drawn from the 2 × 1½ inch roll upwards.
     */
    sectionRules: heightMm >= 38,
  };
}

/**
 * How the MRP is worked out.
 *
 * **Three ways, and the owner chooses.**
 *
 *   1. **As Petpooja has it** — the price on the delivery apps, which is what
 *      the item is listed at today.
 *   2. **A markup over the outlet's price** — because *"in most cases, we just
 *      do a markup % over normal price when deciding Swiggy/Zomato price."*
 *   3. **A price of its own** — typed in, for the item that needs one.
 */
export const MRP_MODES = [
  { key: 'petpooja', label: 'As Petpooja has it', hint: 'The price on the delivery apps' },
  { key: 'markup', label: 'A markup over the outlet price', hint: 'A percentage, rounded to a round number' },
  { key: 'custom', label: 'A price of its own', hint: 'Typed in' },
];

/**
 * **The MRP is rounded to the nearest ten.**
 *
 * The owner's rule: *"Round that to the nearest zero (eg. 256 to 260 or 254
 * to 250)"* — so a marked-up price lands on a number a shelf label can carry.
 */
export const MRP_ROUNDING = 10;

/**
 * A number that was actually given.
 *
 * **`Number(null)` is 0, and `Number('')` is 0** — so a percentage nobody
 * filled in would read as *no markup at all*, and the label would carry the
 * outlet's price as its MRP. So a blank is a blank here.
 *
 * @param {*} value
 * @returns {number|null} the number, or null when there was none
 */
function givenNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Round an amount to the nearest step.
 *
 * **256 becomes 260 and 254 becomes 250** — the step is ten.
 *
 * @param {number} value the amount
 * @param {number} [step] the step to round to
 * @returns {number|null} the rounded amount
 */
export function roundToNearest(value, step = MRP_ROUNDING) {
  const amount = givenNumber(value);
  const size = givenNumber(step);
  if (amount === null || size === null || size <= 0) return null;
  return Math.round(amount / size) * size;
}

/**
 * The MRP that a markup over the outlet's price comes to.
 *
 * **The markup is taken on the outlet's price — the "normal price" — and then
 * the result is rounded to the nearest ten.** So an outlet price of ₹380 at
 * 25% over is ₹475, and the label carries ₹480.
 *
 * @param {number} outletPrice what the outlet charges
 * @param {number} percent the markup
 * @returns {number|null} the MRP
 */
export function markedUpPrice(outletPrice, percent) {
  const base = givenNumber(outletPrice);
  const rate = givenNumber(percent);
  if (base === null || base <= 0 || rate === null) return null;
  return roundToNearest(base * (1 + rate / 100));
}

/**
 * The markup Petpooja's own MRP stands for.
 *
 * **It is the starting point for the markup field** — the number that takes the
 * outlet's price to the price the apps already carry, so the field is never
 * empty and never a guess.
 *
 * @param {number} outletPrice what the outlet charges
 * @param {number} mrp the price on the delivery apps
 * @returns {number|null} the percentage, as a whole number
 */
export function effectiveMarkup(outletPrice, mrp) {
  const base = givenNumber(outletPrice);
  const top = givenNumber(mrp);
  if (base === null || base <= 0 || top === null || top <= 0) return null;
  return Math.round(((top - base) / base) * 100);
}

/**
 * **The MRP that goes on the label.**
 *
 * One rule, in one place, so the page, the label and the checks cannot
 * disagree about what a label carries.
 *
 * @param {string} mode one of `petpooja`, `markup` or `custom`
 * @param {{outletPrice?: number|null, petpoojaMrp?: number|null, percent?: number|null, custom?: number|null}} [values]
 * @returns {number|null} the MRP
 */
export function mrpFor(mode, { outletPrice = null, petpoojaMrp = null, percent = null, custom = null } = {}) {
  if (mode === 'markup') return markedUpPrice(outletPrice, percent);
  if (mode === 'custom') {
    const value = givenNumber(custom);
    return value !== null && value > 0 ? value : null;
  }
  const value = givenNumber(petpoojaMrp);
  return value !== null && value > 0 ? value : null;
}

/**
 * The size of a roll, by its key.
 *
 * @param {string} key
 * @returns {object} the size
 */
export function labelSize(key) {
  return LABEL_SIZES.find((size) => size.key === key) || LABEL_SIZES.find((size) => size.key === DEFAULT_LABEL_SIZE);
}

/**
 * The money, in the words of a label.
 *
 * **The paise are there when they are not zero** — a label that says ₹478.80
 * is honest, and one that says ₹479 is a rounding the owner did not ask for.
 *
 * **The grouping is the house's own** — `en-IN`, so twelve lakh is written
 * ₹12,34,567 as it is written everywhere else in the app.
 *
 * @param {number|null} value the amount
 * @returns {string} the amount as it is printed
 */
export function money(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return '';
  const fixed = amount.toFixed(2);
  const [rupees, paise] = fixed.split('.');
  const grouped = Number(rupees).toLocaleString('en-IN');
  return paise === '00' ? `₹${grouped}` : `₹${grouped}.${paise}`;
}

/**
 * A date, in the words of a label.
 *
 * @param {string} value the date, as it was typed
 * @returns {string} the date as it is printed
 */
export function labelDate(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return text;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${parsed.getDate()} ${months[parsed.getMonth()]} ${parsed.getFullYear()}`;
}
