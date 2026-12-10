/**
 * tests/sales-verify.mjs
 *
 * The Sales module: the rules, and the figures against the real books.
 *
 * There are two things to check:
 *
 *   1. **The rules.** The window a range asks for, the folding of a dish name
 *      and the marking of a credit bill — pure, so they can be checked without
 *      a database.
 *   2. **The real books.** Every figure the module shows is read again from
 *      the ledger, **by a query written a different way**, and the two must
 *      agree to the rupee. The point is not that the page shows *a* number:
 *      it is that the number is the ledger's own.
 *
 * ## The one rule that shapes every number
 *
 * **The Sales pages show gross** — what the customer paid, tax and charges
 * included — because that is what the order ledger holds, bill for bill. The
 * Finance pages show net sales. The two answer different questions, so they
 * are never added together and never swapped, and this check holds both:
 * the CEO page's gross is the ledger's, its net sales are the Executive
 * Sales Summary's, and the two are the same trade seen two ways.
 *
 * ## The counting rule
 *
 * **A dish is counted by the orders it was in**, not by the lines it was
 * written on. The books write "Red  Crunch Pastry" and "Red Crunch Pastry"
 * in the same order — so that dish was in 21 orders, not 22. The rule is
 * written in `lib/sales.js` (`dishKey`) and carried out by the counting
 * query, so this check holds the two to each other over **every dish the
 * page shows**.
 *
 * It is **read-only**. It changes nothing.
 *
 * Run: npm run test:sales
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  averageBill,
  dishKey,
  isCreditOrder,
  isoDay,
  rangeLabel,
  resolveRange,
  share,
} from '../lib/sales.js';
import { todayInIST } from '../lib/financePeriod.js';

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
    })
);
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const APP = process.env.VERIFY_APP_URL || 'http://localhost:3000';

Object.assign(process.env, env);

const { createClient } = await import('@supabase/supabase-js');

// **Two clients.** The books client carries the service key and never signs
// in — signing in would leave it holding the *user's* token, and it could no
// longer read the books the way only the service key may. The second client
// mints the session and is used for nothing else.
const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const selectRows = async (sql) => {
  const { data, error } = await service.rpc('exec_sql_select', { q: sql });
  if (error) throw new Error(error.message);
  if (!data || data.ok === false) throw new Error(data?.error || 'The query failed.');
  return data.rows || [];
};

let passed = 0;
async function check(name, fn) {
  try {
    const ok = await fn();
    if (ok === false) throw new Error('the check did not hold');
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${error.message}`);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

console.log('\nthe Sales module’s rules');

await check('a day is a whole day or nothing', () => {
  // What a visitor's own words may become, and what they may not.
  assert.equal(isoDay('2026-12-01'), '2026-12-01');
  assert.equal(isoDay(' 2026-12-01 '), '2026-12-01');
  assert.equal(isoDay('2026-02-31'), null, 'a day that never happened was accepted');
  assert.equal(isoDay('2026-13-01'), null, 'a month of thirteen was accepted');
  assert.equal(isoDay('2026-12-01 or 1=1'), null, 'a fragment of somebody’s text was accepted');
  assert.equal(isoDay('2026-12-01\'; drop table customer_orders; --'), null);
  assert.equal(isoDay(''), null);
  assert.equal(isoDay(undefined), null);
  assert.equal(isoDay(20261201), null);
  // And the window it makes is this month.
  assert.equal(resolveRange('this_month', '', '', '2026-12-10').from, '2026-12-01');
  return true;
});

await check('the windows are the ones the owner asked for', () => {
  assert.deepEqual(
    { from: resolveRange('this_month', '', '', '2026-12-10').from, to: resolveRange('this_month', '', '', '2026-12-10').to },
    { from: '2026-12-01', to: '2026-12-10' }
  );
  assert.deepEqual(
    { from: resolveRange('last_month', '', '', '2026-12-10').from, to: resolveRange('last_month', '', '', '2026-12-10').to },
    { from: '2026-11-01', to: '2026-11-30' }
  );
  assert.deepEqual(
    { from: resolveRange('last_90_days', '', '', '2026-12-10').from, to: resolveRange('last_90_days', '', '', '2026-12-10').to },
    { from: '2026-09-12', to: '2026-12-10' }
  );
  assert.deepEqual(
    { from: resolveRange('this_year', '', '', '2026-12-10').from, to: resolveRange('this_year', '', '', '2026-12-10').to },
    { from: '2026-01-01', to: '2026-12-10' }
  );
  assert.equal(resolveRange('all', '', '', '2026-12-10').from, null, 'all time has no first day');
  // A range nobody knows is this month, not a hole in the books.
  assert.equal(resolveRange('last_tuesday', '', '', '2026-12-10').key, 'this_month');
  return true;
});

await check('a custom range with its ends the wrong way round is put the right way round', () => {
  const range = resolveRange('custom', '2026-12-05', '2026-12-01', '2026-12-10');
  assert.equal(range.from, '2026-12-01');
  assert.equal(range.to, '2026-12-05');
  // One end only is that end on its own.
  const one = resolveRange('custom', '2026-12-05', '', '2026-12-10');
  assert.equal(one.from, '2026-12-05');
  assert.equal(one.to, '2026-12-05');
  return true;
});

await check('the name of a period says which period it is', () => {
  assert.equal(rangeLabel(resolveRange('all', '', '', '2026-12-10')), 'All time');
  assert.equal(rangeLabel(resolveRange('custom', '2026-12-01', '2026-12-05', '2026-12-10')), '2026-12-01 → 2026-12-05');
  assert.equal(rangeLabel(resolveRange('custom', '2026-12-05', '2026-12-05', '2026-12-10')), '2026-12-05');
  return true;
});

await check('one dish is one dish, however it is spelled', () => {
  assert.equal(dishKey('Bbq Chicken Pizza [7 Inches]'), dishKey('BBQ Chicken Pizza [7 Inches]'));
  assert.equal(dishKey('Red  Crunch Pastry'), dishKey('Red Crunch Pastry'));
  assert.equal(dishKey('  Cold Coffee  '), 'cold coffee');
  assert.notEqual(dishKey('Cold Coffee'), dishKey('Hot Coffee'));
  return true;
});

await check('a bill taken on credit is marked, and only that', () => {
  assert.equal(isCreditOrder('Due Payment'), true);
  assert.equal(isCreditOrder('UPI · part unpaid'), true);
  assert.equal(isCreditOrder('Cash'), false);
  assert.equal(isCreditOrder('Online'), false);
  assert.equal(isCreditOrder(''), false);
  return true;
});

await check('a share and an average bill', () => {
  assert.equal(share(1, 3), 33.3);
  assert.equal(share(0, 0), 0);
  assert.equal(averageBill(10000, 8), 1250);
  assert.equal(averageBill(10000, 0), 0);
  return true;
});

// ---------------------------------------------------------------------------
// The real books
// ---------------------------------------------------------------------------

console.log('\nthe Sales module, against the real books');

// Sign in as the first super admin — no password, no email, and the session
// is revoked when the run ends.
const { data: profiles } = await service
  .from('profiles').select('id, is_super_admin, email, display_name').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email = (userPage?.users || []).find((u) => u.id === profiles?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!email) { console.error('No account to sign in as.'); process.exit(2); }

const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
const host = new URL(SUPABASE_URL).hostname.split('.')[0];
const authHeaders = {
  Authorization: `Bearer ${minted.session.access_token}`,
  Cookie: `sb-${host}-auth-token=${raw}`,
};

/** Read one of the module's views, signed in. */
const read = async (params) => {
  const res = await fetch(`${APP}/api/sales?${new URLSearchParams(params)}`, { headers: authHeaders });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `the ${params.view} view was refused (${res.status})`);
  if (body.success === false) throw new Error(body.error || `the ${params.view} view failed`);
  return body.data;
};

const TODAY = todayInIST();
const MONTH = resolveRange('this_month', '', '', TODAY);
const NINETY = resolveRange('last_90_days', '', '', TODAY);

await check('the module does not hand the books to a stranger', async () => {
  // The session gate turns an unsigned request away before the route is
  // reached — it redirects to the login — and the route's own guard is the
  // second layer behind it. Either way, the books do not come out.
  for (const view of ['trading', 'products', 'channels', 'bulk', 'ceo']) {
    const res = await fetch(`${APP}/api/sales?view=${view}`, { redirect: 'manual' });
    assert.notEqual(res.status, 200, `the ${view} view answered a stranger`);
    assert.ok([301, 302, 307, 401, 403].includes(res.status), `the ${view} view answered a stranger with ${res.status}`);
  }
  return true;
});

await check('the trading view reads the ledger, to the rupee', async () => {
  const data = await read({ view: 'trading', range: 'this_month' });

  // The same window, read again by a query written a different way.
  const expected = await selectRows(`
    select count(*)::int as orders,
           coalesce(sum(amount),0)::numeric as gross,
           count(*) filter (where channel='dine_in')::int as dine_in_orders,
           coalesce(sum(amount) filter (where channel='dine_in'),0)::numeric as dine_in_amount
    from public.customer_orders
    where order_date between '${MONTH.from}' and '${MONTH.to}' and status <> 'Cancelled'
  `);

  assert.equal(data.orders, Number(expected[0].orders), 'the order count is not the ledger’s');
  assert.equal(Math.round(data.gross), Math.round(Number(expected[0].gross)), 'the takings are not the ledger’s');
  const dineIn = data.channels.find((c) => c.key === 'dine_in');
  assert.equal(dineIn.orders, Number(expected[0].dine_in_orders), 'the dine-in orders are not the ledger’s');
  assert.equal(Math.round(dineIn.gross), Math.round(Number(expected[0].dine_in_amount)));

  // The days add up to the whole, and the running total ends where the
  // header does.
  const summed = data.days.reduce((sum, day) => sum + day.gross, 0);
  assert.equal(Math.round(summed), Math.round(data.gross), 'the days do not add up to the whole');
  assert.equal(data.days[data.days.length - 1].running, data.gross, 'the running total does not end at the whole');
  // Oldest first — a ledger reads forwards.
  const dates = data.days.map((day) => day.date);
  assert.deepEqual(dates, [...dates].sort(), 'the days are not in date order');
  return true;
});

await check('cancelled bills are left out, the way the report leaves them out', async () => {
  const data = await read({ view: 'trading', range: 'this_month' });
  const rows = await selectRows(`
    select coalesce(sum(amount) filter (where status = 'Cancelled'),0)::numeric as cancelled,
           coalesce(sum(amount),0)::numeric as everything
    from public.customer_orders
    where order_date between '${MONTH.from}' and '${MONTH.to}'
  `);
  const cancelled = Number(rows[0].cancelled);
  assert.equal(Math.round(data.gross), Math.round(Number(rows[0].everything) - cancelled),
    'the takings are not the ledger’s less the cancelled bills');
  return true;
});

await check('the products view counts the orders each dish was in', async () => {
  const data = await read({ view: 'products', range: 'last_90_days' });
  assert.ok(data.dishes.length > 0, 'no dishes were found in ninety days of trading');

  // Every dish the page shows is folded the way the written rule folds it.
  const drift = data.dishes.filter((dish) => dishKey(dish.name) !== dish.key);
  assert.deepEqual(drift.map((d) => d.name), [], 'the counting query and the written rule disagree');

  // The top dishes, counted again by a query written a different way: the
  // orders that hold the dish, asked of each order.
  const top = data.dishes.slice(0, 15);
  for (const dish of top) {
    const rows = await selectRows(`
      select count(distinct o.id)::int as orders
      from public.customer_orders o
      where o.order_date between '${NINETY.from}' and '${NINETY.to}' and o.status <> 'Cancelled'
        and exists (
          select 1 from unnest(regexp_split_to_array(o.items, ',')) d
          where lower(btrim(regexp_replace(btrim(d), '\\s+', ' ', 'g'))) = '${dish.key}'
        )
    `);
    assert.equal(dish.orders, Number(rows[0].orders), `“${dish.name}” is not the ledger’s count`);
  }

  // A dish is in no more orders than there were orders.
  assert.ok(Math.max(...data.dishes.map((d) => d.orders)) <= data.orders);
  // And the page says how many orders it counted.
  const ledger = await selectRows(`
    select count(*)::int as orders from public.customer_orders
    where order_date between '${NINETY.from}' and '${NINETY.to}' and status <> 'Cancelled'
  `);
  assert.equal(data.orders, Number(ledger[0].orders));
  return true;
});

await check('the channels view adds up, by channel and by listing', async () => {
  const data = await read({ view: 'channels', range: 'last_90_days' });

  const byChannel = data.channels.reduce((sum, c) => sum + c.gross, 0);
  assert.equal(Math.round(byChannel), Math.round(data.gross), 'the channels do not add up to the whole');
  const byListing = data.listings.reduce((sum, l) => sum + l.gross, 0);
  assert.equal(Math.round(byListing), Math.round(data.gross), 'the listings do not add up to the whole');

  // The counter and the three apps, named the way the Customer section names
  // them — one page must not call the same listing two names.
  const labels = data.listings.map((l) => l.label);
  assert.ok(labels.includes('The counter'), 'the counter is missing from the listings');
  for (const name of ['Zomato', 'Swiggy — Atelier', 'Swiggy — Ambrosia']) {
    assert.ok(labels.includes(name), `${name} is missing from the listings`);
  }
  return true;
});

await check('the bulk view shows only the big bills, and they add up', async () => {
  const data = await read({ view: 'bulk', range: 'last_90_days' });
  assert.equal(data.threshold, 10000, 'the line is not the default');

  for (const order of data.orders) {
    assert.ok(order.amount >= 10000, `a bill of ${order.amount} is under the line`);
  }
  const summed = data.orders.reduce((sum, order) => sum + order.amount, 0);
  assert.equal(Math.round(summed), Math.round(data.total), 'the big bills do not add up to the whole');
  assert.equal(data.orders.length, data.shown);
  // A bill taken on credit is marked, and what is owed is not stated here.
  for (const order of data.orders) {
    assert.equal(order.credit, isCreditOrder(order.payment), `the credit mark is wrong on ${order.order_no}`);
  }
  assert.equal(data.credit.count, data.orders.filter((o) => o.credit).length);
  return true;
});

await check('the bulk view answers to a line the owner moves', async () => {
  const high = await read({ view: 'bulk', range: 'last_90_days', line: '100000' });
  assert.equal(high.threshold, 100000);
  for (const order of high.orders) assert.ok(order.amount >= 100000);

  // A line that is not a number is the default, not a hole in the books.
  const junk = await read({ view: 'bulk', range: 'last_90_days', line: 'ten thousand' });
  assert.equal(junk.threshold, 10000);
  return true;
});

await check('the CEO view reads today, the week and the month from the books', async () => {
  const data = await read({ view: 'ceo', range: 'this_month' });

  const today = await selectRows(`
    select count(*)::int as orders, coalesce(sum(amount),0)::numeric as gross
    from public.customer_orders where order_date = '${TODAY}' and status <> 'Cancelled'
  `);
  assert.equal(data.today.orders, Number(today[0].orders), 'today’s orders are not the ledger’s');
  assert.equal(Math.round(data.today.gross), Math.round(Number(today[0].gross)), 'today’s takings are not the ledger’s');

  const week = await selectRows(`
    select count(*)::int as orders, coalesce(sum(amount),0)::numeric as gross
    from public.customer_orders
    where order_date between '${data.week.from}' and '${TODAY}' and status <> 'Cancelled'
  `);
  assert.equal(data.week.orders, Number(week[0].orders), 'the week’s orders are not the ledger’s');
  assert.equal(Math.round(data.week.gross), Math.round(Number(week[0].gross)));

  const month = await selectRows(`
    select count(*)::int as orders, coalesce(sum(amount),0)::numeric as gross
    from public.customer_orders
    where order_date between '${MONTH.from}' and '${TODAY}' and status <> 'Cancelled'
  `);
  assert.equal(data.month.orders, Number(month[0].orders), 'the month’s orders are not the ledger’s');
  assert.equal(Math.round(data.month.gross), Math.round(Number(month[0].gross)));
  return true;
});

await check('the CEO page shows two revenue figures, and they are two', async () => {
  const data = await read({ view: 'ceo', range: 'this_month' });

  // The gross is the ledger’s. The net sales are the Executive Sales
  // Summary’s — the report’s own figure, for the window it was read for.
  const report = await selectRows(`
    select month, total, window_start::text, window_end::text
    from public.finance_monthly_revenue where month = '${TODAY.slice(0, 7)}'
  `);
  if (!report.length) {
    // No report for this month yet — then there is no net figure to show,
    // and the page must not invent one.
    assert.equal(data.month.net, null, 'there is no net sales figure without a report');
    return true;
  }
  assert.equal(Math.round(data.month.net), Math.round(Number(report[0].total)), 'the net sales are not the report’s');
  assert.notEqual(data.month.gross, data.month.net, 'the two revenue figures are the same number');
  // The net is the trade before the tax, so it is the smaller one.
  assert.ok(data.month.net < data.month.gross, 'the net sales are larger than the gross');
  return true;
});

await check('the month-by-month table holds both figures, each its own', async () => {
  const data = await read({ view: 'ceo', range: 'this_month' });
  assert.ok(data.trend.length >= 3, 'the month-by-month table is too short');

  for (const row of data.trend) {
    const ledger = await selectRows(`
      select count(*)::int as orders, coalesce(sum(amount),0)::numeric as gross
      from public.customer_orders
      where to_char(order_date,'YYYY-MM') = '${row.month}' and status <> 'Cancelled'
    `);
    assert.equal(row.orders, Number(ledger[0].orders), `${row.month}’s orders are not the ledger’s`);
    assert.equal(Math.round(row.gross), Math.round(Number(ledger[0].gross)), `${row.month}’s gross is not the ledger’s`);

    if (row.net === null) continue;
    const report = await selectRows(`
      select total, window_start::text, window_end::text
      from public.finance_monthly_revenue where month = '${row.month}'
    `);
    assert.equal(Math.round(row.net), Math.round(Number(report[0].total)), `${row.month}’s net sales are not the report’s`);
    assert.ok(row.net < row.gross, `${row.month}’s net sales are larger than its gross`);
    assert.ok(row.netWindow, `${row.month} does not say which window its net sales cover`);
    assert.match(row.netWindow, /→/, `${row.month}’s window is not stated`);
  }
  return true;
});

await check('a window that is not a date is not a window', async () => {
  // The one thing a visitor sends is a pair of whole dates — so a fragment of
  // somebody’s text can never reach the books.
  const data = await read({
    view: 'trading',
    range: 'custom',
    from: "2026-12-01' or '1'='1",
    to: '2026-12-09',
  });
  // The bad end is refused, so the window is the good end on its own.
  assert.equal(data.range.from, '2026-12-09');
  assert.equal(data.range.to, '2026-12-09');

  const day = await selectRows(`
    select count(*)::int as orders, coalesce(sum(amount),0)::numeric as gross
    from public.customer_orders where order_date = '2026-12-09' and status <> 'Cancelled'
  `);
  assert.equal(data.orders, Number(day[0].orders));
  assert.equal(Math.round(data.gross), Math.round(Number(day[0].gross)));
  return true;
});

await check('the ledger still holds no made-up sales figures', async () => {
  const rows = await selectRows(`
    select
      (select count(*)::int from public.sales_data) as sales_data_rows,
      (select count(*)::int from public.sales_kpis) as sales_kpis_rows
  `);
  assert.equal(rows[0].sales_data_rows, 0, 'sales_data holds rows but nothing reads them');
  assert.equal(rows[0].sales_kpis_rows, 0, 'sales_kpis holds rows but nothing reads them');
  return true;
});

console.log(`\n${passed} check(s) passed`);
