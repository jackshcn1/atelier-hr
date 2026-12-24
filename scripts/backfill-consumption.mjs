#!/usr/bin/env node
/**
 * scripts/backfill-consumption.mjs — pull Petpooja's Orderwise Consumption
 * report, month by month, and write the daily facts into the books.
 *
 * ## What it reads
 *
 * Petpooja's *Orderwise Consumption Report*: for every order of a window, the
 * item that was sold and the raw materials it consumed. It is the recipe, and
 * it is the demand, already written down.
 *
 * The report is asked for through its own endpoint — the browser is only here
 * for the session. One request per month.
 *
 * ## What it writes
 *
 *   petpooja_item_sales      the item sold, the number, the money
 *   petpooja_material_use    the raw material, the quantity, what it cost
 *
 * Both are daily roll-ups. The report carries no date on its cards — each card
 * says which order it is — so the day comes from our own ledger, joined on the
 * order number.
 *
 * ## Running it
 *
 *   node scripts/backfill-consumption.mjs                 # April → today
 *   node scripts/backfill-consumption.mjs --from=2026-07 # one month on
 *   node scripts/backfill-consumption.mjs --dry-run       # read only
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { openPetpoojaSession } from '../lib/petpoojaBrowser.js';
import { loadPetpoojaSession } from '../lib/petpoojaSession.js';
import {
  PETPOOJA_CONSUMPTION_URL,
  consumptionForm,
  parseConsumptionHtml,
  dailyMaterialConsumption,
  dailyItemSales,
} from '../lib/petpoojaConsumption.js';

// The folder this script sits in. **The path is read with `fileURLToPath` and
// not `pathname`**, because a folder with a space in its name comes out of a
// URL percent-encoded — and the file is then not there.
const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const env = Object.fromEntries(
  fs.readFileSync(`${ROOT}/.env.local`, 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
    .map((l) => {
      const at = l.indexOf('=');
      return [l.slice(0, at).trim(), l.slice(at + 1).trim()];
    }),
);
for (const [k, v] of Object.entries(env)) if (process.env[k] === undefined) process.env[k] = v;

const cfg = JSON.parse(fs.readFileSync(`${ROOT}/scripts/petpooja-config.json`, 'utf8'));
process.env.PETPOOJA_EMAIL = cfg.PETPOOJA_EMAIL || process.env.PETPOOJA_EMAIL;
process.env.PETPOOJA_PASSWORD = cfg.PETPOOJA_PASSWORD || process.env.PETPOOJA_PASSWORD;
process.env.PETPOOJA_HEADLESS = process.env.PETPOOJA_HEADLESS || 'false';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v = 'true'] = a.replace(/^--/, '').split('=');
    return [k, v];
  }),
);
const dryRun = args['dry-run'] === 'true';

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** The months to pull. */
function monthsToPull() {
  const today = new Date();
  const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const start = args.from
    ? new Date(`${args.from}-01T00:00:00Z`)
    : new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 9, 1));
  const out = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    out.push(new Date(cursor));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return out;
}

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

/**
 * The days of every order we hold — the join the report's cards are read with.
 *
 * **The ledger is read a page at a time.** The client answers with at most a
 * thousand rows whatever is asked for, and the ledger holds near thirty
 * thousand orders — so one request would have brought back the first thousand
 * and left every other order without a day, and the join would have thrown
 * the whole report away.
 */
async function loadOrderDays() {
  const map = {};
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await sb
      .from('customer_orders')
      .select('order_no, order_date')
      .not('order_date', 'is', null)
      .range(from, from + page - 1);
    if (error) throw new Error(error.message);
    for (const row of data || []) map[String(row.order_no)] = row.order_date;
    if (!data || data.length < page) break;
  }
  return map;
}

/**
 * Write the rows, a batch at a time.
 *
 * **The conflict target is the table's own key**, so a month that is pulled
 * twice writes the same day twice and says so — the row is replaced, not
 * duplicated.
 */
async function upsert(table, rows, onConflict) {
  if (!rows.length) return 0;
  const chunk = 500;
  for (let i = 0; i < rows.length; i += chunk) {
    const batch = rows.slice(i, i + chunk);
    const { error } = await sb.from(table).upsert(batch, { onConflict });
    if (error) throw new Error(`${table}: ${error.message}`);
  }
  return rows.length;
}

const saved = await loadPetpoojaSession(sb, { log: () => {} });
const session = await openPetpoojaSession({
  log: (line) => console.log('  [pp]', line),
  headless: false,
  sessionCookies: saved,
});

const orderDays = await loadOrderDays();
console.log(`📅 Orders on the books: ${Object.keys(orderDays).length}`);

let totalItems = 0;
let totalMaterials = 0;

try {
  // The inventory module has to be alive before the endpoint answers.
  await session.page.goto('https://inventory.petpooja.com/inventory_reports/consumption_report/', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  await session.page.waitForTimeout(4000);

  for (const month of monthsToPull()) {
    const year = month.getUTCFullYear();
    const m = month.getUTCMonth();
    const lastDay = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    const from = new Date(Date.UTC(year, m, 1));
    const to = new Date(Date.UTC(year, m, lastDay));

    console.log(`\n📥 ${year}-${pad(m + 1)} …`);
    const started = Date.now();
    const res = await session.context.request.post(PETPOOJA_CONSUMPTION_URL, {
      form: consumptionForm({ from, to }),
      timeout: 300000,
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (!res.ok()) {
      console.log(`  ⚠️ HTTP ${res.status()} — skipping the month.`);
      continue;
    }
    const html = await res.text();
    const parsed = parseConsumptionHtml(html);
    const unmatched = parsed.orders.filter((o) => !orderDays[o.order_no]).length;
    console.log(
      `  📊 ${(html.length / 1048576).toFixed(1)} MB → ${parsed.orders.length} orders, ` +
      `${parsed.items.length} item rows, ${parsed.materials.length} material rows` +
      ` (${unmatched} order(s) with no date on our books)`,
    );

    const itemRows = dailyItemSales(parsed.items, orderDays).map((r) => ({
      day: r.day,
      item_name: r.item_name,
      item_qty: r.item_qty,
      item_value: r.item_value,
      orders: r.orders,
    }));
    const materialRows = dailyMaterialConsumption(parsed.materials, orderDays).map((r) => ({
      day: r.day,
      raw_material: r.raw_material,
      rm_unit: r.rm_unit,
      rm_qty: r.rm_qty,
      rm_amount: r.rm_amount,
      orders: r.orders,
    }));

    if (dryRun) {
      console.log(`  (dry run) would write ${itemRows.length} item rows and ${materialRows.length} material rows`);
    } else {
      const a = await upsert('petpooja_item_sales', itemRows, 'day,item_name');
      const b = await upsert('petpooja_material_use', materialRows, 'day,raw_material,rm_unit');
      console.log(`  ✅ wrote ${a} item rows and ${b} material rows (${((Date.now() - started) / 1000).toFixed(0)}s)`);
    }
    totalItems += itemRows.length;
    totalMaterials += materialRows.length;
  }
} finally {
  await session.close();
}

console.log(`\n🎉 Done. ${totalItems} item rows and ${totalMaterials} material rows.`);
