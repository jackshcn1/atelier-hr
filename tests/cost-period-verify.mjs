/**
 * tests/cost-period-verify.mjs — the month a cost belongs to.
 *
 * **A bill is dated when it is raised, and a cost is incurred when it
 * happens.** They are not the same day. KSEB raises its electricity bill on
 * the first of the month for the month before it; pest control invoices in
 * the first half for the month that has just ended. So the books, which had
 * nothing but the date on the bill, filed every month's electricity in the
 * wrong month.
 *
 * These checks cover:
 *
 *   - the rules in `lib/costPeriod.js` — the supplier's rule, the period set
 *     by hand, and the month a bill is dated in;
 *   - the spread — a bill whose period covers more than one month carries a
 *     share of its amount in each of them;
 *   - the accountant's sheet — the period is found by its heading, and what is
 *     written on it is what the books follow;
 *   - the books themselves — every bill carries the period it was given, and
 *     a bill filed outside its supplier's rule can only have been set by hand.
 *
 * Run: npm run test:cost-period
 */

import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// The handlers read the database address and the service key from the
// environment, so they are loaded the way the server loads them.
for (const file of ['../.env.local', '../.env.development.local']) {
  try {
    for (const line of readFileSync(new URL(file, import.meta.url), 'utf8').split('\n')) {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (match && process.env[match[1]] === undefined) {
        process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
      }
    }
  } catch { /* not there */ }
}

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

const {
  BILL_PERIOD_RULES,
  DEFAULT_BILL_PERIOD_RULE,
  isBillPeriodRule,
  monthKeyFromDate,
  monthLabelOf,
  monthShares,
  monthsTouched,
  periodForInvoice,
  periodForMonth,
  periodLabel,
  resolvePeriod,
  ruleFor,
  shareInMonth,
  vendorRuleMap,
} = await import('../lib/costPeriod.js');
const { parseInvoiceSheet, periodCellTargets } = await import('../lib/invoiceSheet.js');
const { createClient } = await import('@supabase/supabase-js');

// ── The rules, checked on their own ────────────────────────────────────────

await check('a bill with no rule belongs to the month it is dated in', () => {
  const period = periodForInvoice('2026-09-01', DEFAULT_BILL_PERIOD_RULE);
  assert.equal(period.start, '2026-09-01');
  assert.equal(period.end, '2026-09-30');
});

await check('a supplier who bills for the month before shifts the bill', () => {
  // **KSEB raises its power bill on the first, for the month before.**
  const period = periodForInvoice('2026-09-01', 'previous');
  assert.equal(period.start, '2026-08-01');
  assert.equal(period.end, '2026-08-31');
});

await check('a supplier who bills for the month after shifts the bill', () => {
  const period = periodForInvoice('2026-09-01', 'next');
  assert.equal(period.start, '2026-10-01');
  assert.equal(period.end, '2026-10-31');
});

await check('the rule works across the turn of the year', () => {
  const period = periodForInvoice('2026-01-01', 'previous');
  assert.equal(period.start, '2025-12-01');
  assert.equal(period.end, '2025-12-31');
});

await check('the rule works across the turn of the month', () => {
  const period = periodForInvoice('2026-03-01', 'previous');
  assert.equal(period.start, '2026-02-01');
  assert.equal(period.end, '2026-02-28');
});

await check('there are three rules and one of them is the default', () => {
  assert.equal(BILL_PERIOD_RULES.same.offset, 0);
  assert.equal(BILL_PERIOD_RULES.previous.offset, -1);
  assert.equal(BILL_PERIOD_RULES.next.offset, 1);
  assert.equal(DEFAULT_BILL_PERIOD_RULE, 'same');
  assert.ok(isBillPeriodRule('previous'));
  assert.ok(!isBillPeriodRule('last month'));
  assert.ok(!isBillPeriodRule(''));
});

await check('a period set by hand is never moved by the rule', () => {
  const period = resolvePeriod(
    { invoice_date: '2026-09-01', period_start: '2026-07-01', period_end: '2026-07-31' },
    'previous',
  );
  assert.equal(period.start, '2026-07-01');
  assert.equal(period.end, '2026-07-31');
  assert.equal(period.source, 'manual');
});

await check('the rule says where a period came from', () => {
  const ruled = resolvePeriod({ invoice_date: '2026-09-01' }, 'previous');
  assert.equal(ruled.source, 'rule');
  assert.equal(ruled.start, '2026-08-01');

  const own = resolvePeriod({ invoice_date: '2026-09-01' }, 'same');
  assert.equal(own.source, 'invoice');
  assert.equal(own.start, '2026-09-01');
});

await check('a bill with no date belongs to no month', () => {
  const period = resolvePeriod({ invoice_date: null }, 'previous');
  assert.equal(period.start, null);
  assert.equal(period.end, null);
});

await check('a supplier is found under any spelling of their name', () => {
  const rules = vendorRuleMap([
    { name: 'Sequire Pest Control', bill_period_rule: 'previous' },
    { name: 'KSEB', bill_period_rule: 'previous' },
    { name: 'Airtel', bill_period_rule: 'same' },
  ]);
  assert.equal(ruleFor('Sequire Pest Control', rules), 'previous');
  assert.equal(ruleFor('sequire pest control', rules), 'previous');
  assert.equal(ruleFor('KSEB', rules), 'previous');
  assert.equal(ruleFor('Airtel', rules), 'same');
  // A supplier who is not on the list has the default rule.
  assert.equal(ruleFor('Some New Supplier', rules), 'same');
});

await check('a month is read out of a date as it is written', () => {
  assert.equal(monthKeyFromDate('2026-08-01'), '2026-08');
  assert.equal(monthKeyFromDate('2026-08-31'), '2026-08');
  assert.equal(monthKeyFromDate('2026-08'), '2026-08');
  assert.equal(monthKeyFromDate('nonsense'), null);
});

await check('a whole month is a period that covers it', () => {
  const period = periodForMonth('2026-08');
  assert.equal(period.start, '2026-08-01');
  assert.equal(period.end, '2026-08-31');
});

// ── The spread ─────────────────────────────────────────────────────────────

await check('a bill that covers one month carries all of it', () => {
  const period = periodForMonth('2026-08');
  assert.equal(shareInMonth(period, '2026-08'), 1);
  assert.equal(shareInMonth(period, '2026-07'), 0);
  assert.equal(shareInMonth(period, '2026-09'), 0);
});

await check('a bill that covers three months carries a third in each', () => {
  const period = { start: '2026-07-01', end: '2026-09-30' };
  const shares = monthShares(period);
  assert.equal(shares.length, 3);
  assert.deepEqual(shares.map((s) => s.key), ['2026-07', '2026-08', '2026-09']);
  for (const share of shares) assert.ok(Math.abs(share.share - 1 / 3) < 1e-9);
});

await check('a bill that covers part of two months is split between them', () => {
  const period = { start: '2026-08-15', end: '2026-09-14' };
  const shares = monthShares(period);
  assert.equal(shares.length, 2);
  assert.equal(shares[0].share, 0.5);
  assert.equal(shares[1].share, 0.5);
});

await check('the months a period touches are the ones in between', () => {
  assert.deepEqual(monthsTouched({ start: '2026-12-15', end: '2027-02-03' }), [
    '2026-12',
    '2027-01',
    '2027-02',
  ]);
  assert.deepEqual(monthsTouched({ start: '2026-08-01', end: '2026-08-31' }), ['2026-08']);
  assert.deepEqual(monthsTouched({ start: null, end: null }), []);
});

await check('a period is said in words', () => {
  assert.equal(periodLabel(periodForMonth('2026-08')), 'August 2026');
  assert.equal(periodLabel({ start: '2026-08-01', end: '2026-09-15' }), '1 Aug 2026 to 15 Sep 2026');
  assert.equal(periodLabel(null), '—');
  assert.equal(monthLabelOf('2026-08'), 'August 2026');
});

// ── The accountant's sheet ─────────────────────────────────────────────────

const SHEET_ROW = [
  'Timestamp',
  'Type of Expense',
  'Variable Cost Type',
  'Amount (Variable Cost)',
  'Date of Invoice (Variable Cost)',
  'Invoice Paid on (ignore if not paid) (Variable Cost)',
  'Supplier',
  'Entry ID',
  'Invoice Number',
  'Description',
  'Payment Mode',
  'Bank Reference',
  'Cost From',
  'Cost To',
];

const sheetRows = (extra) => [
  SHEET_ROW,
  [
    '12/9/2026 10:00:00',
    'Variable Cost',
    'Outlet Electricity',
    '119263.00',
    '9/1/2026',
    '',
    'KSEB',
    'entry-1',
    'KSEB-0912',
    'August power',
    'UPI',
    'UTR123',
    ...extra,
  ],
];

await check('the sheet carries the period the cost covers', () => {
  const parsed = parseInvoiceSheet(sheetRows(['2026-08-01', '2026-08-31']));
  assert.ok(parsed.ok, parsed.error);
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.entries[0].costFrom, '2026-08-01');
  assert.equal(parsed.entries[0].costTo, '2026-08-31');
});

await check('a sheet row with no period takes the supplier’s rule', () => {
  const parsed = parseInvoiceSheet(sheetRows([]));
  assert.ok(parsed.ok, parsed.error);
  assert.equal(parsed.entries[0].costFrom, null);
  assert.equal(parsed.entries[0].costTo, null);
});

await check('the period cells are found by their heading, not their place', () => {
  const rows = sheetRows(['2026-08-01', '2026-08-31']);
  // The columns are moved about — the sheet is the accountant's, and the
  // Form may add a question.
  const headings = rows[0];
  const from = headings.indexOf('Cost From');
  const to = headings.indexOf('Cost To');
  const moved = [...rows];
  moved[0] = [...headings];
  moved[0][from] = 'Cost To';
  moved[0][to] = 'Cost From';

  const cells = periodCellTargets(moved, [{ sourceKey: 'id:entry-1', start: '2026-07-01', end: '2026-07-31' }]);
  assert.ok(cells.ok, cells.error);
  assert.equal(cells.updates.length, 2);
  assert.equal(cells.missing.length, 0);
  const values = cells.updates.map((cell) => cell.value).sort();
  assert.deepEqual(values, ['2026-07-01', '2026-07-31']);
});

await check('a bill that is not on the sheet is reported missing', () => {
  const cells = periodCellTargets(sheetRows([]), [{ sourceKey: 'id:not-there', start: '2026-08-01', end: '2026-08-31' }]);
  assert.ok(cells.ok);
  assert.equal(cells.missing.length, 1);
});

// ── The books ──────────────────────────────────────────────────────────────

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

await check('every bill in the books carries the period it was given', async () => {
  let rows = [];
  for (let from = 0; from < 5000; from += 1000) {
    const { data, error } = await sb
      .from('expenses')
      .select('id, invoice_date, period_start, period_end, period_source')
      .order('id')
      .range(from, from + 999);
    if (error) throw error;
    if (!data || !data.length) break;
    rows = rows.concat(data);
  }
  assert.ok(rows.length > 0, 'there are no bills in the books');

  const untagged = rows.filter((row) => !row.period_start || !row.period_end);
  assert.equal(
    untagged.length,
    0,
    `${untagged.length} bill(s) carry no period — they would count in the wrong month`,
  );
});

await check('a supplier who bills for the month before is in the month before', async () => {
  const { data, error } = await sb
    .from('expenses')
    .select('invoice_date, period_start, vendor_name, period_source')
    .eq('vendor_name', 'KSEB');
  if (error) throw error;
  assert.ok((data || []).length > 0, 'KSEB has no bills in the books');

  for (const row of data) {
    const invoiceMonth = String(row.invoice_date).slice(0, 7);
    const periodMonth = String(row.period_start).slice(0, 7);
    assert.notEqual(
      periodMonth,
      invoiceMonth,
      `KSEB's bill dated ${row.invoice_date} is in ${periodMonth}, not the month before`,
    );

    if (row.period_source === 'rule') {
      // The rule put it there, so it must be exactly the month the rule gives.
      const ruled = periodForInvoice(row.invoice_date, 'previous');
      assert.equal(
        periodMonth,
        String(ruled.start).slice(0, 7),
        `KSEB's bill dated ${row.invoice_date} is in ${periodMonth}, not the month the rule gives it`,
      );
    } else {
      // It was set **by hand** — the owner's own figure, because only the
      // invoice can say which month the power is for. A hand-set period is
      // never moved by a rule, so it says so.
      assert.equal(
        row.period_source,
        'manual',
        `KSEB's bill dated ${row.invoice_date} says its period came from ${row.period_source}`,
      );
    }
  }
});

await check('a bill in a month its supplier’s rule would not give was set by hand', async () => {
  // **A rule can only put a bill in one place**, so a bill that sits in any
  // other month can only have got there by hand — the owner's own figure. This
  // matters because changing a supplier's rule moves the bills that follow it
  // and **leaves the ones set by hand alone**: a bill filed in a month the
  // rule did not give, but marked as the rule's own work, would be moved the
  // moment the rule changed, and the owner's figure lost.
  const { data: vendors, error: vendorError } = await sb
    .from('vendors')
    .select('name, bill_period_rule');
  if (vendorError) throw vendorError;
  const rules = vendorRuleMap(vendors || []);

  let rows = [];
  for (let from = 0; from < 5000; from += 1000) {
    const { data, error } = await sb
      .from('expenses')
      .select('invoice_date, period_start, period_source, vendor_name')
      .order('id')
      .range(from, from + 999);
    if (error) throw error;
    if (!data || !data.length) break;
    rows = rows.concat(data);
  }
  assert.ok(rows.length > 0, 'there are no bills in the books');

  for (const row of rows) {
    const rule = ruleFor(row.vendor_name, rules);
    const ruled = resolvePeriod({ invoice_date: row.invoice_date }, rule);
    if (String(row.period_start || '').slice(0, 10) === String(ruled.start || '').slice(0, 10)) {
      // The rule's own answer — however it came to be, it agrees.
      continue;
    }
    assert.equal(
      row.period_source,
      'manual',
      `${row.vendor_name}'s bill dated ${row.invoice_date} is in ${String(row.period_start).slice(0, 7)}, ` +
        `which is not the month its rule gives (${String(ruled.start).slice(0, 7)}), ` +
        'but it does not say it was set by hand',
    );
  }
});

await check('a supplier with no rule is in the month the bill is dated in', async () => {
  // A supplier with no rule has every bill in the month the bill is dated in
  // — **unless the month was set by hand.**
  //
  // Airtel is the case. Its telephone bill is raised on the 24th for the
  // billing cycle that ended on the 22nd, so the service runs from the 23rd of
  // one month to the 22nd of the next and no calendar month can say which one
  // it is. The accountant wrote that period on their sheet, so it is set **by
  // hand** — the owner's own figure — and a rule never moves it. The check
  // below says so rather than forcing the bill back into the month it is dated
  // in, which would put three days of October's calls in November and eleven
  // days of November's in October.
  const { data, error } = await sb
    .from('expenses')
    .select('invoice_date, period_start, period_end, vendor_name, period_source')
    .eq('vendor_name', 'Airtel');
  if (error) throw error;
  assert.ok((data || []).length > 0, 'Airtel has no bills in the books');

  for (const row of data) {
    if (row.period_source === 'manual') {
      // It was set **by hand**. It says so, and it carries the period it was
      // given — that period is never moved by a rule.
      assert.ok(
        row.period_start && row.period_end,
        `Airtel's bill dated ${row.invoice_date} says its period was set by hand, but carries no period`,
      );
      continue;
    }
    assert.equal(
      String(row.period_start).slice(0, 7),
      String(row.invoice_date).slice(0, 7),
      `Airtel's bill dated ${row.invoice_date} is in ${String(row.period_start).slice(0, 7)}, ` +
        'not the month it is dated in',
    );
  }
});

console.log(`\n${passed} checks passed.`);
