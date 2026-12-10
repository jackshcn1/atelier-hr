/**
 * tests/revenue-reconciliation-verify.mjs
 *
 * The revenue reconciliation, checked against the live books.
 *
 * The books publish revenue in two places, and they are both right:
 *
 *   finance_monthly_revenue   the Executive Sales Summary — **net sales**
 *   customer_orders           the order ledger — the **gross bill**
 *
 * The rule that connects them is the report's own two columns:
 *
 *     the report's `Total (₹)`  =  the ledger's gross of the non-cancelled bills
 *
 * and that rule is enforced **at the pull**: the sync reads the report, asks
 * the ledger the same question, and **writes nothing** if the two disagree
 * (`calendarMonthTotals()` in `scripts/petpooja-sync.mjs`).
 *
 * This file is the offline half. It cannot ask Petpooja, so it reads what the
 * books keep — net sales per channel — and uses the 5% gross-up as a coarse
 * reading, with a tolerance. It also holds the rule that a month may only be
 * marked complete **once the month has actually ended**: November 2026 broke
 * that — the pull ran at 10am on the last day and the month was frozen
 * mid-flight — so the rule is checked in both directions, and a *new* break
 * cannot pass unnoticed.
 *
 * `memory/revenue-reconciliation.md` has the measurement and the history.
 *
 * It is **read-only**. It changes nothing.
 *
 * Run: npm run test:revenue
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { monthHasEnded, monthEndInstant, todayInIST } from '../lib/financePeriod.js';

const env = {};
for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const [key, ...value] = line.split('=');
  if (key && value) env[key.trim()] = value.join('=').trim();
}

const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);

const selectRows = async (sql) => {
  const { data, error } = await supabase.rpc('exec_sql_select', { q: sql });
  if (error) throw new Error(error.message);
  if (!data || data.ok === false) throw new Error(data?.error || 'The query failed.');
  return data.rows || [];
};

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

/** Whole days from one 'YYYY-MM-DD' to another. */
const daysBetween = (from, to) => {
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
};

/**
 * How far off the rule a month and channel may be before it is a failure.
 *
 * The measured residuals are under 1.6% for 29 of the 30 cells; the one that
 * is not is March's dine-in (2.13%) — and March reconciles to the rupee
 * against the report, so that gap is the `× 1.05` approximation's error and
 * not a hole in the ledger.
 *
 * The tolerance is 3% because this is the `× 1.05` reading, not the report's
 * own gross. The exact comparison happens at the pull.
 */
const TOLERANCE = 0.03;

const rows = await selectRows(`
with last_day as (
  select month,
         (date_trunc('month', window_end::date) + interval '1 month - 1 day')::date as lastday
  from public.finance_monthly_revenue
),
ledger as (
  select f.month, l.lastday, o.channel,
         sum(o.amount) as gross_all,
         sum(case when o.status <> 'Cancelled' then o.amount else 0 end) as gross_live,
         sum(case when o.status <> 'Cancelled' and o.order_date < l.lastday then o.amount else 0 end) as gross_live_before_last_day
  from public.finance_monthly_revenue f
  join last_day l on l.month = f.month
  join public.customer_orders o
    on o.order_date between f.window_start::date and f.window_end::date
  group by 1, 2, 3
)
select l.month, l.channel,
       l.gross_live, l.gross_live_before_last_day,
       case l.channel
         when 'dine_in'  then f.dine_in
         when 'pick_up'  then f.pick_up
         else f.delivery
       end as net_sales
from ledger l
join public.finance_monthly_revenue f on f.month = l.month
order by l.month, l.channel
`);

console.log(`\nReconciling ${rows.length} month-and-channel cells against the books\n`);

await check('the books hold months to reconcile', () => {
  assert.ok(rows.length >= 30, `expected at least 30 cells, got ${rows.length}`);
});

await check('every ended month and channel reconciles to net sales within the tolerance', () => {
  const today = todayInIST();
  const bad = [];
  const close = [];
  const running = new Set();
  for (const row of rows) {
    // The month that is still running is not judged here — the report is read
    // now and the ledger is a snapshot taken when the orders were last pulled,
    // so it is allowed to lead. It has its own check below.
    if (!monthHasEnded(row.month, { today })) {
      running.add(row.month);
      continue;
    }
    const target = Number(row.net_sales) * 1.05;
    if (!target) continue;
    // Two readings: the month as written, and the month with its last
    // calendar day taken off. The pull's window ends at midnight when the
    // report's date field carries no time, so that day can be missing.
    const live = Math.abs(Number(row.gross_live) - target) / target;
    const beforeLastDay = Math.abs(Number(row.gross_live_before_last_day) - target) / target;
    const best = Math.min(live, beforeLastDay);
    if (best > TOLERANCE) bad.push(`${row.month}/${row.channel} ${(best * 100).toFixed(2)}%`);
    else if (best > 0.016) close.push(`${row.month}/${row.channel} ${(best * 100).toFixed(2)}%`);
  }
  assert.deepEqual(bad, [], `these do not reconcile: ${bad.join(', ')}`);
  if (close.length) console.log(`      close, but inside the tolerance: ${close.join(', ')}`);
  if (running.size) console.log(`      the running month is judged by its own check: ${[...running].join(', ')}`);
});

await check("the running month's ledger is not stale", async () => {
  // The report is read now; the ledger is a snapshot taken when the orders
  // were last pulled. So the report is allowed to lead the ledger — but only
  // by the trade of the day or two that has not been pulled yet.
  //
  // A ledger that is days behind is a broken pull, and the missing trade
  // would then exist in only one place: the report. This is the check that
  // says so. (The order pull of 8 December 2026 broke this way — the ledger
  // was left on 7 December and the books silently disagreed.)
  const today = todayInIST();
  const month = today.slice(0, 7);
  const rows = await selectRows(`
    select f.month, f.total, f.window_start::text, f.window_end::text,
      (select coalesce(sum(o.amount), 0) from public.customer_orders o
        where o.order_date between f.window_start::date and f.window_end::date
          and o.status <> 'Cancelled') as gross,
      (select count(*) from public.customer_orders o
        where o.order_date between f.window_start::date and f.window_end::date
          and o.status <> 'Cancelled') as orders,
      (select min(o.order_date)::text from public.customer_orders o
        where o.order_date between f.window_start::date and f.window_end::date) as first_order,
      (select max(o.order_date)::text from public.customer_orders o
        where o.order_date between f.window_start::date and f.window_end::date) as last_order
    from public.finance_monthly_revenue f
    where f.month = '${month}'
  `);
  if (!rows.length) return; // the running month has no row yet — nothing to judge

  const row = rows[0];
  const gross = Number(row.gross);
  const implied = Number(row.total) * 1.05;
  const gap = implied - gross;

  // A day of trade, measured from the days the ledger does cover.
  const first = row.first_order ? new Date(`${row.first_order}T00:00:00Z`) : null;
  const last = row.last_order ? new Date(`${row.last_order}T00:00:00Z`) : null;
  const daysCovered = first && last ? Math.round((last - first) / 86400000) + 1 : 0;

  if (!gross) {
    // Nothing of the month in the ledger at all. That is normal on the first
    // day or two of a month; later on it means the pull never ran.
    const age = daysBetween(row.window_start, today);
    assert.ok(age <= 1, `the ledger holds nothing for ${month}, and the month is ${age} day(s) old — the order pull has not run`);
    return;
  }

  const dayTrade = gross / Math.max(daysCovered, 1);
  const allowed = dayTrade * 2.5;
  assert.ok(
    gap <= allowed,
    `the report leads the ledger by ${Math.round(gap).toLocaleString('en-IN')} for ${month}, which is more than ${Math.round(allowed).toLocaleString('en-IN')} — ${(gap / dayTrade).toFixed(1)} days of trade. The ledger holds ${row.orders} order(s) to ${row.last_order}; the order pull is behind.`,
  );
});

await check('the rule for when a month has ended is the one the sync uses', () => {
  // The rule itself, on the day it went wrong and the day after.
  assert.equal(monthHasEnded('2026-11', { today: '2026-11-28' }), false, 'before the last day');
  assert.equal(monthHasEnded('2026-11', { today: '2026-11-30' }), false, 'ON the last day — the day that was the bug');
  assert.equal(monthHasEnded('2026-11', { today: '2026-12-01' }), true, 'the day after the month ended');
  assert.equal(monthHasEnded('2026-11', { today: '2026-12-08' }), true, 'long after');
  // A month that is still running is not over, whatever the day is.
  assert.equal(monthHasEnded('2026-12', { today: '2026-12-08' }), false, 'the running month');
  // The last moment of a month is the last moment of its last day, in IST.
  assert.equal(monthEndInstant('2026-11').toISOString(), '2026-11-30T18:30:00.000Z', 'the end of November');
});

await check('no month is marked complete before the month had ended', async () => {
  const months = await selectRows(`
    select month, window_end, is_complete, synced_at
    from public.finance_monthly_revenue
    where is_complete = true
    order by month
  `);
  const early = [];
  for (const row of months) {
    const pulledAt = new Date(row.synced_at).getTime();
    const monthEnded = monthEndInstant(row.month).getTime();
    if (pulledAt < monthEnded) early.push(row.month);
  }
  assert.deepEqual(
    early,
    [],
    `these months were marked complete before they had ended: ${early.join(', ')}`
  );
});

await check('every month that has ended is marked complete and pulled after it ended', async () => {
  const months = await selectRows(`
    select month, is_complete, synced_at
    from public.finance_monthly_revenue
    order by month
  `);
  const today = todayInIST();
  const stale = [];
  for (const row of months) {
    if (!monthHasEnded(row.month, { today })) continue; // still running
    if (row.is_complete !== true) {
      stale.push(`${row.month} is not marked complete`);
      continue;
    }
    const pulledAt = new Date(row.synced_at).getTime();
    if (pulledAt <= monthEndInstant(row.month).getTime()) {
      stale.push(`${row.month} was pulled before it ended`);
    }
  }
  assert.deepEqual(stale, [], `these months are not final: ${stale.join(', ')}`);
});

await check('the money owed agrees with the Due Payment orders in the ledger', async () => {
  const row = await selectRows(`
    select
      (select coalesce(sum(remaining_amount), 0) from public.finance_receivables
        where month = (select max(month) from public.finance_receivables)) as reported_owed,
      (select coalesce(sum(amount), 0) from public.customer_orders
        where payment_type like '%Due%') as ledger_due_orders
  `);
  const reported = Number(row[0].reported_owed);
  const ledger = Number(row[0].ledger_due_orders);
  // The report carries invoices the ledger does not flag, and vice versa, so
  // this is a closeness check and not an equality.
  const off = Math.abs(reported - ledger) / reported;
  assert.ok(
    off < 0.02,
    `the Due Payment Report says ${reported} and the ledger's Due orders say ${ledger} — ${(off * 100).toFixed(2)}% apart`
  );
});

await check('the ledger is gross and the Executive Summary is net, so the ledger is the larger one', async () => {
  const row = await selectRows(`
    select
      (select coalesce(sum(amount), 0) from public.customer_orders) as ledger_gross,
      (select coalesce(sum(total), 0) from public.finance_monthly_revenue) as summary_net
  `);
  const gross = Number(row[0].ledger_gross);
  const net = Number(row[0].summary_net);
  assert.ok(gross > net, `the ledger (${gross}) should be the larger figure than the summary (${net})`);
  // And the gap must be roughly the tax, not something unmeasured.
  const grossUp = gross / net;
  assert.ok(
    grossUp > 1.03 && grossUp < 1.12,
    `the ledger should be 3–12% above the summary, it is ${((grossUp - 1) * 100).toFixed(2)}% above`
  );
});

await check('there are no orphaned sales tables left holding nothing', async () => {
  const row = await selectRows(`
    select
      (select count(*)::int from public.sales_data) as sales_data_rows,
      (select count(*)::int from public.sales_kpis) as sales_kpis_rows
  `);
  assert.equal(row[0].sales_data_rows, 0, 'sales_data holds rows but nothing reads them');
  assert.equal(row[0].sales_kpis_rows, 0, 'sales_kpis holds rows but nothing reads them');
});

console.log(`\n${passed} check(s) passed`);
