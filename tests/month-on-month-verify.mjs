/**
 * tests/month-on-month-verify.mjs
 *
 * The Month on Month page — one month against the month before it.
 *
 * These checks pin down the three rules the page runs on:
 *
 *   - **a change has to matter twice** — over the percentage *and* over the
 *     money. Either on its own is noise: a bill that triples from ₹900 to
 *     ₹2,700 is worth nothing, and a ₹20,000 bill that moves by ₹2,000 is
 *     worth a glance;
 *
 *   - **the movers are ranked by money, not by percentage** — a change is
 *     worth chasing by how much of it there was;
 *
 *   - **the salary is the payroll, not nothing** — the line items are picked
 *     out by the run they belong to, and a column that is not asked for is
 *     not there to match on. That bug made every month read a salary of zero,
 *     on the P&L and the Costs page as well as here.
 *
 * Run: npm run test:month-on-month
 */

import assert from 'node:assert/strict';
import {
  changeOf,
  compareSuppliers,
  supplierForCategory,
  supplierKey,
  verdictLine,
  DEFAULT_CHANGE_PERCENT,
  DEFAULT_CHANGE_AMOUNT,
} from '../lib/monthOnMonth.js';
import { actualFromRuns } from '../lib/financeSalary.js';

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

console.log('month on month');

await check('a change over the percentage and over the money is flagged', () => {
  const result = changeOf(120000, 100000, { percent: 10, amount: 5000 });
  assert.equal(result.percentChange, 20);
  assert.equal(result.big, true, '20% and ₹20,000 — both over the line');
});

await check('a change has to be over the money too', () => {
  const result = changeOf(3000, 900, { percent: 10, amount: 5000 });
  assert.equal(result.percentChange, 233.33);
  assert.equal(result.big, false, 'a big percentage on a small bill is not worth chasing');
});

await check('a big change in the money is not enough on its own', () => {
  const result = changeOf(22000, 20000, { percent: 10, amount: 5000 });
  assert.equal(result.percentChange, 10);
  assert.equal(result.big, false, '10% is not over 10%');
});

await check('a supplier that has just come on the books has no percentage', () => {
  const result = changeOf(98280, 0, { percent: 10, amount: 5000 });
  assert.equal(result.percentChange, null);
  assert.equal(result.kind, 'new');
  assert.equal(result.big, true, '₹98,280 of new cost is worth seeing');
});

await check('a supplier that has stopped is marked as stopped', () => {
  const result = changeOf(0, 262663, { percent: 10, amount: 5000 });
  assert.equal(result.kind, 'stopped');
  assert.equal(result.change, -262663);
  assert.equal(result.big, true);
});

await check('a small supplier that stopped is not flagged', () => {
  const result = changeOf(0, 800, { percent: 10, amount: 5000 });
  assert.equal(result.kind, 'stopped');
  assert.equal(result.big, false, '₹800 is not worth a chase');
});

await check('the defaults are the ones the owner chose', () => {
  assert.equal(DEFAULT_CHANGE_PERCENT, 10);
  assert.equal(DEFAULT_CHANGE_AMOUNT, 5000);
});

// --- the comparison ---------------------------------------------------------

const SUPPLIERS = new Map([
  ['flour', { key: 'flour', name: 'Wholegrains', billed: 153902, expected: 0, total: 153902, notInvoiced: [] }],
  ['ambrosia', { key: 'ambrosia', name: 'Ambrosia', billed: 386581, expected: 0, total: 386581, notInvoiced: [] }],
  ['rent', { key: 'rent', name: 'Koluthara Towers', billed: 262663, expected: 0, total: 262663, notInvoiced: [] }],
]);

const LAST_MONTH = new Map([
  ['flour', { key: 'flour', name: 'Wholegrains', billed: 42286, expected: 0, total: 42286, notInvoiced: [] }],
  ['ambrosia', { key: 'ambrosia', name: 'Ambrosia', billed: 386581, expected: 0, total: 386581, notInvoiced: [] }],
  ['rent', { key: 'rent', name: 'Koluthara Towers', billed: 0, expected: 262663, total: 262663, notInvoiced: [{ name: 'Outlet Rent', amount: 262663 }] }],
]);

await check('a late bill is not a saving', () => {
  // The rent was invoiced last month and has not been invoiced this month.
  // The books carry it either way, so the supplier's cost has not moved.
  const rows = compareSuppliers(SUPPLIERS, LAST_MONTH, { percent: 10, amount: 5000 });
  const rent = rows.find((row) => row.key === 'rent');
  assert.equal(rent.change, 0, 'the rent costs the same either way');
  assert.equal(rent.big, false, 'so it is not a movement worth chasing');
});

await check('the movers are ranked by the money that moved', () => {
  const rows = compareSuppliers(SUPPLIERS, LAST_MONTH, { percent: 10, amount: 5000 });
  const flour = rows.find((row) => row.key === 'flour');
  assert.equal(flour.change, 111616);
  assert.equal(rows[0].key, 'flour', 'the biggest movement is first');
});

await check('a supplier in only one month is still on the list', () => {
  const current = new Map(SUPPLIERS);
  current.set('newone', { key: 'newone', name: 'Rashtrawadi Traders', billed: 98280, expected: 0, total: 98280, notInvoiced: [] });
  const rows = compareSuppliers(current, LAST_MONTH, { percent: 10, amount: 5000 });
  const added = rows.find((row) => row.key === 'newone');
  assert.ok(added, 'the new supplier is on the list');
  assert.equal(added.kind, 'new');
  assert.equal(added.previous, 0);
});

await check('the whole list is kept, not only the flagged ones', () => {
  const rows = compareSuppliers(SUPPLIERS, LAST_MONTH, { percent: 10, amount: 5000 });
  assert.equal(rows.length, 3, 'every supplier is on the list');
});

await check('one supplier is one supplier, however it is spelled', () => {
  assert.equal(supplierKey('Koluthara Towers'), supplierKey('koluthara  towers'));
  assert.notEqual(supplierKey('Koluthara Towers'), supplierKey('Ambrosia'));
});

// --- who bills a category ----------------------------------------------------

await check('the supplier that bills a category is the one that invoiced it', () => {
  const invoices = [
    { vendor_name: 'Somebody Else', category: 'Outlet Rent', invoice_date: '2026-03-01' },
    { vendor_name: 'Koluthara Towers', category: 'Outlet Rent', invoice_date: '2026-10-01' },
    { vendor_name: 'Someone Else Again', category: 'Outlet Rent', invoice_date: '2026-04-01' },
  ];
  assert.equal(supplierForCategory(invoices, 'Outlet Rent'), 'Koluthara Towers');
});

await check('a category nobody has invoiced has no supplier', () => {
  assert.equal(supplierForCategory([], 'Staff Accommodation Rent'), null);
});

// --- the verdict -------------------------------------------------------------

await check('costs that rose faster than sales are called out', () => {
  const line = verdictLine({ costChange: 100, costPercent: 25, revenueChange: 200, revenuePercent: 21 });
  assert.match(line, /faster than sales/);
});

await check('costs that rose slower than sales are not', () => {
  const line = verdictLine({ costChange: 100, costPercent: 4, revenueChange: 200, revenuePercent: 21 });
  assert.match(line, /more slowly/);
});

await check('costs that rose while sales fell are called out', () => {
  const line = verdictLine({ costChange: 100, costPercent: 25, revenueChange: -200, revenuePercent: -21 });
  assert.match(line, /sales fell/);
});

// --- the salary ---------------------------------------------------------------

await check('the salary is the line items of the run, not nothing', () => {
  const runs = [{ id: 'run-1', run_type: 'regular', total_amount: 222741 }];
  const items = [
    { payroll_run_id: 'run-1', employee_id: '1', fixed_pay: 18871, variable_pay: 0, bonus_pay: 0 },
    { payroll_run_id: 'run-1', employee_id: '2', fixed_pay: 203870, variable_pay: 0, bonus_pay: 0 },
  ];
  const actual = actualFromRuns(runs, items);
  assert.equal(actual.processed, true);
  assert.equal(actual.amount, 222741, 'the salary is what the payroll cost');
  assert.equal(actual.employeeCount, 2);
});

await check("another run's line items are not counted", () => {
  const runs = [{ id: 'run-1', run_type: 'regular', total_amount: 100 }];
  const items = [{ payroll_run_id: 'run-2', employee_id: '1', fixed_pay: 999999, variable_pay: 0, bonus_pay: 0 }];
  const actual = actualFromRuns(runs, items);
  assert.equal(actual.amount, 0, 'a line item of another run is not this run’s salary');
});

await check('an advance is not a salary of its own', () => {
  // An off-cycle advance has no salary of its own — its fixed pay is zero.
  const runs = [
    { id: 'run-1', run_type: 'regular', total_amount: 100 },
    { id: 'run-2', run_type: 'adhoc', total_amount: 10267 },
  ];
  const items = [
    { payroll_run_id: 'run-1', employee_id: '1', fixed_pay: 100, variable_pay: 0, bonus_pay: 0 },
    { payroll_run_id: 'run-2', employee_id: '1', fixed_pay: 0, variable_pay: 0, bonus_pay: 10267 },
  ];
  const actual = actualFromRuns(runs, items);
  assert.equal(actual.amount, 100, 'the advance is cash out, not cost');
  assert.equal(actual.advanced, 10267, 'but it is reported as already advanced');
});

console.log(`\n${passed} check(s) passed`);
