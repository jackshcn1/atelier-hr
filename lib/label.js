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
 *   6. the ingredients — optional;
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
  { key: '2x1', name: '2 × 1 inch', widthMm: 50, heightMm: 25, note: 'The smallest common label — a code and a name' },
  { key: '2x1_5', name: '2 × 1½ inch', widthMm: 50, heightMm: 38, note: 'A little room for the price' },
  { key: '2x2', name: '2 × 2 inch', widthMm: 50, heightMm: 51, note: 'Room for the batch and the dates' },
  { key: '3x1_5', name: '3 × 1½ inch', widthMm: 76, heightMm: 38, note: 'A wider code and the full name' },
  { key: '3x2', name: '3 × 2 inch', widthMm: 76, heightMm: 51, note: 'Room for the ingredients' },
  { key: '4x2', name: '4 × 2 inch', widthMm: 101, heightMm: 51, note: 'The full width of the printer' },
  { key: '4x3', name: '4 × 3 inch', widthMm: 101, heightMm: 76, note: 'A big label — a cake box' },
  { key: '4x6', name: '4 × 6 inch', widthMm: 101, heightMm: 152, note: 'The largest — a full shipping label' },
];

/**
 * The size to offer first.
 *
 * **The most common roll for a packaged item**: wide enough for the name and
 * the price, small enough to be cheap.
 */
export const DEFAULT_LABEL_SIZE = '3x2';

/**
 * The fields the employee may put on the label.
 *
 * **The name of the outlet, the item's name, the outlet's price and the
 * barcode are always there** — a label without them is not a label. The rest
 * are the owner's optional ones.
 */
export const LABEL_FIELDS = [
  { key: 'mrp', label: 'MRP', hint: 'The price on the delivery apps' },
  { key: 'batch', label: 'Batch Number', hint: 'Typed in' },
  { key: 'ingredients', label: 'Ingredients', hint: 'Typed in' },
  { key: 'manufactured', label: 'Date of Manufacturing', hint: 'Typed in' },
  { key: 'best_before', label: 'Best Before', hint: 'Typed in' },
];

/**
 * The fields that are on every label, whatever was ticked.
 */
export const ALWAYS_ON_FIELDS = ['outlet', 'item', 'price', 'barcode'];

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
