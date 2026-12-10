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
