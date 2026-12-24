#!/usr/bin/env node
/**
 * scripts/backfill-purchase-items.mjs — read what each bill actually held.
 *
 * ## Why
 *
 * Petpooja's purchase list is a list of bills. It does not say what was in
 * them. The bill's own **batch details** sheet does — and that sheet is where
 * the lines of a bill live.
 *
 * So this pulls the list, then each bill's sheet, and writes the goods down.
 *
 * ## What comes of it
 *
 *   - **which vendor brings which pack**, written down from the bills rather
 *     than typed in — which is what the re-ordering needs to group a
 *     purchase order
 *   - **the purchase history**: what we buy, how much of it, and what it
 *     costs — the cross-check on what we use
 *
 * ## Running it
 *
 *   node scripts/backfill-purchase-items.mjs                  # the last 90 days
 *   node scripts/backfill-purchase-items.mjs --days=30        # shorter
 *   node scripts/backfill-purchase-items.mjs --assign         # also set the
 *                                                           # vendor of each pack
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

import { openPetpoojaSession } from '../lib/petpoojaBrowser.js';
import { loadPetpoojaSession } from '../lib/petpoojaSession.js';
import {
  parseBatchDetails,
  purchaseListAll,
} from '../lib/petpoojaPurchase.js';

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
const days = Number(args.days || 90);
const assign = args.assign === 'true';
// **The mapping can be worked out from the bills already read**, without going
// back to Petpooja for them. That is what `--assign-only` is for: the bills
// are the record, and re-reading sixteen hundred of them is an hour's work
// when the answer is already in the books.
const assignOnly = args['assign-only'] === 'true';

/** How many rows are written at a time. */
const chunk = 400;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = (d) => `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const iso = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const saved = await loadPetpoojaSession(sb, { log: () => {} });
// **The browser is only opened when there is something to fetch.** The mapping
// can be worked out from the bills already in the books, and a run that needs
// no browser does not open one.
const session = assignOnly
  ? null
  : await openPetpoojaSession({
      log: (line) => console.log('  [pp]', line),
      headless: false,
      sessionCookies: saved,
    });

try {
  const today = new Date();
  const from = new Date(today.getTime() - (days - 1) * 86400000);

  if (!assignOnly) {
    await session.page.goto('https://inventory.petpooja.com/inventories/purchase_list/', {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });
    await session.page.waitForTimeout(4000);

  // The list, **a whole month at a time** — the page answers for a window, and
  // every page of that window is walked, so no bill is left unread.
  //
  // **The window is the whole month.** The first window opens on the first of
  // the month the run starts in — not on the day the run started, which would
  // leave the days before it unread — and each window closes on the last of
  // its month.
  const bills = [];
  for (
    let cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
    cursor <= today;
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))
  ) {
    const last = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0));
    const to = last > today ? today : last;
    const found = await purchaseListAll(async (url, form) => {
      const res = await session.context.request.post(url, {
        form,
        timeout: 180000,
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      return res.text();
    }, { from: label(cursor), to: label(to) });
    bills.push(...found);
    console.log(`📋 ${label(cursor)} → ${label(to)}: ${found.length} bill(s)`);
  }

  // The same bill can appear in two windows; one of each is enough.
  const seen = new Set();
  const unique = bills.filter((bill) => {
    const key = `${bill.vendor}|${bill.invoice_number}|${bill.invoice_date}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  console.log(`\n🧾 ${unique.length} bill(s) to read.`);

  const rows = [];
  let failed = 0;
  let done = 0;

  /**
   * One bill's sheet, read.
   *
   * @param {object} bill
   * @returns {Promise<{rows: Array<object>, failed: number}>}
   */
  const readBill = async (bill) => {
    try {
      const res = await session.context.request.get(
        `https://inventory.petpooja.com/inventory_export/generate_consumption_batch_expiry/${bill.batch_details}`,
        { timeout: 120000 },
      );
      if (!res.ok()) return { rows: [], failed: 1 };
      const buffer = await res.body();
      const sheet = parseBatchDetails(buffer);
      if (!sheet.items.length) return { rows: [], failed: 1 };
      return {
        rows: sheet.items.map((item) => ({
          vendor_name: bill.vendor,
          invoice_number: bill.invoice_number,
          invoice_date: bill.invoice_date || sheet.invoice_date || null,
          item_name: item.item_name,
          unit: item.unit || null,
          qty: item.qty,
          rate: item.rate,
          amount: item.amount,
        })),
        failed: 0,
      };
    } catch {
      return { rows: [], failed: 1 };
    }
  };

  // **The bills are read a few at a time.** One at a time is four seconds a
  // bill, and there are more than a thousand bills to read — so the read is
  // spread over a few lanes, and the wait is a quarter of what it was.
  const withSheet = unique.filter((bill) => bill.batch_details);
  let lane = 0;
  const workers = Array.from({ length: 5 }, async () => {
    while (lane < withSheet.length) {
      const bill = withSheet[lane];
      lane += 1;
      const result = await readBill(bill);
      rows.push(...result.rows);
      failed += result.failed;
      done += 1;
      if (done % 25 === 0 || done === withSheet.length) {
        console.log(`   ${done}/${withSheet.length} bills read — ${rows.length} line(s) so far`);
      }
    }
  });
  await Promise.all(workers);

  console.log(`\n📦 ${rows.length} line(s) read from ${unique.length - failed} bill(s).`);

  // **The same line can come twice** — a bill that carries the same thing
  // twice, or two bills sharing an invoice number — and a write that carries
  // the same key twice in one batch is refused. So the keys are settled here.
  const written = new Map();
  for (const row of rows) {
    const key = `${row.vendor_name}|${row.invoice_number}|${row.item_name}`;
    written.set(key, row);
  }
  const uniqueRows = [...written.values()];
  console.log(`   ${uniqueRows.length} line(s) after settling the duplicates.`);

  // Written in batches, on the bill's own identity.
  for (let i = 0; i < uniqueRows.length; i += chunk) {
    const batch = uniqueRows.slice(i, i + chunk);
    const { error } = await sb
      .from('petpooja_purchase_items')
      .upsert(batch, { onConflict: 'vendor_name,invoice_number,item_name' });
    if (error) throw new Error(error.message);
  }
  console.log(`✅ ${uniqueRows.length} line(s) written.`);
  } // end of the "not assign-only" run: the bills were read and written.

  if (assign) {
    // **Which vendor brings which pack**, from the bills themselves.
    const { data: seen2, error: seenError } = await sb
      .from('petpooja_purchase_items')
      .select('vendor_name, item_name, invoice_date')
      .order('invoice_date', { ascending: false });
    if (seenError) throw new Error(seenError.message);

    const { data: vendors, error: vendorError } = await sb.from('vendors').select('id, name');
    if (vendorError) throw new Error(vendorError.message);
    const byName = new Map(vendors.map((v) => [String(v.name).trim().toLowerCase(), v.id]));

    const latest = new Map();
    for (const row of seen2 || []) {
      const vendorId = byName.get(String(row.vendor_name).trim().toLowerCase());
      if (!vendorId) continue;
      const found = latest.get(row.item_name);
      if (!found || String(row.invoice_date || '') > String(found.invoice_date || '')) {
        latest.set(row.item_name, { vendor_id: vendorId, invoice_date: row.invoice_date });
      }
    }

    const links = [...latest.entries()].map(([item_name, row]) => ({
      vendor_id: row.vendor_id,
      item_name,
    }));

    // **A pack belongs to one vendor, and only one.**
    //
    // The bills say who brought a pack last, and that is the truth. But a pack
    // that used to come from one vendor and now comes from another keeps its
    // old claim unless it is taken away — and a pack that is claimed twice is
    // a pack the suggestion will order from two vendors.
    //
    // So the claims that the bills have settled are taken away first, and only
    // for the packs the bills speak about. A pack a person assigned by hand,
    // which no bill mentions, is left alone.
    const { data: existing, error: existingError } = await sb
      .from('vendor_items')
      .select('id, vendor_id, item_name');
    if (existingError) throw new Error(existingError.message);

    const derived = new Set(links.map((l) => l.item_name));
    const kept = new Set(links.map((l) => `${l.vendor_id}|${l.item_name}`));
    const stale = (existing || []).filter(
      (row) => derived.has(row.item_name) && !kept.has(`${row.vendor_id}|${row.item_name}`),
    );

    if (stale.length) {
      for (let i = 0; i < stale.length; i += chunk) {
        const { error } = await sb
          .from('vendor_items')
          .delete()
          .in('id', stale.slice(i, i + chunk).map((row) => row.id));
        if (error) throw new Error(error.message);
      }
      console.log(`🧹 ${stale.length} stale claim(s) taken away.`);
    }

    for (let i = 0; i < links.length; i += chunk) {
      const { error } = await sb
        .from('vendor_items')
        .upsert(links.slice(i, i + chunk), { onConflict: 'vendor_id,item_name' });
      if (error) throw new Error(error.message);
    }
    console.log(`🔗 ${links.length} pack(s) assigned to the vendor that brings them.`);
  }
} finally {
  if (session) await session.close();
}
