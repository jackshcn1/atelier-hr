#!/usr/bin/env node
/**
 * scripts/set-vendor-rhythm.mjs — work out how often each vendor comes.
 *
 * ## Why
 *
 * The cover a suggestion holds is built from **how often the vendor comes**,
 * and that is a fact about the vendor which the bills already say: a vendor
 * that sends a bill every day comes every day, and one that sends a bill
 * every four days comes every four days.
 *
 * ## The two facts, kept apart
 *
 * **How often they come is not how long they take.**
 *
 * The gap between one bill and the next says how often the vendor comes —
 * that is the **order cycle**: how long a delivery has to cover, because that
 * is how long we are without the next one. It says nothing about how many days
 * pass between our order and their delivery: the bills are dated when the
 * goods arrive, not when they were ordered.
 *
 * So the cycle is taken from the bills, and the **lead time is left at one
 * day** — the smallest a lead time can be — because only a person who knows
 * the vendor can say how long it takes them to answer. The page shows it and
 * the person who knows the vendor can change it.
 *
 * Run: node scripts/set-vendor-rhythm.mjs
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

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

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

/** The middle of a set of numbers. */
function median(values) {
  const numbers = [...values].sort((a, b) => a - b);
  if (!numbers.length) return null;
  const middle = Math.floor(numbers.length / 2);
  if (numbers.length % 2) return numbers[middle];
  return (numbers[middle - 1] + numbers[middle]) / 2;
}

/**
 * Every bill, a page at a time.
 *
 * **The client reads a thousand rows at a time**, and there are nearly three
 * thousand bills — so a single request would answer with the first thousand
 * of them, which are the oldest, and a vendor whose bills were all read would
 * be given a rhythm of months.
 *
 * @param {object} sb a service-role client
 * @returns {Promise<Array<object>>}
 */
async function readAllBills(sb) {
  const rows = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await sb
      .from('expenses')
      .select('vendor_name, invoice_date')
      .not('invoice_date', 'is', null)
      .order('invoice_date', { ascending: true })
      .range(from, from + page - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if (!data || data.length < page) break;
  }
  return rows;
}

const bills = await readAllBills(sb);

const byVendor = new Map();
for (const bill of bills || []) {  const name = String(bill.vendor_name || '').trim();
  if (!name) continue;
  if (!byVendor.has(name)) byVendor.set(name, new Set());
  byVendor.get(name).add(bill.invoice_date);
}

const { data: vendors, error: vendorError } = await sb.from('vendors').select('id, name');
if (vendorError) throw new Error(vendorError.name);

const byId = new Map(vendors.map((v) => [String(v.name).trim().toLowerCase(), v.id]));

let changed = 0;
for (const [name, days] of byVendor) {
  const vendorId = byId.get(name.trim().toLowerCase());
  if (!vendorId) continue;

  const sorted = [...days].sort();
  const gaps = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const gap = (new Date(sorted[i]) - new Date(sorted[i - 1])) / 86400000;
    if (gap > 0) gaps.push(gap);
  }

  // **A vendor who bills every day comes every day**, so the smallest the
  // rhythm can be is one day.
  const rhythm = Math.max(1, Math.round(median(gaps) || 1));

  const { data: current } = await sb
    .from('vendors')
    .select('lead_time_days, order_cycle_days')
    .eq('id', vendorId)
    .maybeSingle();
  if (!current) continue;

  const patch = {};
  // **The cycle is the bills' truth, so it is written every time.** The lead
  // time is a person's fact and is only filled in when it is missing.
  if (Number(current.order_cycle_days) !== rhythm) patch.order_cycle_days = rhythm;
  if (!current.lead_time_days) patch.lead_time_days = 1;
  if (!Object.keys(patch).length) continue;

  const { error: updateError } = await supabaseUpdate(sb, vendorId, patch);
  if (updateError) throw new Error(updateError.message);
  changed += 1;
  console.log(`📦 ${name}: comes every ${rhythm} day(s)`);
}

console.log(`\n✅ ${changed} vendor(s) given their rhythm.`);

async function supabaseUpdate(client, id, patch) {
  return client.from('vendors').update(patch).eq('id', id).select();
}
