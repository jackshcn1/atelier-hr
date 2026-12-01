// scripts/remove-duplicate-bills.mjs — take the second copy of a bill out of the books.
//
// A bill is **who it was paid to, its invoice number and its day**. When two
// rows carry the same three things, they are the same bill written down twice,
// and the money is counted twice.
//
// This happened on 24 November 2026: the nightly pull wrote a second copy of
// every bill it had already found, because the supplier's name was cleaned on
// one side of the comparison and not the other. The bug was fixed that day;
// the copies it had written were not cleaned out.
//
//   node scripts/remove-duplicate-bills.mjs            # dry run — prints the plan
//   node scripts/remove-duplicate-bills.mjs --apply    # do it
//
// **What is kept:** the copy from Petpooja. Petpooja is the record of its own
// bills, and the pull writes to that row from then on, so the books carry one
// row per bill and it stays up to date.
//
// Take a backup first (node scripts/backup-db.mjs).

import fs from 'node:fs';
import path from 'node:path';
import { vendorNameKey } from '../lib/vendorName.js';

function readEnv(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .filter((l) => l.trim() && !l.trim().startsWith('#'))
      .map((l) => {
        const i = l.indexOf('=');
        return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
      })
  );
}

const env = { ...readEnv('.env.local'), ...readEnv('env.local') };
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
  process.exit(2);
}

const { createClient } = await import('@supabase/supabase-js');
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const apply = process.argv.includes('--apply');

async function readAllRows() {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('expenses')
      .select('id, vendor_name, invoice_number, invoice_date, amount, debit_note, payment_status, source, description')
      .order('id')
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

/** The bill's own identity: who it was paid to, its number and its day. */
function billKey(row) {
  return [
    vendorNameKey(row.vendor_name || ''),
    String(row.invoice_number || '').trim().toLowerCase(),
    String(row.invoice_date || '').trim(),
  ].join('|');
}

/** The copy that stays: Petpooja's, and the older one if both are the same. */
function keeperOf(rows) {
  return [...rows].sort((a, b) => {
    const petpooja = (r) => (r.source === 'petpooja' ? 0 : 1);
    if (petpooja(a) !== petpooja(b)) return petpooja(a) - petpooja(b);
    return String(a.created_at || a.id).localeCompare(String(b.created_at || b.id));
  })[0];
}

const rows = await readAllRows();

// Only bills. A credit note is money coming back and is never a second copy
// of a bill, so it is left alone.
const bills = rows.filter((row) => Number(row.debit_note || 0) <= 0);

const groups = new Map();
for (const row of bills) {
  // A bill with no invoice number cannot be told apart from another, so it is
  // never called a duplicate.
  if (!String(row.invoice_number || '').trim()) continue;
  const key = billKey(row);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(row);
}

const duplicates = [...groups.entries()].filter(([, group]) => group.length > 1);

console.log(apply ? 'APPLYING' : 'DRY RUN — nothing has been changed');
console.log('');

let removedAmount = 0;
let removedUnpaid = 0;
const toDelete = [];

for (const [key, group] of duplicates) {
  const keeper = keeperOf(group);
  const others = group.filter((row) => row.id !== keeper.id);
  const amount = Number(keeper.amount || 0);

  console.log(
    `  ${JSON.stringify(keeper.vendor_name)} / ${JSON.stringify(keeper.invoice_number)} / ${keeper.invoice_date}` +
      `  — ₹${amount.toLocaleString('en-IN')}  (${group.length} copies)`
  );
  for (const row of others) {
    console.log(`      remove  ${row.id}  (source: ${row.source})`);
    toDelete.push({ id: row.id, keep: keeper.id, vendor: keeper.vendor_name, invoice_number: keeper.invoice_number, invoice_date: keeper.invoice_date, amount });
    removedAmount += Number(row.amount || 0);
    if (String(row.payment_status || '').toLowerCase() !== 'paid') removedUnpaid += Number(row.amount || 0);
  }
}

console.log('');
console.log(`  ${duplicates.length} bill(s) were written down twice`);
console.log(`  ${toDelete.length} row(s) would be taken out`);
console.log(`  ₹${removedAmount.toLocaleString('en-IN')} of bills in total`);
console.log(`  ₹${removedUnpaid.toLocaleString('en-IN')} of that was being counted as still owed`);

if (!apply) {
  console.log('\nNothing changed. Run with --apply to take the second copies out.');
  process.exit(0);
}

for (const row of toDelete) {
  const { error } = await db.from('expenses').delete().eq('id', row.id);
  if (error) {
    console.error(`  FAILED to remove ${row.id}:`, error.message);
    process.exit(1);
  }
}
console.log(`\n  ${toDelete.length} row(s) taken out.`);

// A record of what was done, beside the backups.
const stamp = new Date().toISOString().slice(0, 10);
const file = path.join('.backups', `duplicate-bills-${stamp}.json`);
fs.writeFileSync(
  file,
  JSON.stringify({ removed: toDelete, at: new Date().toISOString() }, null, 2)
);
console.log(`  record written: ${file}`);

const { count } = await db.from('expenses').select('id', { count: 'exact', head: true });
console.log(`  bills on record now: ${count}`);
