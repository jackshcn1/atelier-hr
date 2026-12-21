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
 * The owner: *"for some items, there is absolutely no details on the box. So,
 * we would have to print the mandatory details on the sticker itself. I'm
 * thinking that would be too crowded for a 4 x 2 sticker."*
 *
 * So the ingredients moved **off** the price label and **onto** a second
 * sticker, which carries what the law asks for:
 *
 *   1. **Manufactured by** — one of two fixed addresses, never typed in;
 *   2. **the FSSAI licence number** — fixed;
 *   3. **the ingredients** — typed in for the item; and
 *   4. **the nutrition information** — typed in for the item.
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
 * The fields the employee may put on the price label.
 *
 * **The name of the outlet, the item's name, the outlet's price and the
 * barcode are always there** — a label without them is not a label. The rest
 * are the owner's optional ones.
 *
 * **The ingredients are not here.** They moved onto the details sticker,
 * because the price label had no room for them and the box needed them.
 */
export const LABEL_FIELDS = [
  { key: 'mrp', label: 'MRP', hint: 'The price on the delivery apps' },
  { key: 'batch', label: 'Batch Number', hint: 'Typed in' },
  { key: 'net_weight', label: 'Net Weight', hint: 'Typed in' },
  { key: 'manufactured', label: 'Date of Manufacturing', hint: 'Typed in' },
  { key: 'best_before', label: 'Best Before', hint: 'Typed in' },
];

/**
 * The two bakeries the details sticker may name.
 *
 * **The "Manufactured by" is one of these two, and it is never typed in** — a
 * wrong address on a compliance sticker is worse than no sticker at all. The
 * owner gave both, and both are printed in full.
 */
export const MANUFACTURERS = [
  {
    id: 'ambrosia',
    name: 'Ambrosia The Classic Bakehouse',
    address: 'Krishna Complex, Bakery Junction, Trivandrum',
    phone: '+91-9497442211',
  },
  {
    id: 'wholegrains',
    name: "Wholegrains The Baker's Hub",
    address: 'Kinfra Industrial Park, Menamkulam, Trivandrum',
    phone: '',
  },
];

/**
 * The FSSAI licence number the details sticker carries.
 *
 * **It is fixed** — the outlet's licence does not change from one product to
 * the next, so it is written out rather than typed in.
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
 * What the details sticker carries.
 *
 * **The maker and the licence number are always there**; the ingredients and
 * the nutrition information are there when they have been typed in. The item's
 * name is on it too, so the sticker can be matched to the box it belongs to.
 *
 * @param {{itemName?: string, manufacturerId?: string, ingredients?: string, nutrition?: string}} [values]
 * @returns {Array<{key: string, label: string, text: string, detail?: string}>} the lines, in order
 */
export function detailsLabelLines({
  itemName = '',
  manufacturerId = 'ambrosia',
  ingredients = '',
  nutrition = '',
} = {}) {
  const maker = manufacturer(manufacturerId);
  const where = [maker.address, maker.phone].filter(Boolean).join(', ');
  const lines = [];

  const name = String(itemName || '').trim();
  if (name) lines.push({ key: 'name', label: '', text: name });

  lines.push({ key: 'made_by', label: 'Manufactured by', text: maker.name, detail: where });
  lines.push({ key: 'fssai', label: 'FSSAI License No', text: FSSAI_LICENSE_NO });

  const whatIsInIt = String(ingredients || '').trim();
  if (whatIsInIt) lines.push({ key: 'ingredients', label: 'Ingredients', text: whatIsInIt });

  const fuel = String(nutrition || '').trim();
  if (fuel) lines.push({ key: 'nutrition', label: 'Nutrition Information', text: fuel });

  return lines;
}

/**
 * What the details sticker still needs.
 *
 * **The ingredients and the nutrition information are asked for, and the print
 * waits for them** — a details sticker without them is not the sticker the
 * owner wanted, and it goes onto a box for good.
 *
 * @param {{ingredients?: string, nutrition?: string}} [values]
 * @returns {string[]} what is missing, in words
 */
export function detailsLabelMissing({ ingredients = '', nutrition = '' } = {}) {
  const missing = [];
  if (!String(ingredients || '').trim()) missing.push('the ingredients');
  if (!String(nutrition || '').trim()) missing.push('the nutrition information');
  return missing;
}

/**
 * The fields that are on every label, whatever was ticked.
 */
export const ALWAYS_ON_FIELDS = ['outlet', 'item', 'outlet_price', 'barcode'];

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
