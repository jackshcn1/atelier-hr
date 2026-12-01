/**
 * tests/debit-notes-verify.mjs
 *
 * A **debit note** is a purchase return — goods sent back to the supplier — and
 * it comes off what is owed. But only the ones raised in the period the unpaid
 * bills sit in: a debit note in a period whose bills were already paid was
 * already deducted from that payment, so it has nothing left to reduce.
 *
 * The rule is checked here on its own, and against the real books in
 * tests/finance-routes-verify.mjs.
 *
 * Run: npm run test:debit-notes
 */

import assert from 'node:assert/strict';
import { dueBySupplier, isDebitNote, supplierDue } from '../lib/debitNotes.js';

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${error.message}`);
    process.exitCode = 1;
  }
}

/** A bill. */
const bill = (vendor, date, amount, paid = false) => ({
  vendor_name: vendor,
  invoice_date: date,
  amount,
  debit_note: 0,
  payment_status: paid ? 'paid' : 'unpaid',
});

/** A debit note — goods sent back. */
const note = (vendor, date, amount) => ({
  vendor_name: vendor,
  invoice_date: date,
  amount: 0,
  debit_note: amount,
  payment_status: 'unpaid',
});

console.log('debit notes');

check('a row with a debit note amount is a debit note, and nothing else is', () => {
  assert.ok(isDebitNote(note('A', '2026-01-01', 100)));
  assert.ok(!isDebitNote(bill('A', '2026-01-01', 100)));
  assert.ok(!isDebitNote({ ...bill('A', '2026-01-01', 100), debit_note: 0 }));
});

check('a debit note in the period of the unpaid bills comes off what is owed', () => {
  const due = supplierDue([
    bill('A', '2026-10-21', 5000),
    bill('A', '2026-10-25', 3000),
    note('A', '2026-10-22', 1200),
  ]);
  assert.equal(due.unpaid, 8000);
  assert.equal(due.returns, 1200);
  assert.equal(due.returnsOpen, 1200);
  assert.equal(due.net, 6800);
});

check('a debit note from a period whose bills were paid comes off nothing', () => {
  const due = supplierDue([
    bill('A', '2026-09-30', 4000, true), // paid
    bill('A', '2026-10-21', 5000), // not paid
    note('A', '2026-09-30', 1500), // raised in the paid period
  ]);
  assert.equal(due.unpaid, 5000);
  assert.equal(due.returns, 1500);
  assert.equal(due.returnsOpen, 0);
  assert.equal(due.net, 5000);
});

check('the period is the one the unpaid bills sit in — the oldest one', () => {
  const due = supplierDue([
    bill('A', '2026-10-21', 5000),
    bill('A', '2026-11-20', 3000),
    note('A', '2026-10-20', 500), // before the oldest unpaid bill
    note('A', '2026-10-21', 700), // on it
    note('A', '2026-11-20', 900), // on the newest one
  ]);
  assert.equal(due.oldestUnpaidDate, '2026-10-21');
  assert.equal(due.returnsOpen, 1600);
  assert.equal(due.returns, 2100);
  assert.equal(due.net, 8000 - 1600);
});

check('a supplier with nothing unpaid owes nothing, and nothing comes off it', () => {
  const due = supplierDue([
    bill('A', '2026-09-30', 4000, true),
    note('A', '2026-09-30', 1500),
  ]);
  assert.equal(due.unpaid, 0);
  assert.equal(due.unpaidCount, 0);
  assert.equal(due.returnsOpen, 0);
  assert.equal(due.net, 0);
});

check('a debit note never becomes a bill', () => {
  const due = supplierDue([bill('A', '2026-10-21', 5000), note('A', '2026-10-22', 1200)]);
  assert.equal(due.billCount, 1);
  assert.equal(due.unpaidCount, 1);
  assert.equal(due.returnsCount, 1);
});

check('one supplier written two ways is one supplier', () => {
  const due = dueBySupplier([
    bill('KR Agency', '2026-10-21', 5000),
    bill('K R Agency', '2026-10-25', 3000),
    note('K R Agency', '2026-10-25', 1000),
  ]);
  assert.equal(due.size, 1);
  const line = [...due.values()][0];
  assert.equal(line.unpaid, 8000);
  assert.equal(line.returnsOpen, 1000);
  assert.equal(line.net, 7000);
});

check('the last bill date is the newest one on record', () => {
  const due = supplierDue([
    bill('A', '2026-10-21', 5000),
    bill('A', '2026-11-20', 3000),
    bill('A', '2026-11-02', 1000, true),
  ]);
  assert.equal(due.lastBillDate, '2026-11-20');
});

console.log(`\n${passed} check(s) passed`);
if (process.exitCode) console.error('\nSome checks failed.');
