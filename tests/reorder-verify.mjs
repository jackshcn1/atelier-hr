/*
 * tests/reorder-verify.mjs
 *
 * The re-ordering layer: what Petpooja's report gives us, and what we work
 * out from it.
 *
 * There are two kinds of check here, and the split is the same one the owner
 * asked for everywhere else:
 *
 *   1. **The rules.** That the report is read the way Petpooja writes it, and
 *      that the rate, the weekday factor, the seasonal factor, the cover and
 *      the safety days come out right. Pure, so they are checked without a
 *      database and without a browser.
 *   2. **The real books.** That the consumption history is on file, that the
 *      packs on the shelf have stock against them, and that the vendors are
 *      ready to be told which packs they bring.
 *
 * Run: npm run test:reorder
 */

import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';

import {
  consumptionDateLabel,
  consumptionForm,
  dailyItemSales,
  dailyMaterialConsumption,
  parseConsumptionHtml,
  splitQuantity,
} from '../lib/petpoojaConsumption.js';
import {
  DEFAULT_ORDER_CYCLE_DAYS,
  MIN_SAFETY_DAYS,
  coverDays,
  groupByVendor,
  median,
  reorderLine,
  safetyDays,
  seasonalFactor,
  usageRate,
  weekdayFactor,
} from '../lib/reorder.js';
import { buildPacks, isoDay, isoWeekday, onOrderMap, readStock, readUsage, stockKey, windowDays } from '../lib/reorderStore.js';
import { readAllRows } from '../lib/supabaseServer.js';

let passed = 0;
let failed = 0;
const failures = [];

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failed += 1;
    failures.push(`${name}\n    ${error.message}`);
  }
}

// ===========================================================================
// 1. Reading Petpooja's report.
// ===========================================================================

const SAMPLE_CARD = `
<div class="card ps-border ng-rounded-10 mx-3 mb-3 orders_card">
  <div class="card-header ng-rounded-top-rl ps-bg-purple">
    <p class="paragraph-sm-1 mb-0"> Order No - <span class="paragraph-md-2"> 29030 </span>
    <span data-bs-toggle="tooltip" title="Order Type = Delivery,Payment Type= Due Payment [Home Delivery]">
  </div>
  <div class="row mx-0">
    <div class="col-lg-6 col-12 ps-border-right px-0">
      <table class="ps-table table">
        <thead><tr><th>Item Name</th><th>Qty</th><th>Total Sellig Price (&#8377;)</th></tr></thead>
        <tbody>
          <tr>
            <td class="bg-white" data-title="6">
              <div class="ps-checkbox-group"><label class="ps-checkbox-container" for="1"><input type="checkbox" id="1" class="x row_sel" name="data[row_sel][1]" checked="checked" onchange="load_rm('10204868112')" value="1"><span class="ps-checkmark"> </span>Christmas Hamper @ 3699</label></div>
            </td>
            <td class="bg-white" data-title="6">6</td>
            <td class="bg-white" data-title="">21137.143 <input type="hidden" class="selling_amt_class" value="21137.143" /></td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="col-lg-6 col-12 px-0 ">
      <table class="ps-table table">
        <thead><tr><th>Raw material</th><th>Qty</th><th>Total Amount</th></tr></thead>
        <tbody id="10204868112">
          <tr><td data-title="53179394">Christmas Hamper 3699</td><td data-title="53179394">6.000 NOS</td><td data-title="">15119.994</td></tr>
          <tr><td data-title="53179394">Sugar Free Plum 800 Gm</td><td data-title="53179394">2.000 NOS</td><td data-title="">1828.58</td></tr>
        </tbody>
      </table>
    </div>
  </div>
</div>
`;

await check('the report is read as the orders it holds', () => {
  const parsed = parseConsumptionHtml(SAMPLE_CARD);
  assert.equal(parsed.orders.length, 1, 'one card is one order');
  assert.equal(parsed.orders[0].order_no, '29030');
  assert.equal(parsed.orders[0].order_type, 'Delivery');
  assert.equal(parsed.orders[0].payment_type, 'Due Payment [Home Delivery]');
  assert.equal(parsed.items.length, 1, 'one item was sold');
  assert.equal(parsed.materials.length, 2, 'two raw materials were used');
});

await check('the item is read with its number and its money', () => {
  const parsed = parseConsumptionHtml(SAMPLE_CARD);
  const item = parsed.items[0];
  assert.equal(item.item_name, 'Christmas Hamper @ 3699');
  assert.equal(item.item_qty, 6);
  assert.equal(item.item_price, 21137.143);
  assert.equal(item.item_id, '10204868112');
});

await check('the raw material keeps its unit — a gram is not a kilo', () => {
  const parsed = parseConsumptionHtml(SAMPLE_CARD);
  const first = parsed.materials[0];
  assert.equal(first.raw_material, 'Christmas Hamper 3699');
  assert.equal(first.rm_qty, 6);
  assert.equal(first.rm_unit, 'NOS');
  assert.equal(first.rm_amount, 15119.994);
});

await check('a quantity and its unit are two things', () => {
  assert.deepEqual(splitQuantity('6.000 NOS'), { qty: 6, unit: 'NOS' });
  assert.deepEqual(splitQuantity('150.000 GMS'), { qty: 150, unit: 'GMS' });
  assert.deepEqual(splitQuantity('2.5 KG'), { qty: 2.5, unit: 'KG' });
  assert.deepEqual(splitQuantity('nothing here'), { qty: null, unit: '' });
});

await check('a window is asked for the way Petpooja writes it', () => {
  assert.equal(consumptionDateLabel('2026-12-24'), '24 Dec 2026');
  assert.equal(consumptionDateLabel(new Date('2026-06-05T00:00:00Z')), '05 Jun 2026');
  const form = consumptionForm({ from: '2026-11-25', to: '2026-12-24' });
  assert.equal(form['data[ConsumedItemDetail][search_date]'], '25 Nov 2026');
  assert.equal(form['data[ConsumedItemDetail][to_date]'], '24 Dec 2026');
});

await check('a day with nothing used is a day of zero, not a day missing', () => {
  const days = { '29030': '2026-12-23' };
  const daily = dailyMaterialConsumption(
    [
      { order_no: '29030', raw_material: 'Plum Cake 500gm', rm_qty: 4, rm_unit: 'NOS', rm_amount: 1080 },
      { order_no: '29030', raw_material: 'Plum Cake 500gm', rm_qty: 2, rm_unit: 'NOS', rm_amount: 540 },
    ],
    days,
  );
  assert.equal(daily.length, 1, 'one material, one day');
  assert.equal(daily[0].rm_qty, 6, 'the two lines are added together');
  assert.equal(daily[0].day, '2026-12-23');
});

await check('an order we have no day for is left out, not guessed at', () => {
  const daily = dailyMaterialConsumption(
    [{ order_no: '99999', raw_material: 'Plum Cake 500gm', rm_qty: 4, rm_unit: 'NOS', rm_amount: 1080 }],
    { '29030': '2026-12-23' },
  );
  assert.equal(daily.length, 0, 'no day means no row');
});

await check('what was sold is read the same way', () => {
  const daily = dailyItemSales(
    [{ order_no: '29030', item_name: 'Cappuccino', item_qty: 2, item_price: 400 }],
    { '29030': '2026-12-23' },
  );
  assert.equal(daily.length, 1);
  assert.equal(daily[0].item_qty, 2);
  assert.equal(daily[0].item_value, 400);
});

// ===========================================================================
// 2. The rules.
// ===========================================================================

await check('the middle of a set is the middle, not the average', () => {
  assert.equal(median([1, 2, 3, 4, 5]), 3);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
  assert.equal(median(['x', 4, 2]), 3, 'words are not numbers and are left out');
});

await check('the rate is every day of the window, the quiet days included', () => {
  // **A pack used once in ten days is used at 0.1 a day** — and a cover of
  // ten days then asks for one pack. A median would say zero, and nothing
  // would ever be ordered.
  const rate = usageRate([0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  assert.equal(Math.round(rate.rate * 100) / 100, 0.1);
  assert.equal(rate.typical, 0, 'a typical day is nothing');
  assert.equal(rate.days, 10);
});

await check('a weekday is only believed when there are three of them', () => {
  assert.equal(weekdayFactor([10, 10], 5), 1, 'two Fridays is an accident');
  assert.equal(weekdayFactor([10, 10, 10, 10, 10], 5), 2, 'five Fridays is a Friday');
  assert.equal(weekdayFactor([5, 5, 5], 5), 1, 'a Friday like any other day');
});

await check('a month is measured against the ordinary day of the year', () => {
  const byMonth = {
    '2026-10': [10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
    '2026-11': [10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
    '2026-12': [20, 20, 20, 20, 20, 20, 20, 20, 20, 20],
  };
  // The ordinary day of that window is 13.33 a day.
  const ordinary = 400 / 30;
  const factor = seasonalFactor(byMonth, '2026-12', ordinary);
  assert.equal(factor, 1.5, 'December runs at one and a half times an ordinary day');
  assert.equal(seasonalFactor(byMonth, '2026-11', ordinary), 0.75, 'and November at three quarters of one');
  assert.equal(seasonalFactor(byMonth, '2026-01', ordinary), 1, 'a month we know nothing about is left alone');

  // **The rate and the factor multiply back to the month.** December really
  // uses 20 a day, and the ordinary rate times the factor has to say so —
  // otherwise December's order is asked for twice over.
  assert.equal(Math.round(ordinary * factor * 100) / 100, 20);
});

await check('the cover is the longer of the delivery and the cycle, plus the safety', () => {
  // **The lead time and the order cycle are the same kind of thing** — how
  // long we are without a delivery — so the longer of the two is the cover,
  // and the safety sits on top of it.
  assert.equal(coverDays({ leadTimeDays: 2, safetyDays: 1, orderCycleDays: 2 }), 3);
  assert.equal(coverDays({ leadTimeDays: 0, safetyDays: 1, orderCycleDays: 2 }), 3);
  assert.equal(coverDays({ leadTimeDays: 6, safetyDays: 1, orderCycleDays: 2 }), 7, 'a vendor who takes six days to answer needs six days of stock');
});

await check('the safety is sized by how much the days vary', () => {
  const steady = safetyDays([5, 5, 5, 5, 5, 5], 2);
  const jumpy = safetyDays([1, 1, 1, 20, 2, 2], 2);
  assert.ok(steady >= MIN_SAFETY_DAYS, 'there is always a day of safety');
  assert.ok(jumpy >= steady, 'a jumpy thing needs more cover than a steady one');
  // **The buffer is never more than half the order cycle.**
  assert.ok(safetyDays([1, 1, 1, 400, 2, 2], 2) <= 1, 'a buffer bigger than half a cycle is a stock policy');
  assert.ok(safetyDays([1, 1, 1, 400, 2, 2], 8) <= 4, 'and it grows with the cycle, never past half of it');
});

await check('a line carries its working, and the working adds up', () => {
  const line = reorderLine({
    itemName: 'Plum Cake 500gm',
    dailyValues: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
    weekdayValues: [],
    byMonth: {},
    onHand: 20,
    onOrder: 0,
    leadTimeDays: 2,
    orderCycleDays: 2,
    packSize: 12,
    unitCost: 270,
    unit: 'NOS',
  });
  const w = line.working;
  assert.equal(w.baseline_daily, 10);
  assert.equal(w.expected_daily, 10);
  assert.equal(w.min_level, 20, 'two days of delivery');
  assert.equal(w.target_level, 30, 'two days of cover and a day of safety');
  assert.equal(w.suggested_qty, 10, '10 short of the target');
  assert.equal(line.packs, 1, 'one pack of twelve');
  assert.equal(line.suggested_qty, 12, 'and the order is in whole packs');
  assert.equal(line.line_total, 12 * 270);
});

await check('a count below zero is not stock we owe', () => {
  // **The bills are not credited to Petpooja's stock**, so the ledger drifts
  // down by everything we use and reads below zero. That drift must not be
  // added to every order.
  const line = reorderLine({
    itemName: 'Egg Puff (a)',
    dailyValues: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
    onHand: -72,
    leadTimeDays: 1,
    orderCycleDays: 1,
  });
  assert.equal(line.working.on_hand, 0, 'the rack is not below nothing');
  assert.equal(line.working.counted_stock, -72, 'but the count is carried so a person can see it');
  assert.equal(line.working.suggested_qty, 20, 'and the order is the cover, not the cover plus the drift');
});

await check('what is already on its way is not ordered again', () => {
  const line = reorderLine({
    itemName: 'Plum Cake 500gm',
    dailyValues: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
    onHand: 20,
    onOrder: 30,
    leadTimeDays: 2,
    orderCycleDays: 2,
  });
  assert.equal(line.working.suggested_qty, 0, 'the shelf and the road between us are enough');
});

await check('only an order that has left counts as being on its way', () => {
  // **A draft sitting in the app has not gone anywhere.** It is not stock we
  // have, so it must not be subtracted from what we need to order — only an
  // order that has been approved, or pushed into Petpooja, counts.
  const onOrder = onOrderMap({
    drafts: [
      { id: 1, status: 'draft' },
      { id: 2, status: 'approved' },
      { id: 3, status: 'pushed' },
    ],
    lines: [
      { draft_id: 1, item_name: 'Plum Cake 500gm', suggested_qty: 100 },
      { draft_id: 2, item_name: 'Plum Cake 500gm', suggested_qty: 30 },
      { draft_id: 3, item_name: 'Plum Delight', suggested_qty: 20 },
    ],
  });
  assert.equal(onOrder.get('Plum Cake 500gm'), 30, 'the draft that has not left does not count');
  assert.equal(onOrder.get('Plum Delight'), 20, 'the pushed order counts');
  assert.equal(onOrder.get('Nothing At All'), undefined, 'a thing nobody ordered is not on its way');
});

await check('nothing is ordered out of stock we do not have', () => {
  const line = reorderLine({
    itemName: 'Plum Cake 500gm',
    dailyValues: [10],
    onHand: 500,
    leadTimeDays: 2,
    orderCycleDays: 2,
  });
  assert.equal(line.working.suggested_qty, 0);
  assert.equal(line.suggested_qty, 0);
});

await check('the lines are grouped by the vendor they are bought from', () => {
  const vendors = [
    { id: 34, name: 'Ambrosia', lead_time_days: 2, pack_size: 12 },
    { id: 32, name: 'Wholegrains', lead_time_days: 1, pack_size: 6 },
  ];
  const groups = groupByVendor(
    [
      { vendor_id: 34, item_name: 'Plum Cake 500gm', line_total: 9720 },
      { vendor_id: 34, item_name: 'Milk Cake 800 Gm', line_total: 5400 },
      { vendor_id: 32, item_name: 'Cream Bun (a)', line_total: 1200 },
    ],
    vendors,
  );
  assert.equal(groups.length, 2);
  const ambrosia = groups.find((g) => g.vendor_id === 34);
  assert.equal(ambrosia.vendor_name, 'Ambrosia');
  assert.equal(ambrosia.lines.length, 2);
  assert.equal(ambrosia.total, 15120);
  assert.equal(ambrosia.lead_time_days, 2);
});

await check('the window is a run of days, oldest first', () => {
  const days = windowDays('2026-12-24', 3);
  assert.deepEqual(days, ['2026-12-22', '2026-12-23', '2026-12-24']);
  assert.equal(isoDay(new Date('2026-12-04T00:00:00Z')), '2026-12-04');
  assert.equal(isoWeekday('2026-12-23'), 3, 'Wednesday is the third day of the ISO week');
  assert.equal(isoWeekday('2026-12-27'), 7, 'Sunday is the seventh');
  assert.equal(isoWeekday('2026-12-21'), 1, 'and Monday is the first');
});

await check('a name is matched the way a person would match it', () => {
  assert.equal(stockKey('Rum-n-raisin Cake [800 Grams] (a)'), stockKey('Rum-n-raisin Cake [800 Grams]'));
  assert.equal(stockKey('  Plum   Cake 500gm '), 'plum cake 500gm');
});

await check('the order cycle has a default, and it is a default and not a zero', () => {
  assert.equal(DEFAULT_ORDER_CYCLE_DAYS, 2);
});

// ===========================================================================
// 3. The real books.
// ===========================================================================

const env = Object.fromEntries(
  fs.readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
    .map((l) => {
      const at = l.indexOf('=');
      return [l.slice(0, at).trim(), l.slice(at + 1).trim()];
    }),
);
for (const [k, v] of Object.entries(env)) if (process.env[k] === undefined) process.env[k] = v;

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

await check('the consumption history is on file', async () => {
  const { count, error } = await supabase
    .from('petpooja_material_use')
    .select('*', { count: 'exact', head: true });
  if (error) throw new Error(error.message);
  assert.ok(count > 5000, `only ${count} rows of consumption history are on file`);
});

await check('the history runs from the middle of June to today', async () => {
  const { data, error } = await supabase
    .from('petpooja_material_use')
    .select('day')
    .order('day', { ascending: true })
    .limit(1);
  if (error) throw new Error(error.message);
  const { data: last } = await supabase
    .from('petpooja_material_use')
    .select('day')
    .order('day', { ascending: false })
    .limit(1);
  assert.ok(data[0].day >= '2026-06-01', `the history starts on ${data[0].day}`);
  assert.ok(last[0].day >= '2026-12-20', `the history ends on ${last[0].day}`);
});

await check('the packs on the shelf have a stock figure against them', async () => {
  const { count, error } = await supabase
    .from('stock_items')
    .select('*', { count: 'exact', head: true })
    .not('system_stock', 'is', null);
  if (error) throw new Error(error.message);
  assert.ok(count > 500, `only ${count} items carry a stock figure`);
});

await check('the two retail vendors are on file', async () => {
  const { data, error } = await supabase
    .from('vendors')
    .select('name')
    .ilike('name', '%ambrosia%');
  if (error) throw new Error(error.message);
  assert.equal(data.length, 1, 'Ambrosia is the vendor of the bakery packs');
  const { data: whole } = await supabase
    .from('vendors')
    .select('name')
    .ilike('name', '%wholegrain%');
  assert.equal(whole.length, 1, 'Wholegrains is the other one');
});

await check('a pack belongs to one vendor, and only one', async () => {
  const { data, error } = await supabase
    .from('vendor_items')
    .select('vendor_id, item_name');
  if (error) throw new Error(error.message);
  const byName = new Map();
  for (const row of data || []) {
    const seen = byName.get(row.item_name) || new Set();
    seen.add(Number(row.vendor_id));
    byName.set(row.item_name, seen);
  }
  for (const [name, vendors] of byName) {
    assert.equal(vendors.size, 1, `${name} is assigned to ${vendors.size} vendors`);
  }
});

await check('a wave too small for the table still reads the whole table', async () => {
  // **The wave is asked for in full, and the pages past the end of the table
  // come back empty.** So a wave that was too small must not stop the read
  // there — it asks the count and finishes. This wave is far too small on
  // purpose, so the check is on the fallback.
  const toDay = isoDay(new Date());
  const fromDay = isoDay(new Date(new Date(`${toDay}T00:00:00Z`).getTime() - 89 * 86400000));

  const rows = await readAllRows(
    (from, to) =>
      supabase
        .from('petpooja_material_use')
        .select('id, day, raw_material')
        .gte('day', fromDay)
        .lte('day', toDay)
        .order('id')
        .range(from, to),
    1000,
    {
      parallel: true,
      wavePages: 2,
      countQuery: () =>
        supabase
          .from('petpooja_material_use')
          .select('id', { count: 'exact', head: true })
          .gte('day', fromDay)
          .lte('day', toDay),
    },
  );

  const { count, error } = await supabase
    .from('petpooja_material_use')
    .select('id', { count: 'exact', head: true })
    .gte('day', fromDay)
    .lte('day', toDay);
  if (error) throw new Error(error.message);

  assert.ok(count > 2000, `the window holds only ${count} rows`);
  assert.equal(rows.length, count, `the read brought ${rows.length} rows of ${count}`);
});

// ---------------------------------------------------------------------------
// The window is read whole, and the shortlist is worked out of that read.
// ---------------------------------------------------------------------------

await check('the whole window is read, not the first thousand rows of it', async () => {
  // **A paged read stops at a thousand rows and says nothing when it does.**
  // The ninety-day window holds about fifteen thousand rows of use, so a read
  // that is not paged right would quietly work the rate out of a fraction of
  // the days — and nothing on the page would say so.
  const toDay = isoDay(new Date());
  const fromDay = isoDay(new Date(new Date(`${toDay}T00:00:00Z`).getTime() - 89 * 86400000));

  const { count, error } = await supabase
    .from('petpooja_material_use')
    .select('id', { count: 'exact', head: true })
    .gte('day', fromDay)
    .lte('day', toDay);
  if (error) throw new Error(error.message);

  const usage = await readUsage(supabase, fromDay, toDay);
  const daysRead = new Set();
  let rowsRead = 0;
  for (const entry of Object.values(usage)) {
    rowsRead += Object.keys(entry.byDay || {}).length;
    for (const day of Object.keys(entry.byDay || {})) daysRead.add(day);
  }

  assert.ok(count > 1000, `the window holds only ${count} rows — nothing to truncate`);
  assert.ok(
    daysRead.size >= 60,
    `the read covers only ${daysRead.size} days of the window`,
  );
  // Every day the rows fall on has to be a day the read knows about.
  const { data: days } = await supabase
    .from('petpooja_material_use')
    .select('day')
    .gte('day', fromDay)
    .lte('day', toDay);
  const distinct = new Set((days || []).map((row) => row.day));
  for (const day of distinct) {
    assert.ok(daysRead.has(day), `${day} is missing from the read`);
  }
});

await check('the pack shortlist is the one the same read gives', async () => {
  // **The shortlist used to be a second read of the same rows**, and the two
  // answers have to be the same list — a person assigning a pack to a vendor
  // must be choosing from the packs the suggestion was worked out from.
  const toDay = isoDay(new Date());
  const fromDay = isoDay(new Date(new Date(`${toDay}T00:00:00Z`).getTime() - 89 * 86400000));

  const usage = await readUsage(supabase, fromDay, toDay);
  const stock = await readStock(supabase);
  const packs = buildPacks(usage, stock);

  assert.ok(packs.length > 50, `the shortlist holds only ${packs.length} packs`);

  // Every pack must be a thing with a stock figure against it, and its own
  // days must add up to the use the read gave.
  for (const pack of packs) {
    const entry = usage[pack.name];
    assert.ok(entry, `${pack.name} is not in the read`);
    const total = Object.values(entry.byDay || {}).reduce((sum, v) => sum + Number(v || 0), 0);
    assert.equal(pack.days, Object.keys(entry.byDay || {}).length, `${pack.name} has the wrong days`);
    assert.equal(pack.total, Math.round(total * 100) / 100, `${pack.name} has the wrong total`);
    assert.ok(pack.per_day > 0, `${pack.name} shows no use at all`);
  }
});

// ===========================================================================

if (failed) {
  console.error(`\n${failed} check(s) failed:\n`);
  for (const f of failures) console.error(`  ✗ ${f}\n`);
  process.exit(1);
}
console.log(`\n${passed} check(s) passed`);
