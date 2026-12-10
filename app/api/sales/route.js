/**
 * app/api/sales/route.js — the Sales module's reads.
 *
 * The module is one question seen five ways:
 *
 *   trading   day by day: how many orders, how much, and which channel
 *   products  what was ordered, and how often
 *   channels  where the money comes from — the counter and the three apps
 *   bulk      the orders that are too big to be a retail bill
 *   ceo       the month, the week and today, on the real books
 *
 * ## The one rule that shapes every number here
 *
 * **These figures are gross** — what the customer paid, tax and charges
 * included — because that is what the order ledger holds, bill for bill.
 * The Finance pages show net sales, and the two are never added together or
 * swapped. A page that shows revenue says which one it is.
 *
 * **Cancelled bills are left out**, the way the Executive Sales Summary
 * leaves them out, so the ledger and the report count the same trade.
 *
 * ## Where the totals are worked out
 *
 * The orders table runs to tens of thousands of rows, and the database
 * refuses to aggregate through the normal API (`sum()` is not allowed). So
 * the order-level totals are worked out by Postgres itself, through the
 * `exec_sql_select` RPC, and the small tables are read whole.
 *
 * **The window is the one thing a visitor sends, and it is a pair of whole
 * dates or nothing.** `isoDay()` accepts a date and refuses everything else,
 * so what goes into the SQL is a date and never a fragment of somebody's
 * text.
 */

import { requirePermission } from '../../../lib/access.js';
import { NextResponse } from 'next/server';
import { getSupabase, selectRows } from '../../../lib/supabaseServer.js';
import { todayInIST } from '../../../lib/financePeriod.js';
import {
  SALES_RANGES,
  CHANNELS,
  averageBill,
  dishKey,
  isCreditOrder,
  rangeLabel,
  resolveRange,
  share,
} from '../../../lib/sales.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The biggest orders the Bulk page shows, unless the owner asks for fewer. */
const BULK_LIMIT = 100;
const BULK_DEFAULT_LINE = 10000;

/**
 * The window in SQL.
 *
 * @param {{from: string|null, to: string}} range a range whose days have already been checked
 * @param {string} extra anything else the rows must meet
 * @returns {string}
 */
function whereClause(range, extra = '') {
  const parts = range.from
    ? [`order_date between '${range.from}' and '${range.to}'`]
    : [`order_date <= '${range.to}'`];
  if (extra) parts.push(extra);
  return parts.join(' and ');
}

/** The figures of a window, and the three channels inside it. */
async function figures(supabase, range) {
  const rows = await selectRows(supabase, `
    select count(*)::int as orders,
           coalesce(sum(amount),0)::numeric as gross,
           count(*) filter (where channel='dine_in')::int as dine_in_orders,
           coalesce(sum(amount) filter (where channel='dine_in'),0)::numeric as dine_in_amount,
           count(*) filter (where channel='pick_up')::int as pick_up_orders,
           coalesce(sum(amount) filter (where channel='pick_up'),0)::numeric as pick_up_amount,
           count(*) filter (where channel='delivery')::int as delivery_orders,
           coalesce(sum(amount) filter (where channel='delivery'),0)::numeric as delivery_amount
    from public.customer_orders
    where ${whereClause(range)} and status <> 'Cancelled'`);

  const row = rows[0] || {};
  const orders = Number(row.orders || 0);
  const gross = Number(row.gross || 0);
  return {
    orders,
    gross,
    average: averageBill(gross, orders),
    channels: CHANNELS.map((channel) => ({
      key: channel.key,
      label: channel.label,
      orders: Number(row[`${channel.key}_orders`] || 0),
      gross: Number(row[`${channel.key}_amount`] || 0),
      share: share(row[`${channel.key}_amount`], gross),
      average: averageBill(row[`${channel.key}_amount`], row[`${channel.key}_orders`]),
    })),
  };
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const view = searchParams.get('view') || 'trading';

  // The CEO page answers for the person who runs the business, so it asks for
  // its own permission — the two are separate powers in the matrix.
  const key = view === 'ceo' ? 'view_ceo_dashboard' : 'view_sales';
  const { denied } = await requirePermission(request, key);
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const today = todayInIST();
    const range = resolveRange(
      searchParams.get('range'),
      searchParams.get('from'),
      searchParams.get('to'),
      today,
    );
    const common = { range: { ...range, label: rangeLabel(range) }, today };

    if (view === 'products') return await products(supabase, range, common);
    if (view === 'channels') return await channels(supabase, range, common);
    if (view === 'bulk') return await bulk(supabase, range, common, searchParams.get('line'));
    if (view === 'ceo') return await ceo(supabase, range, common, today);
    return await trading(supabase, range, common);
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error.message || 'The Sales module could not be read.' },
      { status: 500 },
    );
  }
}

/**
 * Day by day.
 *
 * The days run oldest first, with a running total down the side — the way a
 * ledger reads, so the last line is the period's whole.
 */
async function trading(supabase, range, common) {
  const [totals, days] = await Promise.all([
    figures(supabase, range),
    selectRows(supabase, `
      select order_date::text as date,
             count(*)::int as orders,
             coalesce(sum(amount),0)::numeric as gross,
             count(*) filter (where channel='dine_in')::int as dine_in_orders,
             coalesce(sum(amount) filter (where channel='dine_in'),0)::numeric as dine_in_amount,
             count(*) filter (where channel='pick_up')::int as pick_up_orders,
             coalesce(sum(amount) filter (where channel='pick_up'),0)::numeric as pick_up_amount,
             count(*) filter (where channel='delivery')::int as delivery_orders,
             coalesce(sum(amount) filter (where channel='delivery'),0)::numeric as delivery_amount
      from public.customer_orders
      where ${whereClause(range)} and status <> 'Cancelled'
      group by order_date order by order_date`),
  ]);

  let running = 0;
  const lines = days.map((day) => {
    const gross = Number(day.gross || 0);
    running += gross;
    return {
      date: day.date,
      orders: Number(day.orders || 0),
      gross,
      average: averageBill(gross, day.orders),
      running,
      channels: CHANNELS.map((channel) => ({
        key: channel.key,
        label: channel.label,
        orders: Number(day[`${channel.key}_orders`] || 0),
        gross: Number(day[`${channel.key}_amount`] || 0),
      })),
    };
  });

  return NextResponse.json({
    success: true,
    data: { ...common, ...totals, days: lines, bestDay: bestOf(lines) },
  });
}

/** The day the period did most. */
function bestOf(lines) {
  let best = null;
  for (const line of lines || []) {
    if (!best || line.gross > best.gross) best = line;
  }
  return best ? { date: best.date, gross: best.gross, orders: best.orders } : null;
}

/**
 * What was ordered.
 *
 * **The books know what an order was worth, not what each dish was worth.**
 * So the page counts the orders each dish was in, and says so on the page
 * rather than implying a figure it does not have.
 *
 * **The count is of orders, not of lines.** A dish written twice in one
 * order — and one dish in the ledger is, written "Red  Crunch Pastry" and
 * "Red Crunch Pastry" in the same order — is **one order**. So the spellings
 * are folded first, and the count is of the orders behind the folded name.
 *
 * **The folding is done in the database**, because the count has to be of
 * distinct orders and the orders are too many to count in the page. That
 * makes the rule live in two places — here and in `lib/sales.js` — so the
 * route **refuses to show a count when the two disagree**.
 */
async function products(supabase, range, common) {
  const rows = await selectRows(supabase, `
    with items as (
      select o.id as order_id, btrim(d) as dish
      from public.customer_orders o
      cross join lateral unnest(regexp_split_to_array(o.items, ',')) as d
      where ${whereClause(range)} and o.status <> 'Cancelled' and o.items is not null and o.items <> ''
    ),
    folded as (
      select order_id, lower(btrim(regexp_replace(dish, '\\s+', ' ', 'g'))) as key, dish
      from items where dish <> ''
    ),
    per_spelling as (
      select key, dish, count(*)::int as lines, count(distinct order_id)::int as orders
      from folded group by 1, 2
    ),
    best as (
      select key, dish,
             row_number() over (partition by key order by lines desc, orders desc, dish asc) as rn,
             count(*) over (partition by key) as spellings
      from per_spelling
    ),
    per_key as (
      select key, count(distinct order_id)::int as orders
      from folded group by 1
    )
    select k.key, k.orders, b.dish as name, b.spellings
    from per_key k
    join best b on b.key = k.key and b.rn = 1
    order by k.orders desc, b.dish asc`);

  const dishes = rows.map((row) => ({
    key: row.key,
    name: row.name,
    orders: Number(row.orders || 0),
    spellings: Number(row.spellings || 0),
  }));

  // The written rule and the query that carries it out must agree. If they
  // ever drift, the page must not show a count it cannot vouch for.
  const drift = dishes.filter((dish) => dishKey(dish.name) !== dish.key);
  if (drift.length) {
    throw new Error(
      `The counting rule and the books disagree on ${drift.length} dish name(s) — the Products page is not showing a figure it can vouch for.`
    );
  }

  const orders = await selectRows(supabase, `
    select count(*)::int as orders
    from public.customer_orders
    where ${whereClause(range)} and status <> 'Cancelled'`);

  return NextResponse.json({
    success: true,
    data: {
      ...common,
      orders: Number(orders[0]?.orders || 0),
      dishes,
      spellings: dishes.filter((dish) => dish.spellings > 1).length,
    },
  });
}

/**
 * Where the money comes from.
 *
 * **The counter and the three apps.** A Swiggy order with no brand on it —
 * Petpooja wrote plain "Swiggy" for 98 orders in March and April 2026 — is
 * counted as a marketplace and not against one of our pages, and the page
 * says so.
 */
async function channels(supabase, range, common) {
  const [totals, byChannel, byListing] = await Promise.all([
    figures(supabase, range),
    selectRows(supabase, `
      select coalesce(channel,'') as channel,
             count(*)::int as orders,
             coalesce(sum(amount),0)::numeric as gross
      from public.customer_orders
      where ${whereClause(range)} and status <> 'Cancelled'
      group by 1`),
    selectRows(supabase, `
      select coalesce(listing,'') as listing,
             count(*)::int as orders,
             coalesce(sum(amount),0)::numeric as gross
      from public.customer_orders
      where ${whereClause(range)} and status <> 'Cancelled'
      group by 1`),
  ]);

  const channels = CHANNELS.map((channel) => {
    const row = byChannel.find((r) => (r.channel || '') === channel.key);
    const orders = Number(row?.orders || 0);
    const gross = Number(row?.gross || 0);
    return {
      key: channel.key,
      label: channel.label,
      orders,
      gross,
      share: share(gross, totals.gross),
      average: averageBill(gross, orders),
    };
  });

  const listings = byListing
    .map((row) => ({
      key: row.listing || '',
      label: listingName(row.listing),
      orders: Number(row.orders || 0),
      gross: Number(row.gross || 0),
      share: share(row.gross, totals.gross),
      average: averageBill(row.gross, row.orders),
    }))
    .sort((a, b) => b.gross - a.gross);

  return NextResponse.json({ success: true, data: { ...common, ...totals, channels, listings } });
}

/**
 * A listing in words.
 *
 * The Customer section has the words for these already — the same page must
 * not call the same listing two names.
 */
function listingName(key) {
  const text = String(key || '').toLowerCase();
  if (text === 'zomato_atelier') return 'Zomato';
  if (text === 'swiggy_atelier') return 'Swiggy — Atelier';
  if (text === 'swiggy_ambrosia') return 'Swiggy — Ambrosia';
  if (text === 'swiggy') return 'Swiggy — brand not recorded';
  return 'The counter';
}

/**
 * The orders that are too big to be a retail bill.
 *
 * The line is the owner's to move, and the default is ₹10,000. **A bill
 * taken on credit is marked, not counted as money owed** — what is owed is
 * the Due Payment Report's own figure, which lives on the Finance page.
 */
async function bulk(supabase, range, common, line) {
  // **A line that was not asked for is the default line.** `Number(null)` is
  // zero — so the empty case is spelled out here, or the page would quietly
  // list every order instead of the big ones.
  const asked = line === null || line === undefined || line === '' ? NaN : Number(line);
  const threshold = Number.isFinite(asked) && asked >= 0 ? Math.min(asked, 10000000) : BULK_DEFAULT_LINE;

  const rows = await selectRows(supabase, `
    select order_date::text as date, order_no, customer_name, phone, items,
           amount, channel, payment_type, source
    from public.customer_orders
    where ${whereClause(range)} and status <> 'Cancelled' and amount >= ${threshold}
    order by amount desc, order_date desc
    limit ${BULK_LIMIT}`);

  const orders = rows.map((row) => ({
    date: row.date,
    order_no: row.order_no,
    customer: row.customer_name || '',
    phone: row.phone || '',
    items: row.items || '',
    amount: Number(row.amount || 0),
    channel: row.channel || '',
    payment: row.payment_type || '',
    credit: isCreditOrder(row.payment_type),
  }));

  let running = 0;
  for (const order of orders) running += order.amount;

  const credit = orders.filter((order) => order.credit);
  const creditTotal = credit.reduce((sum, order) => sum + order.amount, 0);

  return NextResponse.json({
    success: true,
    data: {
      ...common,
      threshold,
      orders,
      shown: orders.length,
      total: running,
      credit: { count: credit.length, amount: creditTotal },
    },
  });
}

/**
 * The executive view.
 *
 * **Both revenue figures, each saying what it is.** The ledger's gross is
 * what the customers paid; the Executive Sales Summary's net sales is the
 * same trade before the tax. They are shown side by side and never added
 * together.
 */
async function ceo(supabase, range, common, today) {
  const month = today.slice(0, 7);
  const monthStart = `${month}-01`;
  const lastMonthKey = previousMonth(month);
  const lastMonthStart = `${lastMonthKey}-01`;
  const lastMonthTo = sameDayLastMonth(today);

  const [thisMonth, lastMonth, monthDays, todayRow, weekRow, revenue, months] = await Promise.all([
    figures(supabase, { from: monthStart, to: today }),
    figures(supabase, { from: lastMonthStart, to: lastMonthTo }),
    selectRows(supabase, `
      select order_date::text as date, count(*)::int as orders,
             coalesce(sum(amount),0)::numeric as gross
      from public.customer_orders
      where order_date between '${monthStart}' and '${today}' and status <> 'Cancelled'
      group by order_date order by order_date`),
    selectRows(supabase, `
      select count(*)::int as orders, coalesce(sum(amount),0)::numeric as gross
      from public.customer_orders
      where order_date = '${today}' and status <> 'Cancelled'`),
    selectRows(supabase, `
      select count(*)::int as orders, coalesce(sum(amount),0)::numeric as gross
      from public.customer_orders
      where order_date between '${weekStart(today)}' and '${today}' and status <> 'Cancelled'`),
    selectRows(supabase, `
      select month, total, dine_in, pick_up, delivery, is_complete, window_end::text
      from public.finance_monthly_revenue
      order by month`),
    selectRows(supabase, `
      select to_char(order_date,'YYYY-MM') as month,
             count(*)::int as orders,
             coalesce(sum(amount),0)::numeric as gross
      from public.customer_orders
      where status <> 'Cancelled'
      group by 1 order by 1`),
  ]);

  // How many people joined this month — a phone whose first order is this
  // month's. The people who were already here are not new.
  const newcomers = await selectRows(supabase, `
    select count(*)::int as people
    from (
      select phone, min(order_date) as first_order
      from public.customer_orders
      where is_linked and status <> 'Cancelled'
      group by phone
    ) t
    where first_order between '${monthStart}' and '${today}'`);

  const netRow = revenue.find((row) => row.month === month);
  const grossRow = months.find((row) => row.month === month);

  const ledgerByMonth = new Map(months.map((row) => [row.month, row]));
  const netByMonth = new Map(revenue.map((row) => [row.month, row]));
  const trend = [...ledgerByMonth.keys()].sort().map((key) => {
    const net = netByMonth.get(key);
    return {
      month: key,
      gross: Number(ledgerByMonth.get(key).gross || 0),
      orders: Number(ledgerByMonth.get(key).orders || 0),
      net: net ? Number(net.total || 0) : null,
      // The window the report's own figure covers — so the table can say which
      // days it is talking about.
      netWindow: net ? `${net.window_start} → ${net.window_end}` : null,
    };
  });

  const best = bestOf(
    monthDays.map((day) => ({
      date: day.date,
      gross: Number(day.gross || 0),
      orders: Number(day.orders || 0),
    })),
  );

  const last = lastMonth || {};
  const now = thisMonth || {};
  const todayRowOne = todayRow[0] || {};
  const weekRowOne = weekRow[0] || {};

  return NextResponse.json({
    success: true,
    data: {
      ...common,
      month: {
        key: month,
        gross: Number(now.gross || 0),
        orders: Number(now.orders || 0),
        average: Number(now.average || 0),
        net: netRow ? Number(netRow.total || 0) : null,
        channels: now.channels || [],
      },
      lastMonth: {
        key: lastMonthKey,
        gross: Number(last.gross || 0),
        orders: Number(last.orders || 0),
        // **No net figure here on purpose.** The Executive Sales Summary's row
        // for a month is the whole month, while the gross beside it is the
        // same days of the month before — so the two would not be the same
        // trade. The month's own net is in the table, where the window is
        // said.
      },
      today: {
        date: today,
        orders: Number(todayRowOne.orders || 0),
        gross: Number(todayRowOne.gross || 0),
      },
      week: {
        from: weekStart(today),
        orders: Number(weekRowOne.orders || 0),
        gross: Number(weekRowOne.gross || 0),
      },
      bestDay: best,
      newCustomers: Number(newcomers[0]?.people || 0),
      trend,
      trendNote:
        'Each month’s net sales are the Executive Sales Summary’s own figure, and the gross beside it is the order ledger’s own bills for the same month — the same trade seen two ways, never added together. While a month is still running the report can be a day ahead of the ledger, because the two are pulled separately.',
      netNote: netRow
        ? `The net sales for ${month} are what the Executive Sales Summary reports for ${netRow.window_end}.`
        : 'The Executive Sales Summary has no row for this month yet.',
    },
  });
}

/** The month before a month. */
function previousMonth(month) {
  const [year, m] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, m - 2, 1));
  return date.toISOString().slice(0, 7);
}

/**
 * The same day of the month before.
 *
 * Where the month before is shorter, the day is held to its last one — the
 * 31st of March is compared with the 28th of February, not with the 3rd.
 *
 * @param {string} today 'YYYY-MM-DD'
 * @returns {string}
 */
function sameDayLastMonth(today) {
  const [year, month, day] = today.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month - 1, 0));
  const wanted = Math.min(day, lastDay.getUTCDate());
  return new Date(Date.UTC(year, month - 2, wanted)).toISOString().slice(0, 10);
}

/** The Monday of this week. */
function weekStart(today) {
  const date = new Date(`${today}T00:00:00Z`);
  const weekday = (date.getUTCDay() + 6) % 7; // Monday is the first day here
  date.setUTCDate(date.getUTCDate() - weekday);
  return date.toISOString().slice(0, 10);
}
