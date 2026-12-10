/**
 * tests/finance-bills-verify.mjs
 *
 * The bills page can be looked at in two ways: a month — the window
 * Petpooja reports on — or a custom period, any span of days.
 *
 * And the list can be laid out in two ways: by supplier, or bill by bill in
 * the order each bill was entered into the books.
 *
 * These checks pin down that a period covers the bills it says it covers,
 * that a bill with no date belongs to no period, that the page says in
 * words what it is showing, that the two layouts answer "which bills are
 * unpaid?" the same way, and that the entry order really is the order the
 * bills came in.
 *
 * Run: npm run test:bills
 */

import assert from 'node:assert/strict';
import {
  billsInPeriod,
  billMatchesFilter,
  billsInEntryOrder,
  entryStamp,
  periodNote,
} from '../lib/financeBills.js';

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

const BILLS = [
  { id: 1, invoice_date: '2026-06-14', amount: 1000 },
  { id: 2, invoice_date: '2026-07-02', amount: 2000 },
  { id: 3, invoice_date: '2026-07-31', amount: 3000 },
  { id: 4, invoice_date: '2026-08-01', amount: 4000 },
  { id: 5, invoice_date: '2026-09-30', amount: 5000 },
  { id: 6, invoice_date: '2026-10-01', amount: 6000 },
  { id: 7, invoice_date: null, amount: 7000 },
];

const ids = (rows) => rows.map((row) => row.id);

await check('every month is every bill', () => {
  assert.deepEqual(ids(billsInPeriod(BILLS, { month: 'all' })), [1, 2, 3, 4, 5, 6, 7]);
});

await check('a month is the bills dated in it', () => {
  assert.deepEqual(ids(billsInPeriod(BILLS, { month: '2026-07' })), [2, 3]);
  assert.deepEqual(ids(billsInPeriod(BILLS, { month: '2026-09' })), [5]);
});

await check('a custom period is the bills dated inside it', () => {
  const rows = billsInPeriod(BILLS, { month: 'custom', from: '2026-07-01', to: '2026-09-30' });
  assert.deepEqual(ids(rows), [2, 3, 4, 5]);
});

await check('the ends of a custom period are included', () => {
  const rows = billsInPeriod(BILLS, { month: 'custom', from: '2026-07-02', to: '2026-09-30' });
  assert.deepEqual(ids(rows), [2, 3, 4, 5], 'a bill on the first day is in');
  const other = billsInPeriod(BILLS, { month: 'custom', from: '2026-07-03', to: '2026-09-30' });
  assert.deepEqual(ids(other), [3, 4, 5], 'a bill before the first day is out');
});

await check('a custom period with one end is still a period', () => {
  assert.deepEqual(ids(billsInPeriod(BILLS, { month: 'custom', from: '2026-08-01' })), [4, 5, 6]);
  assert.deepEqual(ids(billsInPeriod(BILLS, { month: 'custom', to: '2026-07-31' })), [1, 2, 3]);
});

await check('a custom period with no dates is every bill with a date on it', () => {
  const rows = billsInPeriod(BILLS, { month: 'custom' });
  assert.deepEqual(ids(rows), [1, 2, 3, 4, 5, 6]);
});

await check('a bill with no date belongs to no period', () => {
  for (const period of [
    { month: 'all' },
    { month: '2026-07' },
    { month: 'custom', from: '2026-01-01', to: '2026-12-31' },
  ]) {
    if (period.month === 'all') continue;
    const rows = billsInPeriod(BILLS, period);
    assert.ok(!ids(rows).includes(7), 'the undated bill is not in a period');
  }
});

await check('the page says what it is showing', () => {
  assert.match(periodNote({ month: 'all' }), /Every bill on record/);
  assert.match(periodNote({ month: '2026-08' }), /August 2026/);
  assert.match(periodNote({ month: 'custom', from: '2026-07-01', to: '2026-09-30' }), /2026-07-01 to 2026-09-30/);
  assert.match(periodNote({ month: 'custom', from: '2026-07-01' }), /onwards/);
  assert.match(periodNote({ month: 'custom', to: '2026-09-30' }), /up to/);
  assert.match(periodNote({ month: 'custom' }), /set the dates/);
});

// --------------------------------------------------------------------------
// The two layouts
// --------------------------------------------------------------------------

// Four bills: two unpaid, one paid, one debit note.
const MIXED = [
  { id: 'a', invoice_date: '2026-12-01', amount: 100, payment_status: 'unpaid', debit_note: 0 },
  { id: 'b', invoice_date: '2026-12-02', amount: 200, payment_status: 'paid', debit_note: 0 },
  { id: 'c', invoice_date: '2026-12-03', amount: 300, payment_status: 'unpaid', debit_note: 0 },
  { id: 'd', invoice_date: '2026-12-04', amount: 400, payment_status: 'unpaid', debit_note: 400 },
];

await check('the filter says which bills are unpaid', () => {
  const kept = MIXED.filter((bill) => billMatchesFilter(bill, 'unpaid')).map((b) => b.id);
  assert.deepEqual(kept, ['a', 'c', 'd'], 'the debit note is in the list of what is outstanding');
});

await check('the filter says which bills are paid', () => {
  const kept = MIXED.filter((bill) => billMatchesFilter(bill, 'paid')).map((b) => b.id);
  assert.deepEqual(kept, ['b'], 'a debit note is never a paid bill');
});

await check('the filter says which are debit notes', () => {
  const kept = MIXED.filter((bill) => billMatchesFilter(bill, 'returns')).map((b) => b.id);
  assert.deepEqual(kept, ['d']);
});

await check('the filter of all bills is every bill', () => {
  const kept = MIXED.filter((bill) => billMatchesFilter(bill, 'all')).map((b) => b.id);
  assert.deepEqual(kept, ['a', 'b', 'c', 'd']);
});

await check('a bill that is unpaid is unpaid whatever it is written like', () => {
  // Petpooja writes "Paid" and "Unpaid"; the old form wrote "due".
  assert.equal(billMatchesFilter({ id: 'x', payment_status: 'Paid' }, 'paid'), true);
  assert.equal(billMatchesFilter({ id: 'x', payment_status: 'settled' }, 'paid'), true);
  assert.equal(billMatchesFilter({ id: 'x', payment_status: 'due' }, 'unpaid'), true);
  assert.equal(billMatchesFilter({ id: 'x', payment_status: '' }, 'unpaid'), true);
});

// The entry order: bills that came in at different moments.
const ENTERED = [
  { id: '1', created_at: '2026-12-01T03:00:00Z' },
  { id: '2', created_at: '2026-12-10T03:16:25Z' },
  { id: '3', created_at: '2026-12-05T05:30:00Z' },
  { id: '4', created_at: '2026-11-20T10:00:00Z' },
];

await check('the newest bill entered comes first', () => {
  const order = billsInEntryOrder(ENTERED, 'newest').map((b) => b.id);
  assert.deepEqual(order, ['2', '3', '1', '4']);
});

await check('the oldest bill entered comes first the other way round', () => {
  const order = billsInEntryOrder(ENTERED, 'oldest').map((b) => b.id);
  assert.deepEqual(order, ['4', '1', '3', '2']);
});

await check('the entry order does not change the list it was given', () => {
  const before = ENTERED.map((b) => b.id);
  billsInEntryOrder(ENTERED, 'newest');
  billsInEntryOrder(ENTERED, 'oldest');
  assert.deepEqual(ENTERED.map((b) => b.id), before, 'the list is not sorted in place');
});

await check('bills entered at the same moment keep the same order every time', () => {
  // One nightly pull brings a batch in, all at the same moment.
  const batch = [
    { id: 'b', created_at: '2026-12-10T03:16:25Z' },
    { id: 'a', created_at: '2026-12-10T03:16:25Z' },
    { id: 'c', created_at: '2026-12-10T03:16:25Z' },
  ];
  const first = billsInEntryOrder(batch, 'newest').map((b) => b.id);
  const second = billsInEntryOrder([...batch].reverse(), 'newest').map((b) => b.id);
  assert.deepEqual(first, second, 'the same list, read twice, is read the same way');
});

await check('the entry order is by the entry, not by the date on the bill', () => {
  // A bill dated ahead of today, entered today — the two orders disagree.
  const rows = [
    { id: 'old', invoice_date: '2026-12-01', created_at: '2026-11-01T00:00:00Z' },
    { id: 'new', invoice_date: '2026-12-30', created_at: '2026-12-10T00:00:00Z' },
  ];
  assert.deepEqual(
    billsInEntryOrder(rows, 'newest').map((b) => b.id),
    ['new', 'old'],
    'entered last comes first, whatever the bill says'
  );
});

await check('the entry stamp says when, in our own time', () => {
  // 03:16 UTC is 08:46 in IST.
  const stamp = entryStamp('2026-12-10T03:16:25.640087Z');
  assert.equal(stamp.date, '10 Dec 2026');
  assert.equal(stamp.time, '08:46');
});

await check('a bill with no entry stamp says so rather than guessing', () => {
  assert.equal(entryStamp('').date, '—');
  assert.equal(entryStamp(null).date, '—');
  assert.equal(entryStamp('not a date').date, '—');
});

console.log(`\n${passed} check(s) passed`);
