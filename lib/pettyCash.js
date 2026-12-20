// The petty cash voucher book.
//
// Two kinds of entry, and two runs of numbers:
//
//   EXP0001   an expense — money out of the float
//   CAS0001   a cash entry — money into the float
//
// The numbers are numbered separately because they are two different books:
// what the float was spent on is one book, and what was loaded into it is
// another. A chellan for ice is EXP0001; the cash that paid for it is CAS0001.
//
// **The serial is taken by the database**, not worked out here, so two people
// saving at the same moment cannot end up with the same voucher. This file
// only says how a serial is written out.

/**
 * The prefix that goes with a kind of entry.
 *
 * The kinds are the ledger's own: an expense and a deposit.
 */
export const PETTY_VOUCHER_PREFIX = {
  expense: 'EXP',
  deposit: 'CAS',
};

/**
 * The fields of an entry that an administrator may correct.
 *
 * **The kind of an entry is not one of them.** A cash entry and an expense
 * are two separate books — CAS0001 and EXP0001 — so the voucher number says
 * which book the entry is in, and that does not change. The owner: *"the kind
 * is fixed"*.
 *
 * The voucher number is not one of them either. It is the entry's identity in
 * its book, and a number is not reissued.
 *
 * The receipt is not one of them: the file sits in Drive under the voucher
 * number, and a correction does not move it.
 */
export const PETTY_CORRECTABLE = [
  'amount',
  'date',
  'description',
  'vendor_name',
  'category',
  'payment_method',
  'reference',
];

/**
 * A value as text, so two values can be compared.
 *
 * @param {*} value
 * @returns {string}
 */
function textOf(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

/**
 * Are two values the same?
 *
 * The amount is compared as a number — ₹450 and ₹450.00 are the same money —
 * and everything else as text.
 *
 * @param {string} field
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function sameValue(field, a, b) {
  if (field === 'amount') return Number(a || 0) === Number(b || 0);
  return a === b;
}

/**
 * What a correction changed.
 *
 * **A field the request does not name is left alone** — so a request that
 * names only the amount corrects only the amount. A field that is the same
 * before and after is not a change, and is not recorded.
 *
 * @param {object} before the entry as it is now
 * @param {object} after the entry as it will be
 * @returns {Array<{field: string, old_value: string, new_value: string}>}
 */
export function pettyCorrections(before = {}, after = {}) {
  const changes = [];
  for (const field of PETTY_CORRECTABLE) {
    if (!(field in after)) continue;
    const oldValue = textOf(before[field]);
    const newValue = textOf(after[field]);
    if (sameValue(field, oldValue, newValue)) continue;
    changes.push({ field, old_value: oldValue, new_value: newValue });
  }
  return changes;
}

/**
 * The sentence a correction reads as.
 *
 * The record of a change says what it was and what it is now, in the words
 * the ledger uses — so it reads the same way in a year as it does today.
 *
 * @param {string} field which field changed
 * @param {string} oldValue what it was
 * @param {string} newValue what it is now
 * @returns {string}
 */
export function describePettyCorrection(field, oldValue, newValue) {
  const from = oldValue ? `"${oldValue}"` : 'nothing';
  const to = newValue ? `"${newValue}"` : 'nothing';
  switch (field) {
    case 'amount':
      return `the amount was ${voucherRupees(oldValue)}, now ${voucherRupees(newValue)}`;
    case 'date':
      return `the date was ${voucherDate(oldValue) || 'not set'}, now ${voucherDate(newValue) || 'not set'}`;
    case 'vendor_name':
      return `it was paid to ${from}, now ${to}`;
    case 'payment_method':
      return `it was paid by ${from}, now ${to}`;
    case 'category':
      return `the category was ${from}, now ${to}`;
    case 'description':
      return `what it was for was ${from}, now ${to}`;
    case 'reference':
      return `the receipt or reference was ${from}, now ${to}`;
    default:
      return `${field} was ${from}, now ${to}`;
  }
}

/**
 * The voucher number for a serial.
 *
 * Four digits, so the numbers line up in a column of the ledger. Past 9999
 * the number simply grows — EXP10000 — rather than starting again.
 *
 * @param {'expense'|'deposit'} type the kind of entry
 * @param {number} serial the serial the database handed out
 * @returns {string} the voucher number, e.g. `EXP0001`
 */
export function pettyVoucherNumber(type, serial) {
  const prefix = PETTY_VOUCHER_PREFIX[type] || PETTY_VOUCHER_PREFIX.expense;
  return `${prefix}${String(Number(serial) || 0).padStart(4, '0')}`;
}

/**
 * Two entries, oldest first.
 *
 * The same day: the order they were entered in. This is the order the float
 * is read in, and the order the vouchers are printed in — a pile of paper
 * vouchers is filed in the order they were written.
 *
 * @param {object} a
 * @param {object} b
 * @returns {number}
 */
export function byEntryTime(a, b) {
  const dateA = String(a.date || '');
  const dateB = String(b.date || '');
  if (dateA !== dateB) return dateA < dateB ? -1 : 1;
  const stampA = String(a.created_at || '');
  const stampB = String(b.created_at || '');
  if (stampA === stampB) return 0;
  return stampA < stampB ? -1 : 1;
}

/**
 * Was this expense paid in cash?
 *
 * **The float is the cash in the drawer.** An expense paid in cash took money
 * out of the drawer; one paid any other way did not, because no cash went near
 * it.
 *
 * An expense that says nothing about how it was paid is treated as cash:
 * petty cash is cash, and the drawer is the thing being counted.
 *
 * @param {string} method the payment method, as it was recorded
 * @returns {boolean}
 */
export function isCashPayment(method) {
  const value = String(method || '').trim().toLowerCase();
  if (!value) return true;
  return value.includes('cash');
}

/**
 * What an entry does to the float.
 *
 * **The float is the cash in the drawer.**
 *
 *   a cash entry                the money went in       + the amount
 *   an expense paid in cash     the money came out      - the amount
 *   an expense paid any other   no cash went near the
 *   way                         drawer                  0
 *
 * The last case is the owner's rule: *"the float only shows cash in drawer"*.
 * An expense paid by UPI, by card or by bank transfer is still a cost and is
 * still counted against the month — but no cash left the drawer, so the float
 * is left exactly as it was.
 *
 * @param {object} row a ledger row
 * @returns {number} the change to the float
 */
export function floatEffect(row) {
  const amount = Number(row?.amount || 0);
  if (row?.type === 'deposit') return amount;
  if (isCashPayment(row?.payment_method)) return -amount;
  return 0;
}

/**
 * The float after each entry.
 *
 * The ledger is shown **newest first**, but a running balance has to be
 * worked out **oldest first** — so the rows are put in date order, the
 * balance is carried along, and each row is handed back the figure as of the
 * day it was entered.
 *
 * This is what makes the negative float readable: an employee pays from their
 * own hand, the float goes short, and the cash entry that comes later is
 * seen to cover the shortfall and then fill the rest.
 *
 * @param {object[]} rows the ledger, as the database gives them
 * @returns {Map<string, number>} the balance after each row, by its id
 */
export function pettyRunningBalance(rows) {
  const ordered = [...(rows || [])].sort(byEntryTime);

  let balance = 0;
  const after = new Map();
  for (const row of ordered) {
    balance += floatEffect(row);
    after.set(row.id, balance);
  }
  return after;
}

/**
 * The balance of the float: money in, less money out.
 *
 * @param {object[]} rows the ledger
 * @returns {number}
 */
export function pettyBalance(rows) {
  return (rows || []).reduce((sum, row) => sum + floatEffect(row), 0);
}

/**
 * The amount, to the paisa — the way it is written on a voucher.
 *
 * @param {number} value
 * @returns {string} e.g. `₹450.00`
 */
export function voucherRupees(value) {
  return `₹${Number(value || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * A date the way a voucher writes it: 11 December 2026.
 *
 * @param {string} value the date, as 'YYYY-MM-DD'
 * @returns {string}
 */
export function voucherDate(value) {
  if (!value) return '';
  const d = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/**
 * The printed sheet, and the vouchers packed on it.
 *
 * The sheet is **A4**: 210mm by 297mm. With a 10mm margin, 190mm is left
 * across and 277mm down — so **two across and five down**, each 92mm by
 * 52mm, which is about the size of a bank cheque. Ten to a sheet.
 *
 * These are the numbers the printed sheet is built from, and the page sets
 * them from here — so the layout and the arithmetic cannot drift apart.
 */
export const VOUCHER_SHEET = {
  widthMm: 210,
  heightMm: 297,
  marginMm: 10,
  /** Between the rows. */
  gapMm: 4,
  /** Between the two columns. */
  columnGapMm: 6,
};

export const VOUCHER_TILE = {
  widthMm: 92,
  heightMm: 52,
  columns: 2,
  rows: 5,
};

/** How many vouchers fit on one A4 sheet. */
export const VOUCHERS_PER_SHEET = VOUCHER_TILE.columns * VOUCHER_TILE.rows;

/**
 * Does the grid of vouchers actually fit on the sheet?
 *
 * The numbers are checked rather than trusted: a tile a millimetre too wide
 * would push the second column off the paper, and a row too tall would push
 * the fifth row onto a second sheet — so the sheet would carry nine vouchers
 * and the tenth would be on a page of its own.
 *
 * @returns {{across: number, down: number, wide: number, tall: number, fits: boolean}}
 */
export function voucherGridFits() {
  const { widthMm, heightMm, marginMm, gapMm, columnGapMm } = VOUCHER_SHEET;
  const { widthMm: tileW, heightMm: tileH, columns, rows } = VOUCHER_TILE;
  const across = columns * tileW + (columns - 1) * columnGapMm;
  const down = rows * tileH + (rows - 1) * gapMm;
  const wide = widthMm - 2 * marginMm;
  const tall = heightMm - 2 * marginMm;
  return { across, down, wide, tall, fits: across <= wide && down <= tall };
}

/**
 * The vouchers, oldest first, split into the sheets they are printed on.
 *
 * **A voucher that does not fit on the sheet is not lost** — it goes onto the
 * next one. The order is the order the entries were written in, so a pile of
 * printed vouchers can be put in order and signed.
 *
 * @param {object[]} entries the entries that were picked
 * @param {number} [perSheet] how many fit on one sheet
 * @returns {object[][]} one array per sheet
 */
export function packVouchers(entries, perSheet = VOUCHERS_PER_SHEET) {
  const size = Math.max(1, Math.floor(Number(perSheet) || VOUCHERS_PER_SHEET));
  const ordered = [...(entries || [])].sort(byEntryTime);
  const sheets = [];
  for (let i = 0; i < ordered.length; i += size) {
    sheets.push(ordered.slice(i, i + size));
  }
  return sheets;
}

const ONES = [
  '', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** A number under a hundred, the way it is written on a voucher. */
function underHundred(n) {
  if (n < 20) return ONES[n] || '';
  const tens = TENS[Math.floor(n / 10)];
  const one = ONES[n % 10];
  // No hyphen: a voucher says "forty five", the way a cheque does.
  return one ? `${tens} ${one}` : tens;
}

/**
 * The amount the way a voucher writes it: in words.
 *
 * A cash voucher says what the amount is in words as well as in figures, so
 * there is no argument about it later. Indian counting is used — lakh and
 * crore — and the paise are said too.
 *
 * @param {number} value the amount in rupees
 * @returns {string} e.g. "Two hundred fifty rupees only"
 */
export function amountInWords(value) {
  const amount = Math.max(0, Number(value) || 0);
  const whole = Math.floor(amount);
  const paise = Math.round((amount - whole) * 100);

  const words = [];
  const crore = Math.floor(whole / 10000000);
  const lakh = Math.floor((whole % 10000000) / 100000);
  const thousand = Math.floor((whole % 100000) / 1000);
  const hundred = Math.floor((whole % 1000) / 100);
  const rest = whole % 100;

  if (crore) words.push(`${underHundred(crore)} crore`);
  if (lakh) words.push(`${underHundred(lakh)} lakh`);
  if (thousand) words.push(`${underHundred(thousand)} thousand`);
  if (hundred) words.push(`${underHundred(hundred)} hundred`);
  if (rest) words.push(underHundred(rest));

  let text = words.length ? words.join(' ') : 'zero';
  text = text.charAt(0).toUpperCase() + text.slice(1);

  if (paise) return `${text} rupees and ${underHundred(paise)} paise only`;
  return `${text} rupees only`;
}
