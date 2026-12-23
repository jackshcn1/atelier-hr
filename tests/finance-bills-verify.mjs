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
  supplierMatchesFilter,
  showingNote,
  emptyNote,
  BILL_CARDS,
} from '../lib/financeBills.js';
import { dueBySupplier, dueWorking, payableWorking, rupees } from '../lib/debitNotes.js';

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

// ---------------------------------------------------------------------------
// The cards, and the list behind each of them.
//
// A card on the Bills page is a figure, and the reader's next question is
// always *which bills make this up?* — so each card names the list that
// answers it. These checks pin down that the figure on the card and the
// list behind it always agree: the same bills, the same count, the same
// money.
// ---------------------------------------------------------------------------

// Two suppliers with a bill still open, one that has been paid in full, and
// one that has only a debit note against it.
const BOOKS = [
  { id: 'a1', vendor_name: 'Fresh Co', invoice_date: '2026-12-01', amount: 1000, payment_status: 'unpaid', debit_note: 0 },
  { id: 'a2', vendor_name: 'Fresh Co', invoice_date: '2026-12-02', amount: 500, payment_status: 'paid', debit_note: 0 },
  { id: 'b1', vendor_name: 'Bright Ltd', invoice_date: '2026-12-03', amount: 2000, payment_status: 'unpaid', debit_note: 0 },
  { id: 'b2', vendor_name: 'Bright Ltd', invoice_date: '2026-12-04', amount: 300, payment_status: 'unpaid', debit_note: 300 },
  { id: 'c1', vendor_name: 'Cool Co', invoice_date: '2026-12-05', amount: 700, payment_status: 'paid', debit_note: 0 },
  { id: 'c2', vendor_name: 'Dull Co', invoice_date: '2026-12-06', amount: 400, payment_status: 'unpaid', debit_note: 400 },
];

// The suppliers, the way the page builds them.
const SUPPLIERS = [...dueBySupplier(BOOKS).values()];

// The figures the four cards carry.
const stillOwed = SUPPLIERS.reduce((sum, line) => sum + line.net, 0);
const alreadyPaid = SUPPLIERS.reduce((sum, line) => sum + line.paid, 0);
const debitNotes = SUPPLIERS.reduce((sum, line) => sum + line.returns, 0);
const suppliersOwed = SUPPLIERS.filter((line) => line.unpaidCount > 0).length;

// The bills a filter names.
const billsIn = (filter) => BOOKS.filter((bill) => billMatchesFilter(bill, filter));
// The suppliers a filter names.
const suppliersIn = (filter) => SUPPLIERS.filter((line) => supplierMatchesFilter(line, filter));

await check('every card opens a list that exists', () => {
  assert.equal(BILL_CARDS.length, 4, 'the page has four cards');
  for (const card of BILL_CARDS) {
    assert.ok(
      ['unpaid', 'paid', 'returns', 'owed', 'all'].includes(card.filter),
      `the list a card opens is one the page knows — ${card.filter}`
    );
  }
  assert.deepEqual(
    BILL_CARDS.map((card) => card.filter),
    ['unpaid', 'paid', 'returns', 'owed'],
    'the four cards open the four lists'
  );
});

await check('the suppliers owed card opens the supplier list', () => {
  // It counts suppliers, so a list of bills would not answer it.
  const card = BILL_CARDS.find((c) => c.filter === 'owed');
  assert.equal(card.view, 'supplier', 'the card brings the reader to the suppliers');
  for (const other of BILL_CARDS.filter((c) => c.filter !== 'owed')) {
    assert.equal(other.view, null, 'the other cards leave the layout as the reader left it');
  }
});

await check('the suppliers owed card and the list behind it are the same number', () => {
  assert.equal(suppliersOwed, 2, 'two suppliers have a bill still open');
  assert.equal(
    suppliersIn('owed').length,
    suppliersOwed,
    'the list the card opens has exactly as many suppliers as the card says'
  );
});

await check('the already paid card is the sum of the bills behind it', () => {
  const sum = billsIn('paid').reduce((total, bill) => total + Number(bill.amount || 0), 0);
  assert.equal(sum, alreadyPaid, 'the money on the card is the money in the list');
  assert.equal(alreadyPaid, 1200);
});

await check('the debit notes card is the sum of the bills behind it', () => {
  const sum = billsIn('returns').reduce((total, bill) => total + Number(bill.debit_note || 0), 0);
  assert.equal(sum, debitNotes, 'the money on the card is the money in the list');
  assert.equal(debitNotes, 700);
});

await check('the still owed card is the sum of what the suppliers list shows', () => {
  const shown = suppliersIn('unpaid').reduce((sum, line) => sum + line.net, 0);
  assert.equal(shown, stillOwed, 'the money on the card is the money in the list');
  assert.equal(stillOwed, 2700);
});

await check('the two layouts answer who is owed the same way', () => {
  for (const line of SUPPLIERS) {
    const open = line.rows.filter((bill) => billMatchesFilter(bill, 'owed')).length;
    assert.equal(open, line.unpaidCount, `the bills and the supplier count agree for ${line.name}`);
  }
});

await check('a supplier with only goods returned is not owed anything', () => {
  // Dull Co sent goods back and has no bill. The goods come off what is owed
  // — but there is nothing to come off, so the supplier is owed nothing, and
  // is not on the list of the suppliers we owe.
  const dull = SUPPLIERS.find((line) => line.name === 'Dull Co');
  assert.equal(dull.net, 0);
  assert.equal(dull.returns, 400, 'the goods are still on the books');
  assert.equal(supplierMatchesFilter(dull, 'owed'), false, 'but no bill is open');
});

// ---- The working behind the net payable ------------------------------------
//
// **What is owed is the total dues less the debit notes that come off them**,
// and the working is shown beside the figure — because a figure nobody can
// check is a figure they have to take on trust.
//
// The owner saw two suppliers on the same list, one of them showing a
// deduction and the other showing nothing, and nothing said why. Both had
// debit notes; the notes fell in different periods.

await check('the working shows the dues and the debit notes that come off', () => {
  const bright = SUPPLIERS.find((line) => line.name === 'Bright Ltd');
  const working = dueWorking(bright);
  assert.equal(working.dues, 2000, 'the dues');
  assert.equal(working.off, 300, 'the debit note that comes off');
  assert.equal(working.net, 1700, 'what is owed');
  assert.equal(working.working, '₹2,000 dues − ₹300 debit notes');
});

await check('a supplier with no debit notes at all is shown as its dues', () => {
  const fresh = SUPPLIERS.find((line) => line.name === 'Fresh Co');
  const working = dueWorking(fresh);
  assert.equal(working.working, '₹1,000 dues');
  assert.equal(working.settledNote, '', 'there is nothing to explain');
});

await check('the net payable is the dues less the debit notes that come off', () => {
  for (const line of SUPPLIERS) {
    const working = dueWorking(line);
    assert.equal(
      working.net,
      working.dues - working.off,
      `the working does not add up for ${line.name}`,
    );
  }
});

await check('a debit note from the settled period does not come off, and is named', () => {
  // **The case the owner asked about.** The bills were paid up to 20 October;
  // the dues run from 5 November; the goods came back on 20 October — in the
  // settled period — so nothing comes off the new dues.
  const settled = [
    { id: 's1', vendor_name: 'Past Co', invoice_date: '2026-10-10', amount: 5000, payment_status: 'paid', debit_note: 0 },
    { id: 's2', vendor_name: 'Past Co', invoice_date: '2026-10-20', amount: 400, payment_status: 'paid', debit_note: 400 },
    { id: 's3', vendor_name: 'Past Co', invoice_date: '2026-11-05', amount: 3000, payment_status: 'unpaid', debit_note: 0 },
  ];
  const past = [...dueBySupplier(settled).values()][0];

  assert.equal(past.unpaid, 3000, 'the dues');
  assert.equal(past.returnsOpen, 0, 'nothing comes off, because the note is in the settled period');
  assert.equal(past.net, 3000, 'what is owed');

  const working = dueWorking(past);
  assert.equal(working.working, '₹3,000 dues − ₹0 debit notes');
  assert.match(working.settledNote, /₹400 of debit notes belong to bills already settled/);
});

await check('a supplier with nothing owed has nothing to explain', () => {
  const dull = SUPPLIERS.find((line) => line.name === 'Dull Co');
  const working = dueWorking(dull);
  assert.equal(working.dues, 0);
  assert.equal(working.settledNote, '', 'there is no open period to explain');
});

await check('the working of the whole list is the sum of the lines', () => {
  const dues = SUPPLIERS.reduce((sum, line) => sum + line.unpaid, 0);
  const off = SUPPLIERS.reduce((sum, line) => sum + line.returnsOpen, 0);
  assert.equal(
    payableWorking(dues, off, off > 0),
    '₹3,000 dues − ₹300 debit notes',
    'the working adds up',
  );
  assert.equal(dues - off, stillOwed, 'and it lands on the figure the card carries');
});

await check('the money is written the way the page writes it', () => {
  assert.equal(rupees(1282341), '₹12,82,341');
  assert.equal(rupees(2644), '₹2,644');
  assert.equal(rupees(0), '₹0');
});

await check('the page says what the list is showing', () => {
  const note = showingNote('owed', 'supplier', 2, 4);
  assert.match(note, /Showing 2 of 4 suppliers/, 'it says how many of the period are shown');
  assert.match(note, /bill still open/, 'and which ones they are');
});

await check('the page says so when the list is everything', () => {
  assert.match(showingNote('all', 'bills', 6, 6), /Showing all 6 bills/);
});

await check('the empty list says why it is empty', () => {
  for (const filter of ['unpaid', 'paid', 'returns', 'owed', 'all']) {
    const note = emptyNote(filter, 'bills');
    assert.ok(note && note.length > 10, `the ${filter} list says something when it is empty`);
  }
  assert.match(emptyNote('unpaid', 'supplier'), /Every bill is paid/);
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
