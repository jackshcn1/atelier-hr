/**
 * lib/reorderStore.js — reading and writing what the re-ordering layer needs.
 *
 * ## The shape of the data
 *
 * Four tables are read, and they are read together because none of them
 * answers the question on its own:
 *
 *   petpooja_material_use   what we used, on each day
 *   stock_items             what is in the rack now
 *   vendor_items            who supplies what
 *   vendors                 how long they take, how much a pack holds
 *
 * **The window is filled in, day by day.** A day on which nothing was used
 * is a day of zero, not a day missing — and the rate a re-order is worked out
 * from is the mean over the whole window, so a day that is left out would
 * quietly understate it.
 */

import { reorderLine, groupByVendor, round2 } from './reorder.js';
import { readAllRows } from './supabaseServer.js';

/** How many days of history the working is built on. */
export const DEFAULT_WINDOW_DAYS = 90;

const pad = (n) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' for a date, in UTC. */
export function isoDay(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** The ISO weekday of a day: 1 is Monday, 7 is Sunday. */
export function isoWeekday(day) {
  const d = new Date(`${day}T00:00:00Z`);
  return d.getUTCDay() === 0 ? 7 : d.getUTCDay();
}

/**
 * Every day of the window, oldest first.
 *
 * @param {string} endDay the last day of the window
 * @param {number} days how many days
 * @returns {string[]}
 */
export function windowDays(endDay, days = DEFAULT_WINDOW_DAYS) {
  const out = [];
  const end = new Date(`${endDay}T00:00:00Z`);
  for (let i = days - 1; i >= 0; i -= 1) {
    out.push(isoDay(new Date(end.getTime() - i * 86400000)));
  }
  return out;
}

/**
 * The usage of every material, day by day.
 *
 * **Only the days it was used are here.** The days it was not used are added
 * back in by the caller, which knows the window — a day with nothing used is
 * a day of zero, and a day missing would quietly understate the rate.
 *
 * @param {object} supabase
 * @param {string} fromDay
 * @param {string} toDay
 * @returns {Promise<Record<string, {unit: string, byDay: Record<string, number>, byAmount: Record<string, number>}>>}
 */
export async function readUsage(supabase, fromDay, toDay) {
  // **The pages are asked for together.** A ninety-day window holds about
  // fifteen thousand rows — fifteen pages — and one after another that was
  // fifteen round trips, which is most of the time the page took to open.
  //
  // **The read is ordered by the row's own id.** A paged read with no fixed
  // sequence can serve the same row on two pages and miss another, so the
  // order is not a nicety: it is what makes the read whole.
  const rows = await readAllRows(
    (from, to) =>
      supabase
        .from('petpooja_material_use')
        .select('day, raw_material, rm_unit, rm_qty, rm_amount')
        .gte('day', fromDay)
        .lte('day', toDay)
        .order('id')
        .range(from, to),
    1000,
    {
      parallel: true,
      // **Twenty pages of room for fifteen thousand rows.** The wave is asked
      // for in full and the pages past the end come back empty, so the wave
      // has to be big enough for the table — and if it ever is not, the read
      // asks the count and finishes the job rather than stopping short.
      wavePages: 20,
      countQuery: () =>
        supabase
          .from('petpooja_material_use')
          .select('day', { count: 'exact', head: true })
          .gte('day', fromDay)
          .lte('day', toDay),
    },
  );

  const byMaterial = {};
  for (const row of rows) {
    const key = row.raw_material;
    if (!byMaterial[key]) {
      byMaterial[key] = { unit: row.rm_unit || '', byDay: {}, byAmount: {} };
    }
    const entry = byMaterial[key];
    entry.unit = entry.unit || row.rm_unit || '';
    const day = row.day;
    entry.byDay[day] = (entry.byDay[day] || 0) + Number(row.rm_qty || 0);
    entry.byAmount[day] = (entry.byAmount[day] || 0) + Number(row.rm_amount || 0);
  }
  return byMaterial;
}

/**
 * The days of the window, gathered into months and into weekdays.
 *
 * **Every day of the window is in both.** The month a thing was used in and
 * the weekday it was used on are worked out from the whole window, so a
 * Friday factor is measured against every Friday we hold and a December
 * factor against every day of December — and the days with nothing on them
 * are zeros, not absences.
 *
 * @param {string[]} calendar the days of the window, oldest first
 * @returns {{byMonth: Record<string, string[]>, byWeekday: Record<string, string[]>}}
 */
export function calendarShape(calendar) {
  const byMonth = {};
  const byWeekday = {};
  for (const day of calendar || []) {
    const month = day.slice(0, 7);
    if (!byMonth[month]) byMonth[month] = [];
    byMonth[month].push(day);

    const weekday = String(isoWeekday(day));
    if (!byWeekday[weekday]) byWeekday[weekday] = [];
    byWeekday[weekday].push(day);
  }
  return { byMonth, byWeekday };
}

/**
 * The stock in the racks now.
 *
 * **The name is matched the way a person would.** Petpooja's raw materials
 * and our item list are the same list under two names in two places, and a
 * raw material sometimes carries a suffix our list does not — so the name is
 * compared with its spaces and its trailing "(a)" set aside.
 *
 * **The raw material id is kept.** It is Petpooja's own id for the same thing,
 * and it is what a purchase order line is written with — a name cannot be
 * ordered, an id can.
 *
 * @param {object} supabase
 * @returns {Promise<Map<string, {name: string, unit: string, stock: number, category: string, rmId: string}>>}
 */
export async function readStock(supabase) {
  const rows = await readAllRows(
    (from, to) =>
      supabase
        .from('stock_items')
        .select('name, unit, system_stock, category, rm_id')
        .order('id')
        .range(from, to),
    1000,
    {
      parallel: true,
      wavePages: 4,
      countQuery: () => supabase.from('stock_items').select('id', { count: 'exact', head: true }),
    },
  );

  const byName = new Map();
  for (const row of rows) {
    const name = String(row.name || '').trim();
    if (!name) continue;
    byName.set(stockKey(name), {
      name,
      unit: row.unit || '',
      stock: Number(row.system_stock || 0),
      category: row.category || '',
      rmId: row.rm_id ? String(row.rm_id) : '',
    });
  }
  return byName;
}

/**
 * What a thing last cost.
 *
 * **The rate is the one the last bill carried.** A purchase order is priced
 * with what was paid last time, because that is the only price we can defend
 * — and a pack we have never bought has no price at all, so it is left out
 * rather than put on an order at zero.
 *
 * @param {object} supabase
 * @returns {Promise<Map<string, {rate: number, unit: string, date: string}>>}
 */
export async function readLatestRates(supabase) {
  const rows = await readAllRows(
    (from, to) =>
      supabase
        .from('petpooja_purchase_items')
        .select('item_name, unit, rate, invoice_date')
        .order('invoice_date', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to),
    1000,
    {
      parallel: true,
      wavePages: 12,
      countQuery: () =>
        supabase.from('petpooja_purchase_items').select('id', { count: 'exact', head: true }),
    },
  );

  const latest = new Map();
  for (const row of rows) {
    const name = String(row.item_name || '').trim();
    if (!name || latest.has(name)) continue;
    latest.set(name, {
      rate: Number(row.rate || 0),
      unit: row.unit || '',
      date: row.invoice_date ? String(row.invoice_date) : '',
    });
  }
  return latest;
}

/**
 * The key a name is matched on.
 *
 * @param {string} name
 * @returns {string}
 */
export function stockKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s*\(\s*a\s*\)\s*$/, '')
    .trim();
}

/**
 * The vendors and what they supply.
 *
 * @param {object} supabase
 * @returns {Promise<{vendors: Array<object>, items: Array<object>}>}
 */
export async function readVendorMap(supabase) {
  const { data: vendors, error: vendorError } = await supabase
    .from('vendors')
    .select('id, name, phone, email, contact_person, gst_number, kind, lead_time_days, pack_size, pack_unit, order_cycle_days, petpooja_vendor_id');
  if (vendorError) throw new Error(vendorError.message);

  const { data: items, error: itemError } = await supabase
    .from('vendor_items')
    .select('vendor_id, item_name');
  if (itemError) throw new Error(itemError.message);

  return { vendors: vendors || [], items: items || [] };
}

/**
 * The orders that are open, and the lines of each of them.
 *
 * **These are read once and used for two things.** The page shows the open
 * orders — the draft a person is about to approve, the one already pushed —
 * and the same rows tell the suggestion what is **already on its way**. A
 * draft that has been approved is an order: it has left the app and it has
 * not arrived, so the stock must not be asked for again.
 *
 * @param {object} supabase
 * @returns {Promise<{drafts: Array<object>, lines: Array<object>}>}
 */
export async function readDrafts(supabase) {
  const { data: drafts, error } = await supabase
    .from('reorder_drafts')
    .select(
      'id, vendor_id, status, notes, created_at, approved_at, approved_by_name, petpooja_po_number, petpooja_po_id',
    )
    .in('status', ['draft', 'approved', 'pushed'])
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);

  const ids = (drafts || []).map((d) => d.id);
  let lines = [];
  if (ids.length) {
    const { data: lineRows, error: lineError } = await supabase
      .from('reorder_draft_lines')
      .select('draft_id, item_name, unit, suggested_qty, line_total')
      .in('draft_id', ids);
    if (lineError) throw new Error(lineError.message);
    lines = lineRows || [];
  }

  return { drafts: drafts || [], lines };
}

/**
 * What is already on its way.
 *
 * **Only an order that has left counts.** A draft sitting in the app has not
 * gone anywhere, so it is not stock we have and it must not be subtracted
 * from what we need to order.
 *
 * @param {{drafts: Array<object>, lines: Array<object>}} bundle
 * @returns {Map<string, number>} item name → quantity on its way
 */
export function onOrderMap(bundle) {
  const onOrder = new Map();
  const leaving = new Set(
    (bundle?.drafts || [])
      .filter((d) => d.status === 'approved' || d.status === 'pushed')
      .map((d) => Number(d.id)),
  );
  for (const line of bundle?.lines || []) {
    if (!leaving.has(Number(line.draft_id))) continue;
    onOrder.set(line.item_name, (onOrder.get(line.item_name) || 0) + Number(line.suggested_qty || 0));
  }
  return onOrder;
}

/**
 * The packs a person can assign to a vendor.
 *
 * **It is worked out from what has already been read.** The shortlist is the
 * things that actually move — a raw material used twice in seven months is
 * not a pack anybody re-orders, and a list of five hundred of them would be
 * a list nobody would work through. So the list is the things with a stock
 * figure and a history — the packs on the shelf — busiest first.
 *
 * **The use is read once.** This used to be a second read of the same
 * fifteen thousand rows the suggestion had already read, and that second
 * read was most of the time the page took to open. Now the shortlist is
 * worked out of the same figures the suggestion is.
 *
 * @param {Record<string, {unit: string, byDay: Record<string, number>}>} usage
 * @param {Map<string, {name: string, unit: string, stock: number, category: string}>} stock
 * @returns {Array<object>}
 */
export function buildPacks(usage, stock) {
  const packs = [];
  for (const [name, entry] of Object.entries(usage || {})) {
    const onHand = stock.get(stockKey(name));
    if (!onHand) continue;

    const days = Object.keys(entry.byDay || {});
    const total = days.reduce((sum, day) => sum + Number(entry.byDay[day] || 0), 0);

    packs.push({
      name,
      unit: entry.unit || onHand.unit || '',
      stock: onHand.stock,
      category: onHand.category,
      days: days.length,
      total: Math.round(total * 100) / 100,
      per_day: Math.round((total / Math.max(1, days.length)) * 100) / 100,
    });
  }
  packs.sort((a, b) => b.per_day - a.per_day);
  return packs.slice(0, 200);
}

/**
 * The suggested order.
 *
 * **Every line carries its working**, and the lines are grouped by the vendor
 * they are bought from — because a purchase order is one supplier's list.
 *
 * @param {object} supabase
 * @param {{date?: string, windowDays?: number, packs?: boolean}} [options]
 * @returns {Promise<object>}
 */
export async function buildSuggestion(supabase, { date, windowDays: days = DEFAULT_WINDOW_DAYS, packs: wantPacks = false } = {}) {
  const toDay = date || isoDay(new Date());
  const fromDay = isoDay(new Date(new Date(`${toDay}T00:00:00Z`).getTime() - (days - 1) * 86400000));
  const calendar = windowDays(toDay, days);

  const [usage, stock, vendorMap, draftBundle] = await Promise.all([
    readUsage(supabase, fromDay, toDay),
    readStock(supabase),
    readVendorMap(supabase),
    readDrafts(supabase),
  ]);

  const onOrder = onOrderMap(draftBundle);

  const stockByKey = new Map([...stock.entries()].map(([key, value]) => [key, value]));
  const shape = calendarShape(calendar);

  const lines = [];
  for (const link of vendorMap.items) {
    const material = usage[link.item_name];
    const vendor = vendorMap.vendors.find((v) => Number(v.id) === Number(link.vendor_id));
    if (!vendor) continue;

    const onHand = stockByKey.get(stockKey(link.item_name))?.stock ?? 0;
    const unit = stockByKey.get(stockKey(link.item_name))?.unit || material?.unit || '';

    // The daily series, with the days nothing was used filled in as zeros.
    const valueOf = (day) => Number(material?.byDay?.[day] || 0);
    const dailyValues = calendar.map(valueOf);

    // The month and the weekday, each over the whole window and with the
    // quiet days counted as zeros.
    const byMonth = {};
    for (const [month, days] of Object.entries(shape.byMonth)) {
      byMonth[month] = days.map(valueOf);
    }
    const byWeekday = {};
    for (const [weekday, days] of Object.entries(shape.byWeekday)) {
      byWeekday[weekday] = days.map(valueOf);
    }

    const weekday = String(isoWeekday(toDay));

    const line = reorderLine({
      itemName: link.item_name,
      dailyValues,
      weekdayValues: byWeekday[weekday] || [],
      byMonth,
      onHand,
      onOrder: onOrder.get(link.item_name) || 0,
      leadTimeDays: Number(vendor.lead_time_days || 0),
      orderCycleDays: Number(vendor.order_cycle_days || 2),
      packSize: vendor.pack_size ? Number(vendor.pack_size) : null,
      unitCost: unitCostOf(material, link.item_name),
      unit,
      targetWeekday: isoWeekday(toDay),
      targetMonth: toDay.slice(0, 7),
    });

    lines.push({ ...line, vendor_id: Number(link.vendor_id), vendor_name: vendor.name });
  }

  // The busiest first: the vendor who is owed the most is the one to call.
  lines.sort((a, b) => (b.line_total || 0) - (a.line_total || 0));

  const groups = groupByVendor(lines, vendorMap.vendors);

  return {
    date: toDay,
    from: fromDay,
    to: toDay,
    window_days: days,
    lines,
    groups,
    total: round2(groups.reduce((sum, g) => sum + (g.total || 0), 0)),
    material_count: lines.length,
    // **The packs, when they are asked for.** They come out of the same read
    // the suggestion was built from, so asking for them costs no extra trip.
    packs: wantPacks ? buildPacks(usage, stock) : undefined,
    // **The open orders come with it**, because they come from the same read:
    // the page shows them, and the same rows say what is already on its way.
    drafts: draftBundle.drafts,
    draft_lines: draftBundle.lines,
  };
}

/**
 * What a unit of the thing costs.
 *
 * **The cost is the one Petpooja worked out** — the average purchase price of
 * the raw material on the day it was used — and not a price we made up.
 *
 * @param {object} material
 * @param {string} itemName
 * @returns {number|null}
 */
function unitCostOf(material, itemName) {
  if (!material) return null;
  const costs = [];
  for (const [day, qty] of Object.entries(material.byDay || {})) {
    if (!qty) continue;
    const amount = material.byAmount?.[day];
    if (amount) costs.push(Number(amount) / Number(qty));
  }
  if (!costs.length) return null;
  return costs.reduce((sum, c) => sum + c, 0) / costs.length;
}
