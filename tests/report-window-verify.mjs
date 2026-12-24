/**
 * tests/report-window-verify.mjs
 *
 * The window a report covers, and what may be compared with the books.
 *
 * **A report that did not cover the window it was asked about cannot say that
 * a bill is gone.** That is not a theory: the Debit Notes list hid its own
 * date boxes behind a date-range control, so the pull never set the window and
 * the report came back with the seven days the page opens with — while the
 * refresh compared it with ninety days of bills. Every debit note older than
 * seven days would have looked like a note Petpooja no longer has, and the
 * second refresh would have taken them out of the books.
 *
 * So three things are pinned down here:
 *
 *   - the report's own From / To boxes are found, even when the page hides
 *     them, and they are the pair the report reads;
 *   - the window is written in the words the page writes dates in;
 *   - only the window the report really covered may be compared with the
 *     books, and a report that says nothing compares nothing.
 *
 * Run: npm run test:report-window
 */

import assert from 'node:assert/strict';
import {
  reportDateBoxes,
  dateWordsForPage,
  comparisonWindow,
} from '../scripts/petpooja-sync.mjs';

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

// The shape of a Petpooja Debit Notes page: the report's own From / To boxes,
// hidden behind the date-range control, and one more box of the same class
// nowhere near a date.
const DEBIT_NOTES_PAGE = [
  { index: 0, id: 'restaurant_name', name: 'data[restaurant][name]', cls: 'form-control', value: 'Atelier' },
  { index: 1, id: 'SaleInvoiceStartDate', name: 'data[Sale][invoice_start_date]', cls: 'form-control set-calendar', value: '18 Dec 2026' },
  { index: 2, id: 'SaleInvoiceEndDate', name: 'data[Sale][invoice_end_date]', cls: 'form-control set-calendar', value: '24 Dec 2026' },
  { index: 3, id: 'SaleMrnNo', name: 'data[Sale][mrn_no]', cls: 'form-control', value: '' },
];

await check('the report\'s own date boxes are found, hidden or not', () => {
  const pair = reportDateBoxes(DEBIT_NOTES_PAGE);
  if (!pair) throw new Error('no pair was found');
  if (pair.from.id !== 'SaleInvoiceStartDate') throw new Error(`from "${pair.from.id}"`);
  if (pair.to.id !== 'SaleInvoiceEndDate') throw new Error(`to "${pair.to.id}"`);
});

await check('a page with one date box has no pair', () => {
  const pair = reportDateBoxes([
    { index: 0, id: 'SaleInvoiceStartDate', name: 'data[Sale][invoice_start_date]', cls: 'form-control set-calendar', value: '18 Dec 2026' },
    { index: 1, id: 'SaleMrnNo', name: 'data[Sale][mrn_no]', cls: 'form-control', value: '' },
  ]);
  if (pair !== null) throw new Error('a pair was found');
});

await check('a page with no date boxes at all has no pair', () => {
  const pair = reportDateBoxes([
    { index: 0, id: 'restaurant_name', name: 'data[restaurant][name]', cls: 'form-control', value: 'Atelier' },
  ]);
  if (pair !== null) throw new Error('a pair was found');
});

await check('two boxes of that class are taken in the order they are in', () => {
  // Nothing says which is the From box and which is the To box, but the From
  // box comes before the To box on the page.
  const pair = reportDateBoxes([
    { index: 0, id: 'box_one', name: 'data[Sale][one]', cls: 'form-control set-calendar', value: '1 Jan 2026' },
    { index: 1, id: 'box_two', name: 'data[Sale][two]', cls: 'form-control set-calendar', value: '24 Dec 2026' },
  ]);
  if (!pair) throw new Error('no pair was found');
  if (pair.from.id !== 'box_one') throw new Error(`from "${pair.from.id}"`);
  if (pair.to.id !== 'box_two') throw new Error(`to "${pair.to.id}"`);
});

await check('three boxes with nothing to tell them apart are left alone', () => {
  const pair = reportDateBoxes([
    { index: 0, id: 'box_one', name: 'data[Sale][one]', cls: 'form-control set-calendar', value: '' },
    { index: 1, id: 'box_two', name: 'data[Sale][two]', cls: 'form-control set-calendar', value: '' },
    { index: 2, id: 'box_three', name: 'data[Sale][three]', cls: 'form-control set-calendar', value: '' },
  ]);
  if (pair !== null) throw new Error('a pair was found');
});

const DATES = {
  iso: '2026-09-01',
  dmyWords: '1 Sep 2026',
  dmySlash: '01/09/2026',
  dmyHyphen: '01-09-2026',
};
const END_DATES = {
  iso: '2026-12-24',
  dmyWords: '24 Dec 2026',
  dmySlash: '24/12/2026',
  dmyHyphen: '24-12-2026',
};

await check('a date is written in the words the page writes dates in', () => {
  const words = dateWordsForPage('18 Dec 2026', DATES, END_DATES);
  if (words.from !== '1 Sep 2026') throw new Error(`from "${words.from}"`);
  if (words.to !== '24 Dec 2026') throw new Error(`to "${words.to}"`);
});

await check('a page that writes dates with slashes is written with slashes', () => {
  const words = dateWordsForPage('18/12/2026', DATES, END_DATES);
  if (words.from !== '01/09/2026') throw new Error(`from "${words.from}"`);
  if (words.to !== '24/12/2026') throw new Error(`to "${words.to}"`);
});

await check('a page that writes plain dates is written with plain dates', () => {
  const words = dateWordsForPage('2026-12-18', DATES, END_DATES);
  if (words.from !== '2026-09-01') throw new Error(`from "${words.from}"`);
  if (words.to !== '2026-12-24') throw new Error(`to "${words.to}"`);
});

await check('the whole window may be compared when the report covered it', () => {
  const window = comparisonWindow({ from: '2026-09-26', to: '2026-12-24' }, '2026-09-26', '2026-12-24');
  if (!window) throw new Error('nothing may be compared');
  if (window.from !== '2026-09-26' || window.to !== '2026-12-24') {
    throw new Error(`${window.from} → ${window.to}`);
  }
});

await check('a report that covered less compares only what it covered', () => {
  // The page kept its own seven days. Only those seven days may be compared
  // — the rest of the window was never looked at, so nothing there can be
  // said to have gone.
  const window = comparisonWindow({ from: '2026-12-18', to: '2026-12-24' }, '2026-09-26', '2026-12-24');
  if (!window) throw new Error('nothing may be compared');
  if (window.from !== '2026-12-18') throw new Error(`from ${window.from}`);
  if (window.to !== '2026-12-24') throw new Error(`to ${window.to}`);
});

await check('a report that says nothing about its window compares nothing', () => {
  if (comparisonWindow(null, '2026-09-26', '2026-12-24') !== null) {
    throw new Error('something may be compared');
  }
  if (comparisonWindow({ from: null, to: null }, '2026-09-26', '2026-12-24') !== null) {
    throw new Error('something may be compared');
  }
});

await check('a report that covered no part of the window compares nothing', () => {
  if (comparisonWindow({ from: '2026-01-01', to: '2026-02-01' }, '2026-09-26', '2026-12-24') !== null) {
    throw new Error('something may be compared');
  }
});

console.log(`\n${passed} check(s) passed`);
