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
  const ordered = [...(rows || [])].sort((a, b) => {
    const dateA = String(a.date || '');
    const dateB = String(b.date || '');
    if (dateA !== dateB) return dateA < dateB ? -1 : 1;
    // The same day: the order the entries were entered in.
    const stampA = String(a.created_at || '');
    const stampB = String(b.created_at || '');
    if (stampA === stampB) return 0;
    return stampA < stampB ? -1 : 1;
  });

  let balance = 0;
  const after = new Map();
  for (const row of ordered) {
    balance += row.type === 'deposit' ? Number(row.amount || 0) : -Number(row.amount || 0);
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
  return (rows || []).reduce(
    (sum, row) => (row.type === 'deposit' ? sum + Number(row.amount || 0) : sum - Number(row.amount || 0)),
    0,
  );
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
