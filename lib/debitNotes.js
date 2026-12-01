/**
 * lib/debitNotes.js — what a supplier is owed, and the debit notes that come
 * off it.
 *
 * A **debit note** is a purchase return: goods sent back to the supplier. The
 * supplier issues it, and it reduces what the restaurant owes them. The column
 * it sits in is `debit_note`, and Petpooja's own report calls it a purchase
 * return — so that is what it is called here too.
 *
 * ## Only a debit note in the period of the unpaid bills comes off
 *
 * A debit note raised in a period whose bills were **already paid** was
 * already deducted from the payment made for that period. Nothing is left for
 * it to reduce — the money was settled with it factored in — and deducting it
 * again would take money off a bill that was paid in full.
 *
 * A debit note raised in the period where the bills are **still unpaid** has
 * not been absorbed by anything, because no payment has been made for that
 * period. It comes off what is owed.
 *
 * So the period is the one a supplier's unpaid bills sit in: a debit note
 * dated on or after their oldest unpaid bill is one that still has something
 * to come off.
 *
 * ## What this is not
 *
 * A debit note is **not** a bill. It is never counted as one, and it is never
 * the thing that is paid. It only ever comes off.
 */

import { normalizePaymentStatus, PAID } from './expenseHelpers.js';
import { vendorNameKey } from './vendorName.js';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/** The day a row falls on, as 'YYYY-MM-DD'. */
function day(row) {
  const value = String(row?.invoice_date || '').slice(0, 10);
  return value.length === 10 ? value : null;
}

/**
 * Is this row a debit note — goods sent back to the supplier?
 *
 * @param {object} row
 * @returns {boolean}
 */
export function isDebitNote(row) {
  return Number(row?.debit_note || 0) > 0;
}

/**
 * What one supplier is owed, and the debit notes that come off it.
 *
 * @param {object[]} rows the supplier's bills and debit notes
 * @returns {{
 *   unpaid: number, unpaidCount: number, paid: number, billCount: number,
 *   returns: number, returnsCount: number,
 *   returnsOpen: number, returnsOpenCount: number,
 *   net: number, oldestUnpaidDate: string|null
 * }}
 */
export function supplierDue(rows) {
  const bills = [];
  const notes = [];

  for (const row of rows || []) {
    if (isDebitNote(row)) notes.push(row);
    else bills.push(row);
  }

  let unpaid = 0;
  let unpaidCount = 0;
  let paid = 0;
  let oldestUnpaidDate = null;
  let lastBillDate = null;

  for (const bill of bills) {
    const amount = Number(bill.amount || 0);
    const date = day(bill);
    if (date && (!lastBillDate || date > lastBillDate)) lastBillDate = date;

    if (normalizePaymentStatus(bill.payment_status) === PAID) {
      paid += amount;
      continue;
    }
    unpaid += amount;
    unpaidCount += 1;
    if (date && (!oldestUnpaidDate || date < oldestUnpaidDate)) oldestUnpaidDate = date;
  }

  // The debit notes that still have something to come off.
  let returnsOpen = 0;
  let returnsOpenCount = 0;
  for (const note of notes) {
    const date = day(note);
    if (!oldestUnpaidDate || !date || date < oldestUnpaidDate) continue;
    returnsOpen += Number(note.debit_note || 0);
    returnsOpenCount += 1;
  }

  const returns = notes.reduce((sum, note) => sum + Number(note.debit_note || 0), 0);

  return {
    // The unpaid bills, at their full amount.
    unpaid: round2(unpaid),
    unpaidCount,
    paid: round2(paid),
    billCount: bills.length,
    // Every debit note on file.
    returns: round2(returns),
    returnsCount: notes.length,
    // The ones that come off what is owed.
    returnsOpen: round2(returnsOpen),
    returnsOpenCount,
    // What is owed once they are set off.
    net: round2(unpaid - returnsOpen),
    oldestUnpaidDate,
    lastBillDate,
  };
}

/**
 * The same, for every supplier on the books: the rows grouped by the
 * normalised supplier name, so every spelling of a supplier lands on one row.
 *
 * @param {object[]} rows every bill and debit note on record
 * @returns {Map<string, {key: string, name: string, rows: object[]}>} keyed by
 *   the supplier's normalised name, each carrying the position above
 */
export function dueBySupplier(rows) {
  const grouped = new Map();

  for (const row of rows || []) {
    const name = (row.vendor_name || '').trim() || 'Unknown vendor';
    const key = vendorNameKey(name) || name.toLowerCase();
    if (!grouped.has(key)) grouped.set(key, { key, name, rows: [] });
    grouped.get(key).rows.push(row);
  }

  const due = new Map();
  for (const [key, group] of grouped) {
    due.set(key, { ...group, ...supplierDue(group.rows) });
  }
  return due;
}
