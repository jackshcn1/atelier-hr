/**
 * tests/standing-costs-verify.mjs — a standing cost that is not expected in a
 * month.
 *
 * **The standing-cost list is the checklist of what the restaurant expects to
 * pay every month.** A month whose invoice has not arrived carries the
 * **expected** amount, so the profit shown is not quietly understated while
 * the bill is in the post.
 *
 * But sometimes a cost is **not expected at all** in a month — the supplier did
 * not do the work, or did not bill for it, and no bill is coming. Carrying the
 * expected amount then is a guess the owner never made, and it shows in the
 * month's costs as a cost that was never incurred. The owner said so on
 * 17 December 2026, about the pest control: *"They didn't invoice us in
 * September. Let's skip their expense value from the September books."*
 *
 * These checks cover:
 *
 *   - the rule itself — a cost that is not expected in a month is said so, and
 *     the months are written as months;
 *   - the books — a cost that is not expected in a month carries nothing for
 *     it, and one that is expected carries its expected amount until its
 *     invoice arrives.
 *
 * Run: npm run test:standing-costs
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

const { monthCosts, notExpectedIn, monthlyAmount } = await import('../lib/financeCosts.js');
const { financePeriod, previousMonthKey, monthKeyOf } = await import('../lib/financePeriod.js');
const { createClient } = await import('@supabase/supabase-js');

// ── The rule ───────────────────────────────────────────────────────────────

await check('a cost that is not expected in a month is said so', () => {
  const cost = { skip_months: ['2026-09'] };
  assert.equal(notExpectedIn(cost, '2026-09'), true, 'the month it is not expected in');
  assert.equal(notExpectedIn(cost, '2026-08'), false, 'the month before');
  assert.equal(notExpectedIn(cost, '2026-10'), false, 'the month after');
});

await check('a cost with no months marked is expected in every month', () => {
  assert.equal(notExpectedIn({}, '2026-09'), false, 'no list at all');
  assert.equal(notExpectedIn({ skip_months: [] }, '2026-09'), false, 'an empty list');
  assert.equal(notExpectedIn({ skip_months: null }, '2026-09'), false, 'nothing there');
});

await check('the months a cost is not expected in are written as months', async () => {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  const { data, error } = await sb.from('fixed_costs').select('name, skip_months');
  if (error) throw error;
  assert.ok((data || []).length > 0, 'there are no standing costs in the books');

  for (const row of data || []) {
    for (const month of row.skip_months || []) {
      assert.match(
        String(month),
        /^\d{4}-\d{2}$/,
        `${row.name} has "${month}" among the months it is not expected in, which is not a month`,
      );
    }
  }
});

// ── The books ──────────────────────────────────────────────────────────────

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const { data: standingRows, error: standingError } = await sb
  .from('fixed_costs')
  .select('id, name, category, amount, billing_cycle, skip_months');
if (standingError) throw standingError;

await check('a cost that is not expected in a month carries nothing for it', async () => {
  let checked = 0;

  for (const cost of standingRows || []) {
    for (const month of cost.skip_months || []) {
      const costs = await monthCosts(sb, financePeriod(month));
      const row = costs.standing.find((one) => one.id === cost.id);
      assert.ok(row, `${cost.name} is not on the standing-cost list any more`);

      if (row.received) {
        // A bill arrived after all. The invoice counts — the mark is about the
        // expectation, not about the invoice.
        assert.equal(row.amount, row.invoiceTotal, `${cost.name} in ${month}`);
        continue;
      }

      assert.equal(row.skipped, true, `${cost.name} in ${month} is not marked as not expected`);
      assert.equal(row.amount, 0, `${cost.name} in ${month} still carries an amount`);
      checked += 1;
    }
  }

  assert.ok(checked > 0, 'no standing cost is marked as not expected in any month');
});

await check('a cost that is expected in a month carries its expected amount until the invoice arrives', async () => {
  let checked = 0;
  const months = [];
  let key = monthKeyOf();
  for (let back = 0; back < 18; back += 1) {
    months.push(key);
    key = previousMonthKey(key);
  }

  for (const cost of standingRows || []) {
    for (const month of months) {
      if ((cost.skip_months || []).includes(month)) continue;
      const costs = await monthCosts(sb, financePeriod(month));
      const row = costs.standing.find((one) => one.id === cost.id);
      if (!row || row.received) continue;
      assert.equal(
        row.amount,
        monthlyAmount(cost),
        `${cost.name} in ${month} does not carry its expected amount`,
      );
      checked += 1;
    }
  }

  assert.ok(checked > 0, 'there is no standing cost waiting for its invoice');
});

await check('a cost that is not expected in a month is not waiting for an invoice', async () => {
  for (const cost of standingRows || []) {
    for (const month of cost.skip_months || []) {
      const costs = await monthCosts(sb, financePeriod(month));
      const row = costs.standing.find((one) => one.id === cost.id);
      if (!row || row.received) continue;
      assert.ok(
        !costs.standingOutstanding.some((one) => one.id === cost.id),
        `${cost.name} in ${month} is still waiting for an invoice it is not getting`,
      );
    }
  }
});

console.log(`\n${passed} checks passed.`);
