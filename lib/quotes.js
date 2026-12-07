// lib/quotes.js — the rules of a proforma quote.
//
// A quote is a price list with a number, a date and a company on it. The
// arithmetic is the delicate part, so it lives here, apart from the page and
// the routes, and can be read without a database.
//
// **The prices are tax-inclusive**, the way an MRP is. The owner knows a
// product's price as the customer pays for it, and the quote works out the
// rest:
//
//   Rate (incl of tax)   what the customer pays for one thing
//   Rate                 the same thing before the tax   — the MRP ÷ (1 + GST)
//   Discounted Rate      the same thing before the tax, at the discounted
//                        price — only when the quote has a discount
//   Amount               the rate that is billed × the quantity
//
// The tax is added back at the bottom (CGST and SGST, each half the rate), so
// **the total comes to exactly the billed price × the quantity** — the number
// the customer was quoted.
//
// **The Discounted Rate column appears only when the quote has a discount.**
// A column that is always there is a column that asks for a discount.

/** The prefix on every quote number. */
export const QUOTE_PREFIX = 'PI/ATL-';

/**
 * Who we are — the seller block on every quote.
 *
 * These are our own details, so they live here rather than in the database:
 * there is one place for each thing, and the seller's address is not something
 * that changes from quote to quote.
 */
export const SELLER = {
  name: 'ATELIER NEXT PLATE INNOVATIONS LLP',
  // The same name, as the letterhead's band carries it.
  bandName: 'Atelier Next Plate Innovations LLP',
  address: [
    'Ground Floor, Koluthara Towers,',
    'Pattom - Marappalam Road,',
    'Thiruvananthapuram',
  ],
  gstin: '32ACLFA9308E1ZL',
};

/** The bank the quote tells the customer to pay into. */
export const BANK = {
  name: 'INDUSIND BANK',
  account: '259961533339',
  ifsc: 'INDB0001941',
};

/**
 * How we can be reached — the band at the foot of the letterhead.
 *
 * The owner's own proforma carries these: the email, the phone, and the
 * address in the short form the band uses. They live here, with our other
 * details, because there is one place for each thing.
 */
export const CONTACT = {
  email: 'ateliernextplate@gmail.com',
  phone: '+91-9947507324',
  address: 'Koluthara Towers, Pattom, Trivandrum',
};

/**
 * The terms that go on the bottom of a quote.
 *
 * The owner wrote these on his own sheet, so they are the ones the customer
 * has already agreed to. The quote form can change them, but this is where it
 * starts.
 */
export const DEFAULT_TERMS = [
  '- Quoted price is valid for a period of 30 days',
  '- Credits need to be cleared within 30 days of delivery',
].join('\n');

/**
 * The GST rates a line can be charged at.
 *
 * The owner named these three: **5%** for the food, **12%** and **18%** for
 * the rest — canned juices and the like come in at 12%.
 *
 * The rate is **per line**, not per quote: a quote of bakery and canned juice
 * carries two rates, and the tax at the bottom breaks out by rate.
 */
export const LINE_TAX_RATES = [5, 12, 18];

/** The rate a new line starts at. */
export const DEFAULT_TAX_RATE = 5;

/**
 * The last number handed out.
 *
 * The reference quote the owner prepared was `PI/ATL-052/Dec26`, so the one
 * after it is 053.
 */
export const LAST_SERIAL_HANDED_OUT = 52;

/**
 * The two states a quote can be in on the book.
 *
 * A quote is **active** or **cancelled**. A cancelled quote is one that was
 * entered in error: it stays on the book with its status showing, because a
 * quote that has been sent to a customer must never vanish.
 */
export const QUOTE_STATUSES = ['active', 'cancelled'];

/**
 * Where a discount sits.
 *
 * `none` — no discount on the quote.
 * `item` — **on each line**: part of the line's price, so it comes off before
 *   the tax and the tax is charged on what the customer pays for the item.
 * `invoice` — **on the bill**: it comes off the total *after* the tax, and the
 *   GST is charged on the full value.
 */
export const DISCOUNT_MODES = ['none', 'item', 'invoice'];

/**
 * How a discount is written: as a **percentage** or as a **value**.
 *
 * The same choice sits over both modes — a % on the bill, or a flat amount
 * off it; a % on a line, or the price the line is being sold at.
 */
export const DISCOUNT_TYPES = ['percent', 'value'];

/**
 * The periods the quote book can be looked at over.
 *
 * The month is the plain one, and the quick options are the ones an owner
 * actually asks for — how much has gone out in the last three months, in the
 * last half year, and so on.
 */
export const QUOTE_PERIODS = [
  { value: 'month', label: 'A month' },
  { value: '90', label: 'Last 90 days' },
  { value: '180', label: 'Last 6 months' },
  { value: '365', label: 'Last 12 months' },
  { value: 'year', label: 'This year' },
  { value: 'all', label: 'All time' },
  { value: 'custom', label: 'Custom range' },
];

/**
 * The month and year a quote number carries: `Dec26`.
 *
 * **This is locked when the quote is raised.** A quote revised in January still
 * carries the month it was raised in — that is the whole point of a number
 * that identifies one quote for good.
 *
 * @param {Date|string} date
 * @returns {string}
 */
export function monthTag(date) {
  const d = date instanceof Date ? date : new Date(date);
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  return `${month}${String(d.getUTCFullYear()).slice(2)}`;
}

/**
 * The number on a quote: the prefix, the serial, and the month and year it
 * was raised.
 *
 * `PI/ATL-053/Dec26` — the month and year say when it was raised; the serial
 * says which quote it is.
 *
 * @param {number} serial
 * @param {Date|string} date
 * @returns {string}
 */
export function quoteNumber(serial, date) {
  return `${QUOTE_PREFIX}${String(serial).padStart(3, '0')}/${monthTag(date)}`;
}

/**
 * The number a **revision** carries.
 *
 * `PI/ATL-054-1/Dec26` — the master's number with the revision after the
 * serial. The month is the master's, copied over, so a quote raised in
 * December and revised in January still reads `Dec26`.
 *
 * @param {number} serial the master's serial
 * @param {number} version 1 for the first revision, 2 for the next
 * @param {string} tag the master's locked month, e.g. 'Dec26'
 * @returns {string}
 */
export function revisionNumber(serial, version, tag) {
  return `${QUOTE_PREFIX}${String(serial).padStart(3, '0')}-${version}/${tag}`;
}

/**
 * Which counter a quote takes its serial from.
 *
 * `all` — one run of numbers that never restarts.
 * `year` — a new set each January, so the scope key is the year.
 *
 * @param {Date|string} date
 * @returns {string}
 */
export function quoteScopeKey(date, scope = 'all') {
  const d = date instanceof Date ? date : new Date(date);
  if (scope === 'year') return String(d.getUTCFullYear());
  if (scope === 'month') return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  return 'all';
}

/**
 * The tax, split the way a GST invoice splits it: the rate in half, once as
 * CGST and once as SGST.
 *
 * A rate of 5 gives 2.5 and 2.5 — the split the owner's own sheet uses.
 *
 * @param {number} rate the whole rate, as a percentage (5 for 5%)
 * @returns {{cgst: number, sgst: number}}
 */
export function splitTax(rate) {
  const whole = Number(rate) || 0;
  const half = whole / 2;
  return { cgst: half, sgst: half };
}

/** The rate, as a number: 5 means 5%, so the divisor is 1.05. */
export function taxDivisor(rate) {
  return 1 + (Number(rate) || 0) / 100;
}

/**
 * The GST rate a line is charged at.
 *
 * The rate belongs to the line — a quote of bakery and canned juice carries
 * two rates. A line with no rate of its own falls back to the quote's, which
 * is what a line saved before the rates were per line gets.
 *
 * @param {object} line
 * @param {number} [fallback]
 * @returns {number}
 */
export function lineTaxRate(line, fallback = DEFAULT_TAX_RATE) {
  const rate = Number(line?.tax_rate);
  if (Number.isFinite(rate) && rate >= 0) return rate;
  const back = Number(fallback);
  return Number.isFinite(back) && back >= 0 ? back : DEFAULT_TAX_RATE;
}

/**
 * The price a line is actually sold at, tax included.
 *
 * A line's discount is written in one of two ways:
 *
 *   **percent** — the percentage off the line's price. The price the line is
 *   sold at is worked out from it.
 *   **value** — the price the line is sold at, typed in.
 *
 * A line saved before the discounts were written this way carries the price
 * directly, so it is still read the same way.
 *
 * @param {object} line
 * @returns {number} the tax-inclusive price of one of the thing
 */
export function lineDiscountedPrice(line) {
  const mrp = Number(line?.mrp) || 0;

  if (line?.discount_type === 'percent') {
    const percent = Number(line?.discount_value);
    if (!Number.isFinite(percent) || percent <= 0) return mrp;
    return round2(mrp * (1 - percent / 100));
  }

  if (line?.discount_type === 'value') {
    const price = Number(line?.discount_value);
    return Number.isFinite(price) ? round2(price) : mrp;
  }

  const stored = line?.discounted;
  if (stored === null || stored === undefined || stored === '') return mrp;
  const price = Number(stored);
  return Number.isFinite(price) ? round2(price) : mrp;
}

/**
 * One line, worked out.
 *
 * @param {{description?: string, quantity?: number, unit?: string,
 *          mrp?: number, discount_type?: string, discount_value?: number,
 *          discounted?: number|null, tax_rate?: number}} line
 * @param {number} taxRate the whole GST rate, as a percentage
 * @returns {{
 *   rate: number, discountedRate: number|null, rateInclTax: number,
 *   amount: number, hasDiscount: boolean
 * }}
 */
export function lineAmounts(line, taxRate) {
  const divisor = taxDivisor(taxRate);
  const mrp = Number(line?.mrp) || 0;
  const qty = Number(line?.quantity) || 0;

  // The price the line is sold at — the MRP, less whatever discount is on it.
  const billedPrice = lineDiscountedPrice(line);

  const rate = mrp / divisor;
  const hasDiscount = Math.abs(billedPrice - mrp) > 0.005;
  const discountedRate = hasDiscount ? billedPrice / divisor : null;

  // The rate that is billed: the discounted one when there is a discount,
  // the plain one when there is not.
  const billed = discountedRate !== null ? discountedRate : rate;

  return {
    rate,
    discountedRate,
    rateInclTax: billedPrice,
    amount: billed * qty,
    hasDiscount,
  };
}

/**
 * Does this quote have a discount on it?
 *
 * **One line with a discount is enough** for the whole quote to carry the
 * column — a quote is one document, and a column that appears on some lines
 * and not others is worse than either.
 *
 * @param {object[]} lines
 * @param {number} [fallback] the rate for a line that names none
 * @returns {boolean}
 */
export function hasDiscount(lines, fallback = DEFAULT_TAX_RATE) {
  return (lines || []).some(line => lineAmounts(line, lineTaxRate(line, fallback)).hasDiscount);
}

/**
 * The discount taken off the bill.
 *
 * **A discount on the bill is after the tax.** It comes off the total, and the
 * GST is charged on the full value — so the tax is worked out on the
 * before-tax amount and then taken off at the end.
 *
 * A **percentage** is worked out on the **before-tax** amount, and a **value**
 * is the flat amount off the bill.
 *
 * @param {number} subtotal the before-tax amount
 * @param {{type?: string, value?: number}|null} discount
 * @returns {number} the amount off the bill
 */
export function invoiceDiscount(subtotal, discount) {
  const type = discount?.type;
  const value = Number(discount?.value);
  if (!Number.isFinite(value) || value <= 0) return 0;

  if (type === 'percent') {
    if (value > 100) return 0;
    return round2((Number(subtotal) || 0) * value / 100);
  }

  if (type === 'value') return round2(value);

  return 0;
}

/**
 * The quote's totals.
 *
 * **The total is the number the customer was quoted** — the billed price for
 * one thing, times the quantity, tax included, less any discount on the bill.
 * Everything else is a breakdown of it, and the breakdown is made to add up:
 *
 *   Subtotal   the lines, with the tax taken out
 *   CGST       half the rate, on the subtotal
 *   SGST       the other half
 *   Discount   what comes off the bill, after the tax (only when there is one)
 *   Round-off  whatever is left over, so the rows add up to the total
 *   Total      what the customer pays
 *
 * **A quote can carry more than one rate**, because the rate belongs to the
 * line — the bakery at 5% and the canned juice at 12%. So the tax is worked
 * out on each rate's own subtotal, and the rows come back **one set per
 * rate**, each with its CGST and its SGST.
 *
 * **The total is rounded off to the nearest rupee**, and the round-off row
 * says what was added or taken off — so the customer is not billed a stray
 * paisa, and the rows still add up to what is printed.
 *
 * The round-off is there because the tax is worked out on the subtotal and
 * both numbers are rounded to the paisa — so a rupee can be left over. It is
 * the same line the owner's own sheet has.
 *
 * @param {object[]} lines each with its own `tax_rate`
 * @param {number} [fallback] the rate for a line that names none
 * @param {{type?: string, value?: number}|null} [discount] the discount on the bill
 * @returns {{
 *   subtotal: number,
 *   taxRows: {rate: number, subtotal: number, cgst: number, sgst: number}[],
 *   cgst: number, sgst: number, discount: number, roundOff: number, total: number
 * }}
 */
export function quoteTotals(lines, fallback = DEFAULT_TAX_RATE, discount = null) {
  const list = lines || [];
  const worked = list.map(line => lineAmounts(line, lineTaxRate(line, fallback)));

  // What the customer pays: the price that is billed, times the quantity.
  const taxInclusive = list.reduce(
    (sum, line, i) => sum + worked[i].rateInclTax * (Number(line.quantity) || 0),
    0,
  );

  // The same money with the tax taken out — and the tax is charged on this.
  const subtotal = round2(worked.reduce((sum, line) => sum + round2(line.amount), 0));

  // The tax, one set for each rate on the quote.
  const groups = new Map();
  list.forEach((line, i) => {
    const rate = lineTaxRate(line, fallback);
    const key = String(rate);
    if (!groups.has(key)) groups.set(key, { rate, subtotal: 0 });
    groups.get(key).subtotal += round2(worked[i].amount);
  });

  const taxRows = [...groups.values()]
    .sort((a, b) => a.rate - b.rate)
    .map(group => {
      const { cgst, sgst } = splitTax(group.rate);
      const groupSubtotal = round2(group.subtotal);
      return {
        rate: group.rate,
        subtotal: groupSubtotal,
        cgst: round2(groupSubtotal * cgst / 100),
        sgst: round2(groupSubtotal * sgst / 100),
      };
    });

  const cgstAmount = round2(taxRows.reduce((sum, row) => sum + row.cgst, 0));
  const sgstAmount = round2(taxRows.reduce((sum, row) => sum + row.sgst, 0));

  // The discount on the bill, off the total and after the tax. It can never
  // be more than the bill.
  const gross = round2(taxInclusive);
  const discountAmount = Math.min(invoiceDiscount(subtotal, discount), gross);

  // The total is rounded off to the nearest rupee, and the round-off row says
  // what was added or taken off — so the rows add up to the total printed.
  const total = Math.round(round2(gross - discountAmount));
  const roundOff = round2(total - (subtotal + cgstAmount + sgstAmount - discountAmount));

  return {
    subtotal,
    taxRows,
    cgst: cgstAmount,
    sgst: sgstAmount,
    discount: discountAmount,
    roundOff,
    total,
  };
}

/**
 * The key a company's name is matched on.
 *
 * The same company written two ways — "GUIDEHOUSE INDIA PVT LTD" and
 * "Guidehouse India Pvt Ltd" — is one company, so the key folds the case and
 * the spacing out.
 *
 * @param {string} name
 * @returns {string}
 */
export function companyKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s+(pvt|private|ltd|limited|llp|inc|co|company)\.?\s*$/i, '')
    .trim();
}

/**
 * The company name as it is written out, cleaned up.
 *
 * @param {string} name
 * @returns {string}
 */
export function cleanCompanyName(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().toUpperCase();
}

/**
 * The serial the next quote should carry.
 *
 * @param {number} lastHandedOut the serial of the last quote handed out
 * @returns {number}
 */
export function nextSerial(lastHandedOut) {
  return (Number(lastHandedOut) || 0) + 1;
}

/**
 * The address, as the lines of it.
 *
 * The owner writes the address on several lines; the quote prints it the same
 * way. A one-line address is still an address.
 *
 * @param {string} address
 * @returns {string[]}
 */
export function addressLines(address) {
  return String(address || '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);
}

/**
 * Two decimal places, the way money is written.
 *
 * @param {number} value
 * @returns {number}
 */
export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/**
 * A number as money, in the way it is written in India.
 *
 * ₹1,00,000.00 — the grouping is the Indian one, and the paise are always
 * there, because a quote without paise looks like a quote that was rounded by
 * somebody who could not be bothered.
 *
 * @param {number} value
 * @returns {string}
 */
export function money(value) {
  const n = round2(value);
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * The discount on a quote, as the server reads it.
 *
 * The mode says **where** it sits — on each line or on the bill — and the
 * type says **how** it is written, as a percentage or as a value.
 *
 * @param {object} body the quote as it was sent
 * @returns {{mode: string, type: string, value: number|null}}
 */
export function quoteDiscount(body) {
  const mode = DISCOUNT_MODES.includes(body?.discount_mode) ? body.discount_mode : 'none';
  const type = DISCOUNT_TYPES.includes(body?.discount_type) ? body.discount_type : 'value';
  const raw = body?.discount_value;
  const value = raw === null || raw === undefined || raw === '' ? null : Number(raw);
  return { mode, type, value: Number.isFinite(value) ? value : null };
}

/**
 * The lines of a quote, checked and tidied.
 *
 * A line without a description is not a line — it is a half-finished thought —
 * so it is refused rather than printed as a blank row. A line without a
 * quantity is a quantity of one. A price that is not a number is zero, and the
 * person is told which line is wrong rather than being handed a quote that
 * quietly says nothing.
 *
 * @param {object[]} lines
 * @returns {{lines: object[], errors: string[]}}
 */
export function cleanLines(lines) {
  const errors = [];
  const out = [];

  (Array.isArray(lines) ? lines : []).forEach((line, index) => {
    const description = String(line?.description || '').trim();
    const quantity = Number(line?.quantity);
    const rawMrp = line?.mrp;
    const mrp = Number(rawMrp);

    if (!description) {
      errors.push(`Line ${index + 1} has no description.`);
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      errors.push(`Line ${index + 1} (${description}) needs a quantity of more than zero.`);
      return;
    }
    // An empty price is a price that was never typed, not a price of zero.
    if (rawMrp === '' || rawMrp === null || rawMrp === undefined || !Number.isFinite(mrp) || mrp < 0) {
      errors.push(`Line ${index + 1} (${description}) needs a price.`);
      return;
    }

    const rawDiscount = line?.discounted;
    const discounted = rawDiscount === null || rawDiscount === undefined || rawDiscount === ''
      ? null
      : Number(rawDiscount);
    if (discounted !== null && (!Number.isFinite(discounted) || discounted < 0)) {
      errors.push(`Line ${index + 1} (${description}) has a discounted price that is not a number.`);
      return;
    }

    // **How the discount is written.** A percentage off the line's price, or
    // the price the line is being sold at.
    //
    // A blank discount is **no discount on this line** — the field was typed
    // and then cleared — so the line is sold at its own price.
    const rawType = line?.discount_type;
    const rawDiscountValue = line?.discount_value;
    const blank = rawDiscountValue === null || rawDiscountValue === undefined || rawDiscountValue === '';
    const discountType = (rawType === 'percent' || rawType === 'value') && !blank ? rawType : null;
    let discountValue = null;

    if (discountType === 'percent') {
      const percent = Number(line?.discount_value);
      if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
        errors.push(`Line ${index + 1} (${description}) needs a discount percentage of more than zero and no more than 100.`);
        return;
      }
      discountValue = percent;
    } else if (discountType === 'value') {
      const price = Number(line?.discount_value);
      if (!Number.isFinite(price) || price < 0) {
        errors.push(`Line ${index + 1} (${description}) has a discounted price that is not a number.`);
        return;
      }
      if (price > mrp) {
        errors.push(`Line ${index + 1} (${description}) cannot be sold for more than its price of ${money(mrp)}.`);
        return;
      }
      discountValue = round2(price);
    } else if (discounted !== null && discounted > mrp) {
      errors.push(`Line ${index + 1} (${description}) cannot be sold for more than its price of ${money(mrp)}.`);
      return;
    }

    // The price the line is sold at — worked out from the discount, by the
    // same rule the pages and the document use.
    const billedPrice = discountType
      ? lineDiscountedPrice({ mrp, discount_type: discountType, discount_value: discountValue })
      : (discounted === null ? null : round2(discounted));

    out.push({
      position: out.length + 1,
      description,
      unit: String(line?.unit || 'NOS').trim() || 'NOS',
      quantity,
      mrp: round2(mrp),
      discounted: billedPrice,
      discount_type: discountType,
      discount_value: discountValue,
      // The rate belongs to the line: a quote of bakery and canned juice
      // carries two rates.
      tax_rate: lineTaxRate(line),
    });
  });

  return { lines: out, errors };
}

/**
 * What the quote prints, line by line.
 *
 * The **Discounted Rate column only appears when the quote has a discount** —
 * a column that is always there is a column that asks for a discount. When it
 * does appear, a line without a discount of its own shows its normal rate in
 * it, exactly as the owner's own sheet does.
 *
 * The **GST column only appears when the quote carries more than one rate** —
 * with one rate the customer already knows it, and the tax at the bottom says
 * so. With two, each line has to say which is which.
 *
 * @param {object[]} lines
 * @param {number} [fallback] the rate for a line that names none
 * @returns {{rows: object[], showDiscountColumn: boolean, showTaxColumn: boolean}}
 */
export function quoteRows(lines, fallback = DEFAULT_TAX_RATE) {
  const showDiscountColumn = hasDiscount(lines, fallback);
  const rows = (lines || []).map((line, index) => {
    const taxRate = lineTaxRate(line, fallback);
    const worked = lineAmounts(line, taxRate);
    return {
      position: index + 1,
      description: line.description,
      unit: line.unit,
      quantity: Number(line.quantity) || 0,
      taxRate,
      rate: round2(worked.rate),
      // A line with no discount of its own shows its normal rate here.
      discountedRate: showDiscountColumn ? round2(worked.discountedRate ?? worked.rate) : null,
      rateInclTax: round2(worked.rateInclTax),
      amount: round2(worked.amount),
      hasDiscount: worked.hasDiscount,
    };
  });

  // The GST column is only there when the customer would otherwise have to
  // guess which rate a line is charged at.
  const rates = [...new Set(rows.map(row => row.taxRate))];
  const showTaxColumn = rates.length > 1;

  return { rows, showDiscountColumn, showTaxColumn };
}

/**
 * The shape a quote is answered in.
 *
 * One rule: **a quote that was just saved is answered in exactly the same
 * shape as a quote that was read.** So the page that saves a quote and the
 * page that opens one cannot drift apart.
 *
 * The numbers come back from Postgres as strings — a `numeric` column is text
 * on the wire — so they are turned back into numbers here, once, where the
 * shape is decided.
 *
 * @param {object|null} quote
 * @param {object[]} lines
 * @returns {{quote: object|null, lines: object[]}}
 */
export function quoteShape(quote, lines) {
  if (!quote) return { quote: null, lines: [] };

  const numbers = [
    'serial', 'version', 'tax_rate', 'subtotal', 'cgst', 'sgst',
    'discount_value', 'discount_amount', 'round_off', 'total',
  ];
  const shaped = { ...quote };
  for (const field of numbers) {
    if (shaped[field] !== null && shaped[field] !== undefined) {
      shaped[field] = Number(shaped[field]);
    }
  }

  const lineNumbers = [
    'position', 'quantity', 'mrp', 'discounted', 'discount_value', 'tax_rate',
    'rate', 'discounted_rate', 'rate_incl_tax', 'amount',
  ];

  return {
    quote: shaped,
    lines: (lines || []).map(line => {
      const out = { ...line };
      for (const field of lineNumbers) {
        if (out[field] !== null && out[field] !== undefined) {
          out[field] = Number(out[field]);
        }
      }
      return out;
    }),
  };
}

/**
 * The book: the quotes themselves, each with its versions.
 *
 * **Only the masters are on the book.** A quote that has been revised is one
 * quote with a few versions of it, and the book shows the master — the number
 * it was raised with — and the versions hang off it.
 *
 * The **latest version** is the one that counts: it is what the quote says
 * today, so it is the total the figures add up and the version the owner
 * would send.
 *
 * @param {object[]} quotes every row on the book — masters and revisions
 * @returns {object[]} the masters, newest first, each with its versions
 */
export function groupVersions(quotes) {
  const list = quotes || [];

  const byMaster = new Map();
  for (const quote of list) {
    if (!quote.master_id) continue;
    if (!byMaster.has(quote.master_id)) byMaster.set(quote.master_id, []);
    byMaster.get(quote.master_id).push(quote);
  }

  return list
    .filter(quote => !quote.master_id)
    .map((master) => {
      const versions = [master, ...(byMaster.get(master.id) || [])].sort(
        (a, b) => (Number(a.version) || 0) - (Number(b.version) || 0),
      );
      const latest = versions[versions.length - 1] || master;
      return {
        ...master,
        versions,
        latest_id: latest.id,
        latest_version: Number(latest.version) || 0,
        latest_total: Number(latest.total) || 0,
        latest_date: latest.quote_date || master.quote_date,
      };
    })
    .sort((a, b) => String(b.quote_date || '').localeCompare(String(a.quote_date || '')));
}

/**
 * The figures on the quotes page.
 *
 * The value is **the latest version's total** of each quote, not the sum of
 * the versions — a quote revised twice has not been sold twice, so adding its
 * versions together would count the same money twice.
 *
 * A **cancelled quote is left out**: it was entered in error, and the point of
 * cancelling it is that it does not count.
 *
 * @param {object[]} masters the quotes in the period, each with its versions
 * @returns {{count: number, value: number, companies: number}}
 */
export function quoteFigures(masters) {
  const list = (masters || []).filter(quote => quote.status !== 'cancelled');
  const value = list.reduce((sum, quote) => sum + (Number(quote.latest_total ?? quote.total) || 0), 0);
  const companies = new Set(list.map(quote => quote.company_key || quote.company_name)).size;
  return { count: list.length, value: round2(value), companies };
}

const pad2 = n => String(n).padStart(2, '0');

/**
 * A day, shifted by so many days.
 *
 * @param {string} date 'YYYY-MM-DD'
 * @param {number} days
 * @returns {string} 'YYYY-MM-DD'
 */
export function addDays(date, days) {
  const d = new Date(`${String(date).slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/**
 * A day, shifted by so many months.
 *
 * @param {string} date 'YYYY-MM-DD'
 * @param {number} months
 * @returns {string} 'YYYY-MM-DD'
 */
export function addMonths(date, months) {
  const d = new Date(`${String(date).slice(0, 10)}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  // The 31st of a short month lands on the last day that exists, rather than
  // rolling into the next one.
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/**
 * The first and last day of a calendar month.
 *
 * @param {string} key 'YYYY-MM'
 * @returns {{start: string, end: string}}
 */
export function monthBounds(key) {
  const [year, month] = String(key || '').split('-').map(Number);
  if (!year || !month || month < 1 || month > 12) return { start: '', end: '' };
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start: `${key}-01`, end: `${key}-${pad2(last)}` };
}

/**
 * The window a period covers, and the words that name it.
 *
 * The phrase is what the figures say — "Quotes in December", "Quoted in the
 * last 90 days" — so the wording lives here with the arithmetic.
 *
 * @param {string} mode one of QUOTE_PERIODS
 * @param {{month?: string, from?: string, to?: string, today?: string}} options
 * @returns {{start: string, end: string, phrase: string}}
 */
export function periodBounds(mode, options = {}) {
  const today = String(options.today || '').slice(0, 10);
  const from = String(options.from || '').slice(0, 10);
  const to = String(options.to || '').slice(0, 10);

  switch (mode) {
    case '90':
      return { start: addDays(today, -89), end: today, phrase: 'in the last 90 days' };
    case '180':
      return { start: addMonths(today, -6), end: today, phrase: 'in the last 6 months' };
    case '365':
      return { start: addMonths(today, -12), end: today, phrase: 'in the last 12 months' };
    case 'year':
      return { start: `${today.slice(0, 4)}-01-01`, end: today, phrase: 'this year' };
    case 'all':
      return { start: '', end: '', phrase: 'on the book' };
    case 'custom': {
      const start = from || to;
      const end = to || from;
      const phrase = start && end && start !== end
        ? `between ${start} and ${end}`
        : start
          ? `on ${start}`
          : end
            ? `on ${end}`
            : 'in the chosen dates';
      return { start, end, phrase };
    }
    case 'month':
    default: {
      const window = monthBounds(options.month);
      const label = String(options.month || '').split('-').map(Number);
      const names = [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December',
      ];
      const monthName = names[label[1] - 1] || '';
      return {
        start: window.start,
        end: window.end,
        phrase: monthName ? `in ${monthName} ${label[0]}` : 'this month',
      };
    }
  }
}

/**
 * Does a quote fall inside a window?
 *
 * An empty bound means "no bound on that side" — so the whole book is
 * included when the period is all of it.
 *
 * @param {string} date 'YYYY-MM-DD'
 * @param {{start: string, end: string}} window
 * @returns {boolean}
 */
export function dateInPeriod(date, window) {
  const day = String(date || '').slice(0, 10);
  if (!day) return false;
  if (window?.start && day < window.start) return false;
  if (window?.end && day > window.end) return false;
  return true;
}
