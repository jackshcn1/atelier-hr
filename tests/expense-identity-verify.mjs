/**
 * tests/expense-identity-verify.mjs
 *
 * What a row in the books **is**, and when one row may take over another.
 *
 * A debit note is a credit against a supplier; a bill is money owed to one.
 * They are numbered in separate series that overlap, so the number on its own
 * is not an identity.
 *
 * That is not a theory. On 24 December 2026 a debit note from Ambrosia
 * numbered 262 took over the row of a bill of ₹4,860 that the accountant had
 * typed into their sheet — the bill was gone from the books, and a credit was
 * standing where a bill should have been. The pull looked the bill up by its
 * invoice number alone, and the number was the only thing it had.
 *
 * So these checks pin down:
 *
 *   - what a row is, and that a bill and a credit never share an identity;
 *   - that the same bill written two ways is still one bill, so a pull does
 *     not write it twice;
 *   - that a credit never takes over a bill, and a bill never takes over a
 *     bill of a **different** supplier that happens to carry the same number.
 *
 * Run: npm run test:identity
 */

import assert from 'node:assert/strict';
import { expenseRowKind, expenseRowKey, sheetRowFor } from '../scripts/petpooja-sync.mjs';
import { sameSupplier } from '../lib/vendorName.js';

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${error.message}`);
    process.exitCode = 1;
  }
}

// A bill, and a credit, from the same supplier and carrying the same number.
const BILL = {
  vendor_name: 'SREE ANJANEYA ENTERPRISES',
  invoice_number: '262',
  amount: 4860,
  debit_note: 0,
};
const CREDIT = {
  vendor_name: 'Ambrosia - The Classic Bakehouse',
  invoice_number: '262',
  amount: 0,
  debit_note: 2730,
};

console.log('expense identity');

await check('a row that carries a debit note is a credit', () => {
  assert.equal(expenseRowKind(CREDIT), 'credit');
});

await check('a row that carries no debit note is a bill', () => {
  assert.equal(expenseRowKind(BILL), 'bill');
  assert.equal(expenseRowKind({ ...BILL, debit_note: 0 }), 'bill');
  assert.equal(expenseRowKind({ ...BILL, debit_note: null }), 'bill');
});

await check('a bill and a credit with the same number are two rows', () => {
  assert.notEqual(expenseRowKey(BILL), expenseRowKey(CREDIT));
});

await check('the same bill written two ways is still one bill', () => {
  const shouted = { ...BILL, vendor_name: 'SREE ANJANEYA ENTERPRISES' };
  const tagged = { ...BILL, vendor_name: 'SREE ANJANEYA ENTERPRISES [Supplier]' };
  const spaced = { ...BILL, invoice_number: ' 262 ' };
  assert.equal(expenseRowKey(BILL), expenseRowKey(shouted));
  assert.equal(expenseRowKey(BILL), expenseRowKey(tagged));
  assert.equal(expenseRowKey(BILL), expenseRowKey(spaced));
});

await check('two suppliers with the same number are two bills', () => {
  const other = { ...BILL, vendor_name: 'Ambrosia - The Classic Bakehouse' };
  assert.notEqual(expenseRowKey(BILL), expenseRowKey(other));
});

await check('the same supplier written two ways is one supplier', () => {
  assert.equal(sameSupplier('AMBROSIA', 'Ambrosia'), true);
  assert.equal(sameSupplier('Ambrosia - The Classic Bakehouse [Supplier]', 'Ambrosia - The Classic Bakehouse'), true);
  assert.equal(sameSupplier('K R Agency', 'KR Agency'), true);
});

await check('a short name inside the long one is the same supplier', () => {
  assert.equal(sameSupplier('AMBROSIA', 'Ambrosia - The Classic Bakehouse'), true);
  assert.equal(sameSupplier('SREE ANJANEYA', 'SREE ANJANEYA ENTERPRISES'), true);
});

await check('two different suppliers are not the same supplier', () => {
  assert.equal(sameSupplier('Ambrosia - The Classic Bakehouse', 'G K PAINTS'), false);
  assert.equal(sameSupplier('Wholegrains - The Baker\'s Hub', 'KUMAR STORES'), false);
});

await check('a name of a few letters is not enough to match', () => {
  assert.equal(sameSupplier('KR', 'KR Agency'), false);
  assert.equal(sameSupplier('', 'Anything'), false);
});

// The sheet's rows, as they are found by their invoice number.
const sheetRows = [
  { id: 'sheet-262', source: 'sheet', vendor_name: 'SREE ANJANEYA ENTERPRISES', invoice_number: '262', debit_note: 0 },
  { id: 'sheet-236', source: 'sheet', vendor_name: 'G K PAINTS', invoice_number: '236', debit_note: 0 },
];

await check('a credit never takes over a bill the accountant typed', () => {
  assert.equal(sheetRowFor(sheetRows, CREDIT), null);
});

await check('a bill takes over the sheet\'s row of the same supplier', () => {
  const found = sheetRowFor(sheetRows, { ...BILL, vendor_name: 'SREE ANJANEYA' });
  assert.ok(found, 'the bill should find its row');
  assert.equal(found.id, 'sheet-262');
});

await check('a bill does not take over another supplier\'s row with the same number', () => {
  const ambrosiaBill = {
    vendor_name: 'Ambrosia - The Classic Bakehouse',
    invoice_number: '236',
    amount: 900,
    debit_note: 0,
  };
  const candidates = sheetRows.filter((row) => row.invoice_number === '236');
  assert.equal(sheetRowFor(candidates, ambrosiaBill), null);
});

await check('a sheet row that is a credit is never a candidate', () => {
  const sheetCredit = [{ id: 'sheet-credit', source: 'sheet', vendor_name: 'Ambrosia - The Classic Bakehouse', invoice_number: '262', debit_note: 2730 }];
  const ambrosiaBill = { vendor_name: 'Ambrosia - The Classic Bakehouse', invoice_number: '262', amount: 900, debit_note: 0 };
  assert.equal(sheetRowFor(sheetCredit, ambrosiaBill), null);
});

await check('a bill with no invoice number takes over nothing', () => {
  assert.equal(sheetRowFor(sheetRows, { ...BILL, invoice_number: '' }), null);
});

console.log(`\n${passed} checks passed`);
