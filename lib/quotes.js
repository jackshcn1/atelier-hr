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
  const d = date instanceof Date ? date : new Date(date);
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  const year = String(d.getUTCFullYear()).slice(2);
  return `${QUOTE_PREFIX}${String(serial).padStart(3, '0')}/${month}${year}`;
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
 * One line, worked out.
 *
 * @param {{description?: string, quantity?: number, unit?: string,
 *          mrp?: number, discounted?: number|null, tax_rate?: number}} line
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
  const discounted = line?.discounted === null || line?.discounted === undefined || line?.discounted === ''
    ? null
    : Number(line.discounted);

  const rate = mrp / divisor;
  const hasDiscount = discounted !== null && Math.abs(discounted - mrp) > 0.005;
  const discountedRate = hasDiscount ? discounted / divisor : null;

  // The rate that is billed: the discounted one when there is a discount,
  // the plain one when there is not.
  const billed = discountedRate !== null ? discountedRate : rate;

  return {
    rate,
    discountedRate,
    rateInclTax: discountedRate !== null ? discounted : mrp,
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
 * The quote's totals.
 *
 * **The total is the number the customer was quoted** — the billed price for
 * one thing, times the quantity, tax included. Everything else is a
 * breakdown of it, and the breakdown is made to add up:
 *
 *   Subtotal   the lines, with the tax taken out
 *   CGST       half the rate, on the subtotal
 *   SGST       the other half
 *   Round-off  whatever is left over, so the rows add up to the total
 *   Total      what the customer pays
 *
 * **A quote can carry more than one rate**, because the rate belongs to the
 * line — the bakery at 5% and the canned juice at 12%. So the tax is worked
 * out on each rate's own subtotal, and the rows come back **one set per
 * rate**, each with its CGST and its SGST.
 *
 * The round-off is there because the tax is worked out on the subtotal and
 * both numbers are rounded to the paisa — so a rupee can be left over. It is
 * the same line the owner's own sheet has.
 *
 * @param {object[]} lines each with its own `tax_rate`
 * @param {number} [fallback] the rate for a line that names none
 * @returns {{
 *   subtotal: number,
 *   taxRows: {rate: number, subtotal: number, cgst: number, sgst: number}[],
 *   cgst: number, sgst: number, roundOff: number, total: number
 * }}
 */
export function quoteTotals(lines, fallback = DEFAULT_TAX_RATE) {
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

  const total = round2(taxInclusive);
  const roundOff = round2(total - (subtotal + cgstAmount + sgstAmount));

  return { subtotal, taxRows, cgst: cgstAmount, sgst: sgstAmount, roundOff, total };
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

    out.push({
      position: out.length + 1,
      description,
      unit: String(line?.unit || 'NOS').trim() || 'NOS',
      quantity,
      mrp: round2(mrp),
      discounted: discounted === null ? null : round2(discounted),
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

  const numbers = ['serial', 'tax_rate', 'subtotal', 'cgst', 'sgst', 'round_off', 'total'];
  const shaped = { ...quote };
  for (const field of numbers) {
    if (shaped[field] !== null && shaped[field] !== undefined) {
      shaped[field] = Number(shaped[field]);
    }
  }

  const lineNumbers = [
    'position', 'quantity', 'mrp', 'discounted', 'tax_rate',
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
 * The figures on the quotes page.
 *
 * @param {object[]} quotes
 * @param {string} month the month being looked at, as `YYYY-MM`
 * @returns {{count: number, value: number, companies: number, month: string}}
 */
export function quoteFigures(quotes, month) {
  const list = quotes || [];
  const inMonth = list.filter(q => String(q.quote_date || '').startsWith(month));
  const value = inMonth.reduce((sum, q) => sum + (Number(q.total) || 0), 0);
  const companies = new Set(inMonth.map(q => q.company_key || q.company_name)).size;
  return {
    count: inMonth.length,
    value: round2(value),
    companies,
    month,
  };
}
