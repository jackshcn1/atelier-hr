/*
 * tests/quotes-verify.mjs
 *
 * The proforma quote: the number, the arithmetic, the discount column, and the
 * company that is suggested from the ones we have quoted before.
 *
 * There are two things to check:
 *
 *   1. **The rules.** The number format, the tax split, and the totals — pure,
 *      so they can be checked without a database. The arithmetic is checked
 *      against the owner's own sheet: PI/ATL-052/Dec26, four items at 100 NOS,
 *      5% GST, which comes to exactly 10,000.
 *   2. **The real books.** A quote raised through the real route really does
 *      come to the right number, two people saving at the same moment really
 *      do get two numbers, and the company really is offered again next time.
 *
 * It runs against the real books through the real routes, with a real
 * signed-in session, and it cleans up after itself — including anything a
 * previous run left behind, and the serial counter it moved.
 *
 * Run: npm run test:quotes
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

import {
  BANK,
  DEFAULT_TERMS,
  SELLER,
  cleanLines,
  companyKey,
  dateInPeriod,
  groupVersions,
  hasDiscount,
  lineAmounts,
  lineDiscountedPrice,
  money,
  monthTag,
  periodBounds,
  quoteFigures,
  quoteNumber,
  quoteRows,
  quoteScopeKey,
  quoteTotals,
  revisionNumber,
  splitTax,
} from '../lib/quotes.js';
import { todayInIST } from '../lib/financePeriod.js';
import { watchForStaleScripts } from './browser-helpers.mjs';

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter(l => l.trim() && !l.trim().startsWith('#'))
    .map(l => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
    })
);
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const APP = process.env.VERIFY_APP_URL || 'http://localhost:3000';

Object.assign(process.env, env);

const { createClient } = await import('@supabase/supabase-js');

// **The service client, for the books.** Signing in leaves a client carrying
// the *user's* token, so a client that has signed in can no longer write what
// only the service key may write — the serial counter, for one. The repairs
// this run makes are made with a client that never signs in.
const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// A second client, used only to mint the session.
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// The marker on everything this run leaves behind. It is in the company's
// name, so the next run can find it without remembering an id.
const MARKER = 'ZZ Quote test rig';

let passed = 0;
// Set when the browser is opened. Before that there is nothing to watch.
let staleScripts = () => '';
async function check(name, fn) {
  try {
    const ok = await fn();
    if (ok === false) throw new Error('the check did not hold');
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${error.message}`);
    // **A page that never woke up is the server's fault, not the page's.**
    const note = staleScripts();
    if (note) console.error(`    (${note})`);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

console.log('the quote’s rules');

// The owner's own sheet: PI/ATL-052/Dec26, four items at 100 NOS each.
const REFERENCE = [
  { description: 'PLAIN MUFFINS', quantity: 100, unit: 'NOS', mrp: 25, discounted: null },
  { description: 'MASALA COOKIES', quantity: 100, unit: 'NOS', mrp: 15, discounted: null },
  { description: 'VEG SPRING ROLL', quantity: 100, unit: 'NOS', mrp: 40, discounted: null },
  { description: 'TROPICANA', quantity: 100, unit: 'NOS', mrp: 20, discounted: null },
];

await check('the number is the prefix, the serial and the month it was raised', () => {
  assert.equal(quoteNumber(53, '2026-12-07'), 'PI/ATL-053/Dec26');
  assert.equal(quoteNumber(52, '2026-12-07'), 'PI/ATL-052/Dec26');
  assert.equal(quoteNumber(51, '2026-11-03'), 'PI/ATL-051/Nov26');
  assert.equal(quoteNumber(9, '2026-01-15'), 'PI/ATL-009/Jan26');
});

await check('the serial does not restart with the month', () => {
  assert.equal(quoteScopeKey('2026-12-07', 'all'), 'all');
  assert.equal(quoteScopeKey('2026-11-03', 'all'), 'all');
});

await check('the month in the number is the month the quote was raised in', () => {
  assert.equal(monthTag('2026-12-07'), 'Dec26');
  assert.equal(monthTag('2027-01-05'), 'Jan27');
});

await check('a revision takes the number after the serial, and keeps the month', () => {
  assert.equal(revisionNumber(54, 1, 'Dec26'), 'PI/ATL-054-1/Dec26');
  assert.equal(revisionNumber(54, 3, 'Dec26'), 'PI/ATL-054-3/Dec26');
  // A quote raised in December and revised in January still reads Dec26.
  assert.equal(revisionNumber(54, 1, monthTag('2026-12-07')), 'PI/ATL-054-1/Dec26');
});

await check('the book shows the quotes, not the versions of them', () => {
  const grouped = groupVersions([
    { id: 'm', master_id: null, version: 0, total: 100, quote_date: '2026-12-07' },
    { id: 'v1', master_id: 'm', version: 1, total: 120, quote_date: '2026-12-08' },
    { id: 'v2', master_id: 'm', version: 2, total: 130, quote_date: '2026-12-09' },
    { id: 'other', master_id: null, version: 0, total: 50, quote_date: '2026-11-01' },
  ]);
  assert.equal(grouped.length, 2, 'the versions were counted as quotes of their own');
  const master = grouped.find(g => g.id === 'm');
  assert.equal(master.versions.length, 3);
  assert.equal(master.latest_version, 2);
  assert.equal(master.latest_total, 130, 'the latest version is not the one that counts');
});

await check('the figures are the latest version, and a cancelled quote is left out', () => {
  const grouped = groupVersions([
    { id: 'm', master_id: null, version: 0, total: 100, quote_date: '2026-12-07', company_name: 'One Ltd' },
    { id: 'v1', master_id: 'm', version: 1, total: 130, quote_date: '2026-12-08', company_name: 'One Ltd' },
    { id: 'other', master_id: null, version: 0, total: 50, quote_date: '2026-11-01', company_name: 'Two Ltd' },
  ]);
  const figures = quoteFigures(grouped);
  assert.equal(figures.count, 2);
  // 130 and 50 — not 100 + 130 + 50. The same money is not counted twice.
  assert.equal(figures.value, 180);
  assert.equal(figures.companies, 2);

  const cancelled = groupVersions([
    { id: 'c', master_id: null, version: 0, total: 999, status: 'cancelled', quote_date: '2026-12-07' },
  ]);
  assert.equal(quoteFigures(cancelled).count, 0, 'a cancelled quote was counted');
  assert.equal(quoteFigures(cancelled).value, 0);
});

await check('the period the book is looked at over', () => {
  const month = periodBounds('month', { month: '2026-12', today: '2026-12-07' });
  assert.equal(month.start, '2026-12-01');
  assert.equal(month.end, '2026-12-31');
  assert.ok(dateInPeriod('2026-12-07', month));
  assert.ok(!dateInPeriod('2026-11-30', month));

  const ninety = periodBounds('90', { today: '2026-12-07' });
  assert.equal(ninety.start, '2026-09-09');
  assert.equal(ninety.end, '2026-12-07');
  assert.ok(dateInPeriod('2026-09-09', ninety));
  assert.ok(!dateInPeriod('2026-09-08', ninety));

  const all = periodBounds('all', { today: '2026-12-07' });
  assert.equal(all.start, '');
  assert.ok(dateInPeriod('2019-01-01', all), 'the whole book does not include the whole book');

  const custom = periodBounds('custom', { from: '2026-11-01', to: '2026-11-30' });
  assert.equal(custom.start, '2026-11-01');
  assert.equal(custom.end, '2026-11-30');
  assert.ok(dateInPeriod('2026-11-15', custom));
  assert.ok(!dateInPeriod('2026-12-01', custom));
});

await check('the rate is the price before the tax, the way the sheet worked it', () => {
  // The sheet: H13 = J13/1.05
  const worked = lineAmounts({ quantity: 100, mrp: 25 }, 5);
  assert.equal(worked.rate.toFixed(8), (25 / 1.05).toFixed(8));
  assert.equal(worked.rateInclTax, 25);
});

await check('the tax is split in half, once as CGST and once as SGST', () => {
  assert.deepEqual(splitTax(5), { cgst: 2.5, sgst: 2.5 });
  assert.deepEqual(splitTax(12), { cgst: 6, sgst: 6 });
  assert.deepEqual(splitTax(18), { cgst: 9, sgst: 9 });
});

await check('the rate before the tax comes from the MRP and the line’s own rate', () => {
  // 25 at 5% is 23.81 before the tax; 120 at 12% is 107.14.
  assert.equal(lineAmounts({ quantity: 1, mrp: 25, tax_rate: 5 }, 5).rate.toFixed(2), '23.81');
  assert.equal(lineAmounts({ quantity: 1, mrp: 120, tax_rate: 12 }, 12).rate.toFixed(2), '107.14');
  assert.equal(lineAmounts({ quantity: 1, mrp: 180, tax_rate: 18 }, 18).rate.toFixed(2), '152.54');
});

await check('the rate belongs to the line, so a quote can carry two rates', () => {
  const mixed = [
    { description: 'PLAIN MUFFINS', quantity: 100, unit: 'NOS', mrp: 25, discounted: null, tax_rate: 5 },
    { description: 'CANNED JUICE', quantity: 100, unit: 'NOS', mrp: 120, discounted: null, tax_rate: 12 },
  ];
  const totals = quoteTotals(mixed);
  assert.equal(totals.taxRows.length, 2, 'the tax did not break out by rate');
  assert.deepEqual(totals.taxRows.map(r => r.rate), [5, 12]);

  // Each rate is charged on its own subtotal, in half each.
  const five = totals.taxRows[0];
  assert.equal(five.subtotal, 2380.95);
  assert.equal(five.cgst, 59.52);
  assert.equal(five.sgst, 59.52);
  const twelve = totals.taxRows[1];
  assert.equal(twelve.subtotal, 10714.29);
  assert.equal(twelve.cgst, 642.86);
  assert.equal(twelve.sgst, 642.86);

  // And the total is still exactly what the customer was quoted.
  assert.equal(totals.total, 14500);
  assert.equal(
    Math.round((totals.subtotal + totals.cgst + totals.sgst + totals.roundOff) * 100) / 100,
    totals.total,
    'the breakdown does not add up to the total',
  );
});

await check('a quote with one rate prints no GST column, and one with two does', () => {
  assert.equal(quoteRows(REFERENCE).showTaxColumn, false);
  const mixed = [
    { ...REFERENCE[0], tax_rate: 5 },
    { ...REFERENCE[1], tax_rate: 12 },
  ];
  const { rows, showTaxColumn } = quoteRows(mixed);
  assert.equal(showTaxColumn, true);
  assert.equal(rows[0].taxRate, 5);
  assert.equal(rows[1].taxRate, 12);
});

await check('the owner’s own quote comes to exactly 10,000', () => {
  const totals = quoteTotals(REFERENCE);
  assert.equal(totals.total, 10000);
  assert.equal(totals.subtotal, 9523.80);
  assert.equal(totals.cgst, 238.10);
  assert.equal(totals.sgst, 238.10);
  assert.equal(totals.roundOff, 0);
  assert.equal(totals.taxRows.length, 1, 'one rate should be one set of tax rows');
});

await check('the owner’s Guidehouse quote — 261 NOS each — comes to exactly 26,100', () => {
  // The sheet the owner sends: four items at 261 NOS, 5% GST, ₹26,100.00.
  const guidehouse = REFERENCE.map(line => ({ ...line, quantity: 261 }));
  const totals = quoteTotals(guidehouse);
  assert.equal(totals.subtotal, 24857.15);
  assert.equal(totals.cgst, 621.43);
  assert.equal(totals.sgst, 621.43);
  // The rows add up to a paisa more than the total, and the total is rounded
  // off to the rupee — the round-off row says what was taken off.
  assert.equal(totals.total, 26100);
  assert.equal(totals.roundOff, -0.01);
  return true;
});

await check('the printed rows add up to the total, to the paisa', () => {
  const totals = quoteTotals(REFERENCE);
  const { rows } = quoteRows(REFERENCE);
  const printed = rows.reduce((sum, row) => sum + row.amount, 0);
  assert.equal(printed, totals.subtotal, 'the lines do not add up to the subtotal');
  assert.equal(
    Math.round((totals.subtotal + totals.cgst + totals.sgst + totals.roundOff) * 100) / 100,
    totals.total,
    'the breakdown does not add up to the total',
  );
});

await check('the total is what the customer was quoted, tax included', () => {
  const totals = quoteTotals(REFERENCE);
  const quoted = REFERENCE.reduce((sum, line) => sum + line.mrp * line.quantity, 0);
  assert.equal(totals.total, quoted);
});

await check('a quote with no discount does not carry the Discounted Rate column', () => {
  assert.equal(hasDiscount(REFERENCE), false);
  const { showDiscountColumn, rows } = quoteRows(REFERENCE);
  assert.equal(showDiscountColumn, false);
  assert.equal(rows[0].discountedRate, null);
});

await check('one line with a discount is enough for the column to appear', () => {
  const withDiscount = REFERENCE.map((line, i) => (i === 0 ? { ...line, discounted: 22 } : line));
  assert.equal(hasDiscount(withDiscount), true);
  const { showDiscountColumn, rows } = quoteRows(withDiscount);
  assert.equal(showDiscountColumn, true);
  // The line with the discount shows it...
  assert.equal(rows[0].discountedRate, 20.95);
  // ...and the lines without one show their normal rate, exactly as the
  // owner's own sheet does.
  assert.equal(rows[1].discountedRate, 14.29);
  assert.equal(rows[3].discountedRate, 19.05);
});

await check('a discount changes the total, and the total is still what was quoted', () => {
  const withDiscount = REFERENCE.map((line, i) => (i === 0 ? { ...line, discounted: 22 } : line));
  const totals = quoteTotals(withDiscount);
  const quoted = withDiscount.reduce((sum, line) => sum + (line.discounted ?? line.mrp) * line.quantity, 0);
  assert.equal(totals.total, quoted);
  assert.equal(totals.total, 9700);
});

await check('a discounted price the same as the MRP is not a discount', () => {
  const same = REFERENCE.map(line => ({ ...line, discounted: line.mrp }));
  assert.equal(hasDiscount(same), false);
});

await check('a discount on each item is worked out from a percentage', () => {
  const tenOff = REFERENCE.map(line => ({ ...line, discount_type: 'percent', discount_value: 10 }));
  // 25 becomes 22.50, 15 becomes 13.50, and so on.
  assert.equal(lineDiscountedPrice(tenOff[0]), 22.5);
  assert.equal(lineDiscountedPrice(tenOff[1]), 13.5);
  const totals = quoteTotals(tenOff);
  // The tax is charged on what the item is sold at — so the tax falls too.
  assert.equal(totals.subtotal, 8571.43);
  assert.equal(totals.cgst + totals.sgst, 428.58);
  assert.equal(totals.total, 9000);
  return true;
});

await check('a discount on each item can be written as the price it is sold at', () => {
  const sold = REFERENCE.map(line => ({ ...line, discount_type: 'value', discount_value: line.mrp * 0.9 }));
  assert.equal(lineDiscountedPrice(sold[0]), 22.5);
  // The same money as the percentage above.
  assert.equal(quoteTotals(sold).total, 9000);
  return true;
});

await check('a discount that is cleared means no discount on that line', () => {
  const cleared = cleanLines(REFERENCE.map((line, i) => (
    i === 0 ? { ...line, discount_type: 'percent', discount_value: '' } : line
  )));
  // The field was typed and then emptied — that is not a mistake to report.
  assert.equal(cleared.errors.length, 0, 'a cleared field is not an error');
  assert.equal(cleared.lines[0].discount_type, null);
  assert.equal(cleared.lines[0].discount_value, null);
  assert.equal(cleared.lines[0].discounted, null);
  // So the line is sold at its own price, and the quote is unchanged.
  assert.equal(quoteTotals(cleared.lines).total, 10000);
  return true;
});

await check('a percentage on the bill comes off after the tax, and the total is rounded off', () => {
  const totals = quoteTotals(REFERENCE, 5, { type: 'percent', value: 10 });
  // 10% of the **before-tax** amount.
  assert.equal(totals.discount, 952.38);
  // The GST is charged on the full value — the discount is after the tax.
  assert.equal(totals.cgst, 238.10);
  assert.equal(totals.sgst, 238.10);
  // And the total is rounded off to the nearest rupee.
  assert.equal(totals.total, 9048);
  assert.equal(totals.roundOff, 0.38);
  // The rows still add up to the total.
  assert.equal(
    Math.round((totals.subtotal + totals.cgst + totals.sgst - totals.discount + totals.roundOff) * 100) / 100,
    totals.total,
    'the breakdown does not add up to the total',
  );
  return true;
});

await check('a value on the bill comes off after the tax', () => {
  const totals = quoteTotals(REFERENCE, 5, { type: 'value', value: 1000 });
  assert.equal(totals.discount, 1000);
  assert.equal(totals.cgst, 238.10);
  assert.equal(totals.sgst, 238.10);
  assert.equal(totals.total, 9000);
  assert.equal(totals.roundOff, 0);
  return true;
});

await check('a discount cannot be more than the bill it comes off', () => {
  const totals = quoteTotals(REFERENCE, 5, { type: 'value', value: 99999 });
  assert.ok(totals.discount <= totals.subtotal + totals.cgst + totals.sgst, 'the discount is more than the bill');
  assert.ok(totals.total >= 0, 'the total has gone negative');
  return true;
});

await check('a discount that is not a number is no discount', () => {
  assert.equal(quoteTotals(REFERENCE, 5, { type: 'percent', value: '' }).discount, 0);
  assert.equal(quoteTotals(REFERENCE, 5, { type: 'value', value: 0 }).discount, 0);
  assert.equal(quoteTotals(REFERENCE, 5, null).discount, 0);
  return true;
});

await check('the same company written two ways is one company', () => {
  assert.equal(companyKey('GUIDEHOUSE INDIA PVT LTD'), companyKey('Guidehouse India Pvt Ltd'));
  assert.equal(companyKey('  Atelier  Next Plate  '), 'atelier next plate');
});

await check('a line without a description is refused', () => {
  const { lines, errors } = cleanLines([{ description: '', quantity: 10, mrp: 5 }]);
  assert.equal(lines.length, 0);
  assert.match(errors[0], /no description/);
});

await check('a line without a quantity is refused', () => {
  const { errors } = cleanLines([{ description: 'CHAIR', quantity: 0, mrp: 500 }]);
  assert.match(errors[0], /quantity/);
});

await check('a line without a price is refused', () => {
  const { errors } = cleanLines([{ description: 'CHAIR', quantity: 2, mrp: '' }]);
  assert.match(errors[0], /price/);
});

await check('money is written the way it is written in India', () => {
  assert.equal(money(10000), '₹10,000.00');
  assert.equal(money(2380.952381), '₹2,380.95');
  assert.equal(money(100000), '₹1,00,000.00');
});

await check('the seller and the bank are the ones on the owner’s sheet', () => {
  assert.equal(SELLER.name, 'ATELIER NEXT PLATE INNOVATIONS LLP');
  assert.equal(SELLER.gstin, '32ACLFA9308E1ZL');
  assert.equal(BANK.name, 'INDUSIND BANK');
  assert.equal(BANK.account, '259961533339');
  assert.equal(BANK.ifsc, 'INDB0001941');
  assert.match(DEFAULT_TERMS, /30 days/);
});

// ---------------------------------------------------------------------------
// The real books
// ---------------------------------------------------------------------------

console.log('\nthe quote, against the real books');

// Sign in as the first super admin — no password, no email, and the session
// is revoked when the run ends.
const { data: profiles } = await service
  .from('profiles').select('id, is_super_admin, email, display_name').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email = (userPage?.users || []).find(u => u.id === profiles?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!email) { console.error('No account to sign in as.'); process.exit(2); }

const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
const host = new URL(APP).hostname;
const cookie = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token=${raw}`;
const authHeaders = {
  Authorization: `Bearer ${minted.session.access_token}`,
  Cookie: cookie,
};

/**
 * The drawing instructions of a PDF, as text.
 *
 * A PDF keeps its content in compressed streams, so the colours and the shapes
 * on the page are not readable until they are inflated. This is how we look at
 * what is actually on the printed sheet — the golden rule is either in the
 * instructions or it is not.
 *
 * @param {Buffer} pdf
 * @returns {string}
 */
function inflatePdf(pdf) {
  const raw = pdf.toString('latin1');
  const parts = [];
  const marker = /stream\r?\n/g;
  let m;
  while ((m = marker.exec(raw)) !== null) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) continue;
    let bytes = pdf.subarray(start, end);
    while (bytes.length && (bytes[bytes.length - 1] === 10 || bytes[bytes.length - 1] === 13)) {
      bytes = bytes.subarray(0, bytes.length - 1);
    }
    try { parts.push(zlib.inflateSync(bytes).toString('latin1')); } catch { /* not a flate stream */ }
  }
  return parts.join('\n');
}

/**
 * Take the books back to how they were found.
 *
 * By **pattern**, not only by id: a run that dies halfway leaves rows behind,
 * and the next run has to sweep them up or it trips over them. The serial
 * counter is put back too, so a test run does not leave a gap in the numbers
 * the owner hands out.
 */
async function sweep(counterBefore) {
  const { data: strays } = await service
    .from('quotes')
    .select('id, quote_number, serial')
    .ilike('company_name', `%${MARKER}%`);

  let removed = 0;
  for (const quote of strays || []) {
    await service.from('quote_lines').delete().eq('quote_id', quote.id);
    await service.from('quotes').delete().eq('id', quote.id);
    removed += 1;
  }

  // The companies the test run left on the list.
  const { data: companies } = await service
    .from('quote_companies')
    .select('id')
    .ilike('name', `%${MARKER}%`);
  for (const company of companies || []) {
    await service.from('quote_companies').delete().eq('id', company.id);
  }

  // The counter goes back only if nobody else has been given a number since
  // — a number that is out there must never be handed out twice.
  if (counterBefore !== undefined) {
    const { data: later } = await service
      .from('quotes')
      .select('serial')
      .gt('serial', counterBefore);
    if (!later || later.length === 0) {
      await service.from('quote_counters')
        .update({ last_serial: counterBefore, updated_at: new Date().toISOString() })
        .eq('scope_key', 'all');
      // A write that quietly matched nothing is not an error the database
      // reports, so the counter is read back — a gap in the owner's numbers
      // must never pass unnoticed.
      const { data: readBack } = await service
        .from('quote_counters').select('last_serial').eq('scope_key', 'all').maybeSingle();
      if (readBack?.last_serial === counterBefore) {
        console.log(`  (the counter is back at ${counterBefore})`);
      } else {
        console.error(`  (THE COUNTER WAS NOT PUT BACK — it stands at ${readBack?.last_serial}, not ${counterBefore})`);
        process.exitCode = 1;
      }
    } else {
      // A gap in the owner's numbers is not a note in the margin — it is a
      // failure of the run.
      console.error(`  (the counter was NOT put back — these quotes still hold numbers past ${counterBefore}: ${JSON.stringify(later)})`);
      process.exitCode = 1;
    }
  }
  return removed;
}

// What the counter was before this run, so it can be put back.
const { data: counterRow } = await service.from('quote_counters').select('last_serial').eq('scope_key', 'all').maybeSingle();
const counterBefore = counterRow?.last_serial ?? 0;

// Anything a previous run left behind goes first.
const swept = await sweep(counterBefore);
if (swept) console.log(`  (swept up ${swept} row(s) a previous run left behind)`);

const QUOTE_BODY = {
  company_name: `${MARKER} Industries Pvt Ltd`,
  company_address: '12 Test Street\nKochi\nKerala',
  company_gst: '32AAAAA0000A1Z5',
  quote_date: new Date().toISOString().slice(0, 10),
  terms: DEFAULT_TERMS,
  notes: 'Raised by the quotes test run',
  lines: REFERENCE.map(line => ({
    description: line.description,
    quantity: line.quantity,
    unit: line.unit,
    mrp: line.mrp,
    discounted: null,
    tax_rate: 5,
  })),
};

let testQuoteId = null;

try {
  // ---- the number ---------------------------------------------------------
  const peekRes = await fetch(`${APP}/api/quotes`, { headers: authHeaders });
  const peekBody = await peekRes.json().catch(() => ({}));
  const peeked = peekBody?.next?.serial;

  await check('the quote book reads', async () =>
    peekRes.ok || (() => { throw new Error(peekBody.error || 'the quote book was refused'); })());

  await check('the next number is offered before anything is saved', async () => {
    assert.ok(peeked > 0, 'no next number was offered');
    assert.equal(peekBody.next.number, quoteNumber(peeked, new Date().toISOString().slice(0, 10)));
    return true;
  });

  // ---- a quote is raised --------------------------------------------------
  const postRes = await fetch(`${APP}/api/quotes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify(QUOTE_BODY),
  });
  const postBody = await postRes.json().catch(() => ({}));

  await check('a quote is raised', async () =>
    postRes.ok || (() => { throw new Error(postBody.error || 'the quote was refused'); })());

  testQuoteId = postBody?.quote?.id;

  await check('it carries the number that was promised, and no other', async () => {
    assert.equal(postBody.quote.serial, peeked);
    assert.equal(postBody.quote.quote_number, quoteNumber(peeked, QUOTE_BODY.quote_date));
    assert.equal(postBody.quote.total, 10000);
    return true;
  });

  await check('it says who raised it', async () => {
    const expected = profiles?.[0]?.display_name || profiles?.[0]?.email || email;
    return postBody.quote.created_by === expected;
  });

  await check('the lines are on it, and they add up to the total', async () => {
    assert.equal(postBody.lines.length, 4);
    const printed = postBody.lines.reduce((sum, line) => sum + Math.round(line.amount * 100) / 100, 0);
    assert.equal(printed, postBody.quote.subtotal);
    return true;
  });

  // ---- reading it back answers in the same shape --------------------------
  await check('reading the quote back answers in the same shape as saving it', async () => {
    const res = await fetch(`${APP}/api/quotes/${testQuoteId}`, { headers: authHeaders });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the quote could not be read');
    assert.deepEqual(Object.keys(body).sort(), ['lines', 'quote', 'versions']);
    assert.deepEqual(Object.keys(postBody).sort(), ['lines', 'quote', 'versions']);
    assert.equal(body.quote.quote_number, postBody.quote.quote_number);
    assert.equal(body.lines.length, postBody.lines.length);
    // The numbers come back as numbers, not as text.
    assert.equal(typeof body.quote.total, 'number');
    assert.equal(typeof body.lines[0].amount, 'number');
    return true;
  });

  // ---- the company is offered again ---------------------------------------
  await check('the company is on the list, with its address and GST number', async () => {
    const res = await fetch(`${APP}/api/quotes/companies?q=${encodeURIComponent(MARKER)}`, { headers: authHeaders });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the companies could not be read');
    const company = (body.companies || []).find(c => c.name.includes(MARKER));
    if (!company) throw new Error('the company is not on the list');
    assert.equal(company.gst, QUOTE_BODY.company_gst);
    assert.match(company.address, /Test Street/);
    return true;
  });

  await check('the quote book lists it', async () => {
    const res = await fetch(`${APP}/api/quotes`, { headers: authHeaders });
    const body = await res.json().catch(() => ({}));
    const quote = (body.quotes || []).find(q => q.id === testQuoteId);
    if (!quote) throw new Error('the quote is not on the book');
    assert.equal(quote.line_count, 4);
    assert.equal(quote.has_discount, false);
    return true;
  });

  // ---- two people saving at the same moment --------------------------------
  await check('two quotes saved at the same moment get two different numbers', async () => {
    const body = {
      ...QUOTE_BODY,
      company_name: `${MARKER} Race Ltd`,
      lines: [{ description: 'TEST ITEM', quantity: 1, unit: 'NOS', mrp: 100, discounted: null }],
    };
    const [one, two] = await Promise.all([
      fetch(`${APP}/api/quotes`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(body),
      }).then(r => r.json()),
      fetch(`${APP}/api/quotes`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(body),
      }).then(r => r.json()),
    ]);
    if (!one?.quote || !two?.quote) throw new Error('one of the two quotes was refused');
    assert.notEqual(one.quote.quote_number, two.quote.quote_number, 'both quotes got the same number');
    return true;
  });

  // ---- a quote with a discount carries the column --------------------------
  await check('a quote with a discount says so, and one without does not', async () => {
    const res = await fetch(`${APP}/api/quotes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        ...QUOTE_BODY,
        company_name: `${MARKER} Discounted Ltd`,
        lines: [{ description: 'DISCOUNT ITEM', quantity: 10, unit: 'NOS', mrp: 100, discounted: 90 }],
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the quote was refused');
    assert.equal(body.quote.has_discount, true);
    assert.equal(body.quote.total, 900);
    return true;
  });

  // ---- a quote with two tax rates -------------------------------------------
  let mixedQuoteId = null;
  await check('a quote with two rates keeps the rate on each line', async () => {
    const res = await fetch(`${APP}/api/quotes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        ...QUOTE_BODY,
        company_name: `${MARKER} Mixed Ltd`,
        lines: [
          { description: 'MUFFIN', quantity: 100, unit: 'NOS', mrp: 25, discounted: null, tax_rate: 5 },
          { description: 'CANNED JUICE', quantity: 100, unit: 'NOS', mrp: 120, discounted: null, tax_rate: 12 },
        ],
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the quote was refused');
    mixedQuoteId = body.quote.id;
    assert.deepEqual(body.lines.map(l => l.tax_rate), [5, 12], 'the rates were not kept on the lines');
    // 2500 at 5% and 12000 at 12%, tax included.
    assert.equal(body.quote.total, 14500);
    return true;
  });

  await check('the tax on the quote is the sum of each rate’s half', async () => {
    const res = await fetch(`${APP}/api/quotes/${mixedQuoteId}`, { headers: authHeaders });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the quote could not be read');
    assert.equal(body.quote.cgst, 702.38);
    assert.equal(body.quote.sgst, 702.38);
    return true;
  });

  await check('a rate that is not one of ours is refused', async () => {
    const res = await fetch(`${APP}/api/quotes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        ...QUOTE_BODY,
        company_name: `${MARKER} Odd Rate Ltd`,
        lines: [{ description: 'ODD', quantity: 1, unit: 'NOS', mrp: 100, discounted: null, tax_rate: 7 }],
      }),
    });
    const body = await res.json().catch(() => ({}));
    assert.equal(res.ok, false, 'a rate of 7% was accepted');
    assert.match(body.error, /tax rate/i);
    return true;
  });

  // ---- an edit is a new version ---------------------------------------------
  const REVISION_ONE = QUOTE_BODY.lines.map(line => ({ ...line, mrp: line.mrp + 5 }));
  const REVISION_TWO = QUOTE_BODY.lines.map(line => ({ ...line, mrp: line.mrp + 10 }));

  await check('an edit makes a new version, with the number after the serial', async () => {
    const { data: master } = await service
      .from('quotes').select('*').eq('id', testQuoteId).maybeSingle();
    const res = await fetch(`${APP}/api/quotes/${testQuoteId}/version`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        // The company name is sent, and must be ignored — it is not editable.
        company_name: 'A Name That Must Not Stick',
        company_address: '99 Revision Street',
        company_gst: '32BBBBB1111B1Z6',
        lines: REVISION_ONE,
        terms: DEFAULT_TERMS,
        notes: 'Revised by the quotes test run',
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the revision was refused');

    assert.equal(body.quote.quote_number, revisionNumber(master.serial, 1, master.number_month));
    assert.equal(body.quote.number_month, master.number_month, 'the month moved on the revision');
    assert.equal(body.quote.master_id, master.id);
    assert.equal(body.quote.version, 1);
    // **The date is the revision's own** — it starts on today.
    assert.equal(body.quote.quote_date, todayInIST(), 'the revision is not dated today');
    assert.equal(body.quote.company_name, master.company_name, 'the company name was changed');
    // The address and the GST number are editable.
    assert.equal(body.quote.company_address, '99 Revision Street');
    assert.equal(body.quote.company_gst, '32BBBBB1111B1Z6');
    // 30, 20, 45 and 25 — twelve thousand.
    assert.equal(body.quote.total, 12000);
    return true;
  });

  await check('a second edit is the version after that, and keeps the month', async () => {
    const { data: master } = await service
      .from('quotes').select('*').eq('id', testQuoteId).maybeSingle();
    const res = await fetch(`${APP}/api/quotes/${testQuoteId}/version`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ lines: REVISION_TWO, notes: 'Revised twice' }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the revision was refused');
    assert.equal(body.quote.version, 2);
    assert.equal(body.quote.quote_number, revisionNumber(master.serial, 2, master.number_month));
    assert.equal(body.quote.notes, 'Revised twice');
    return true;
  });

  await check('the book shows the quote once, with its versions under it', async () => {
    const res = await fetch(`${APP}/api/quotes`, { headers: authHeaders });
    const body = await res.json().catch(() => ({}));
    const rows = (body.quotes || []).filter(q => q.id === testQuoteId);
    assert.equal(rows.length, 1, 'the quote is on the book more than once');
    assert.equal(rows[0].versions.length, 3, 'the versions are not all on the book');
    assert.equal(rows[0].latest_total, 14000);

    // **The figure is the latest version's total** — not the sum of the
    // versions, which would count the same money three times over.
    const figures = quoteFigures(rows);
    assert.equal(figures.count, 1);
    assert.equal(figures.value, 14000, 'the figures are not the latest version');
    return true;
  });

  await check('a revision can be dated on another day, and the number keeps the month', async () => {
    const { data: master } = await service
      .from('quotes').select('*').eq('id', testQuoteId).maybeSingle();
    // Forty days on is always in another month — which is the case the number
    // has to hold still for.
    const later = new Date(Date.now() + 40 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const res = await fetch(`${APP}/api/quotes/${testQuoteId}/version`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ lines: REVISION_ONE, quote_date: later }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the revision was refused');
    assert.equal(body.quote.quote_date, later, 'the date was not kept');
    // The month in the number is the month the quote was raised in.
    assert.equal(body.quote.number_month, master.number_month, 'the month in the number moved');
    assert.equal(body.quote.quote_number, revisionNumber(master.serial, 3, master.number_month));
    return true;
  });

  // ---- cancelling ------------------------------------------------------------
  await check('a cancelled quote stays on the book, and is left out of the figures', async () => {
    const res = await fetch(`${APP}/api/quotes/${testQuoteId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ status: 'cancelled' }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the quote could not be cancelled');
    assert.equal(body.quote.status, 'cancelled');
    assert.ok(
      (body.versions || []).every(v => v.status === 'cancelled'),
      'a version of the quote was left active',
    );

    const list = await fetch(`${APP}/api/quotes`, { headers: authHeaders });
    const listed = ((await list.json()).quotes || []).find(q => q.id === testQuoteId);
    assert.ok(listed, 'the cancelled quote was taken off the book');
    assert.equal(listed.status, 'cancelled');
    assert.equal(quoteFigures([listed]).count, 0, 'a cancelled quote was counted');
    assert.equal(quoteFigures([listed]).value, 0);
    return true;
  });

  await check('a cancelled quote cannot be revised', async () => {
    const res = await fetch(`${APP}/api/quotes/${testQuoteId}/version`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ lines: REVISION_ONE }),
    });
    const body = await res.json().catch(() => ({}));
    assert.equal(res.ok, false, 'a cancelled quote took a revision');
    assert.match(body.error || '', /cancelled/i);
    return true;
  });

  await check('a quote cancelled by mistake can be brought back', async () => {
    const res = await fetch(`${APP}/api/quotes/${testQuoteId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ status: 'active' }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the quote could not be brought back');
    assert.equal(body.quote.status, 'active');
    assert.ok((body.versions || []).every(v => v.status === 'active'));
    return true;
  });

  // ---- a discount on the bill ----------------------------------------------
  let billQuoteId = null;
  // A quote whose lines carry the price they are sold at, the old way.
  let legacyQuoteId = null;
  await check('a percentage on the bill is saved, with the tax unchanged', async () => {
    const res = await fetch(`${APP}/api/quotes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        ...QUOTE_BODY,
        company_name: `${MARKER} Bill Percent Ltd`,
        discount_mode: 'invoice',
        discount_type: 'percent',
        discount_value: 10,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the quote was refused');
    billQuoteId = body.quote.id;
    assert.equal(body.quote.discount_mode, 'invoice');
    assert.equal(body.quote.discount_type, 'percent');
    assert.equal(body.quote.discount_value, 10);
    assert.equal(body.quote.discount_amount, 952.38);
    // The tax is charged on the full value.
    assert.equal(body.quote.cgst, 238.10);
    assert.equal(body.quote.sgst, 238.10);
    // And the total is rounded off.
    assert.equal(body.quote.total, 9048);
    assert.equal(body.quote.round_off, 0.38);
    assert.equal(body.quote.has_discount, true);
    return true;
  });

  await check('an amount off the bill is saved', async () => {
    const res = await fetch(`${APP}/api/quotes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        ...QUOTE_BODY,
        company_name: `${MARKER} Bill Value Ltd`,
        discount_mode: 'invoice',
        discount_type: 'value',
        discount_value: 1000,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the quote was refused');
    assert.equal(body.quote.discount_amount, 1000);
    assert.equal(body.quote.total, 9000);
    assert.equal(body.quote.cgst, 238.10);
    return true;
  });

  await check('a discount on each item is saved on the line', async () => {
    const res = await fetch(`${APP}/api/quotes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        ...QUOTE_BODY,
        company_name: `${MARKER} Item Percent Ltd`,
        discount_mode: 'item',
        discount_type: 'percent',
        lines: QUOTE_BODY.lines.map(line => ({ ...line, discount_type: 'percent', discount_value: 10 })),
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the quote was refused');
    assert.equal(body.lines[0].discount_type, 'percent');
    assert.equal(body.lines[0].discount_value, 10);
    assert.equal(body.lines[0].discounted, 22.5);
    // The tax is charged on what the item is sold at.
    assert.equal(body.quote.total, 9000);
    assert.equal(body.quote.cgst + body.quote.sgst, 428.58);
    return true;
  });

  await check('a discount saved the old way keeps its price on the line', async () => {
    const res = await fetch(`${APP}/api/quotes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        ...QUOTE_BODY,
        company_name: `${MARKER} Old Way Ltd`,
        // A line carrying the price it is sold at, and no discount on the
        // quote — the shape a quote saved before the discounts were written
        // this way has.
        lines: QUOTE_BODY.lines.map(line => ({ ...line, discounted: line.mrp - 5 })),
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'the quote was refused');
    legacyQuoteId = body.quote.id;
    assert.equal(body.lines[0].discounted, 20);
    assert.equal(body.quote.has_discount, true);
    // It is a discount on the items, so the total is what the items are sold
    // at: 20 + 10 + 35 + 15, a hundred of each.
    assert.equal(body.quote.total, 8000);
    return true;
  });

  await check('a discount of more than the bill is refused', async () => {
    const res = await fetch(`${APP}/api/quotes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        ...QUOTE_BODY,
        company_name: `${MARKER} Too Much Ltd`,
        discount_mode: 'invoice',
        discount_type: 'value',
        discount_value: 99999,
      }),
    });
    const body = await res.json().catch(() => ({}));
    assert.equal(res.ok, false, 'a discount bigger than the bill was accepted');
    assert.match(body.error || '', /more than the bill/i);
    return true;
  });

  await check('a percentage of more than 100 is refused', async () => {
    const res = await fetch(`${APP}/api/quotes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        ...QUOTE_BODY,
        company_name: `${MARKER} Over Hundred Ltd`,
        discount_mode: 'invoice',
        discount_type: 'percent',
        discount_value: 120,
      }),
    });
    const body = await res.json().catch(() => ({}));
    assert.equal(res.ok, false, 'a discount of 120% was accepted');
    assert.match(body.error || '', /100/i);
    return true;
  });

  await check('an item cannot be sold for more than its price', async () => {
    const res = await fetch(`${APP}/api/quotes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        ...QUOTE_BODY,
        company_name: `${MARKER} Overpriced Ltd`,
        discount_mode: 'item',
        discount_type: 'value',
        lines: [{ description: 'OVER', quantity: 1, unit: 'NOS', mrp: 100, discount_type: 'value', discount_value: 150, tax_rate: 5 }],
      }),
    });
    const body = await res.json().catch(() => ({}));
    assert.equal(res.ok, false, 'an item was sold for more than its price');
    assert.match(body.error || '', /more than its price/i);
    return true;
  });

  // ---- the page ------------------------------------------------------------
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await ctx.addCookies([{
      name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
      value: raw, domain: host, path: '/', httpOnly: false, sameSite: 'Lax',
    }]);
    const page = await ctx.newPage();
    page.on('pageerror', e => console.log('  PAGE ERROR:', e.message));
    staleScripts = watchForStaleScripts(page);

    await check('the quote page shows the quote as it will be printed', async () => {
      await page.goto(`${APP}/quotes/${testQuoteId}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=Proforma Invoice', { timeout: 30000 });
      const body = await page.locator('body').innerText();
      assert.ok(body.includes('PI/ATL-'), 'the quote number is not on the page');
      assert.ok(body.includes('ATELIER NEXT PLATE INNOVATIONS LLP'), 'the seller is not on the page');
      assert.ok(body.includes('32ACLFA9308E1ZL'), 'our GST number is not on the page');
      assert.ok(body.includes(MARKER), 'the company is not on the page');
      assert.ok(body.includes('₹10,000.00'), 'the total is not on the page');
      assert.ok(body.includes('INDUSIND BANK'), 'the bank details are not on the page');
      return true;
    });

    await check('the document does not print the Rate (incl of tax) column', async () => {
      const body = await page.locator('body').innerText();
      assert.ok(!body.includes('Rate (incl of tax)'), 'the column is still on the document');
      return true;
    });

    await check('the tax figures line up under the columns they belong to', async () => {
      const table = await page.evaluate(() => {
        // The versions table sits above the document, so the table with the
        // quote's own columns is the one to read.
        const el = [...document.querySelectorAll('table')].find(t => [...t.querySelectorAll('thead th')]
          .some(th => th.textContent.trim() === 'Quantity'));
        if (!el) return null;
        const head = [...el.querySelectorAll('thead th')].map(th => th.textContent.trim());
        const rows = [...el.querySelectorAll('tbody tr')]
          .map(tr => [...tr.children].map(td => td.textContent.trim()));
        return { head, rows };
      });
      assert.ok(table, 'the quote’s table is not on the document');
      const quantity = table.head.indexOf('Quantity');
      const rate = table.head.indexOf('Rate');
      assert.ok(quantity >= 0 && rate >= 0, 'the columns are not on the document');

      const cgst = table.rows.find(cells => cells[quantity] === 'CGST');
      assert.ok(cgst, 'the CGST label is not under the Quantity column');
      assert.equal(cgst[rate], '2.5%', 'the tax rate is not under the Rate column');
      assert.match(cgst[table.head.length - 1], /₹/, 'the tax amount is not under the Amount column');
      // Nothing is left in the Description column.
      assert.equal(cgst[quantity - 1], '', 'something is still in the Description column');

      // The total is labelled the same way.
      const total = table.rows.find(cells => cells[quantity] === 'Total');
      assert.ok(total, 'the total is not under the Quantity column');
      assert.match(total[table.head.length - 1], /₹/, 'the total is not under the Amount column');
      return true;
    });

    await check('the seller and the buyer are on the same line', async () => {
      const tops = await page.evaluate((company) => {
        const seller = [...document.querySelectorAll('p')]
          .find(p => p.textContent.trim() === 'ATELIER NEXT PLATE INNOVATIONS LLP');
        const buyer = [...document.querySelectorAll('p')]
          .find(p => p.textContent.trim() === company);
        if (!seller || !buyer) return null;
        return { seller: seller.getBoundingClientRect().top, buyer: buyer.getBoundingClientRect().top };
      }, `${MARKER} Industries Pvt Ltd`);
      assert.ok(tops, 'the seller or the buyer is not on the page');
      assert.ok(
        Math.abs(tops.seller - tops.buyer) < 2,
        `the seller is ${Math.round(tops.seller - tops.buyer)}px away from the buyer's company name`,
      );
      return true;
    });

    await check('the browser’s own headers and footers are off', async () => {
      const margin = await page.evaluate(() => {
        // The @page rule may sit inside @media print, so the sheets are
        // searched all the way down.
        function find(rules) {
          for (const rule of rules) {
            if (rule.type === window.CSSRule.PAGE_RULE) return rule;
            if (rule.cssRules) {
              const found = find(rule.cssRules);
              if (found) return found;
            }
          }
          return null;
        }
        for (const sheet of document.styleSheets) {
          let rules;
          try { rules = sheet.cssRules; } catch { continue; }
          const found = find(rules);
          if (found) return found.style.margin;
        }
        return null;
      });
      assert.ok(margin !== null, 'there is no @page rule on the page');
      assert.ok(
        parseFloat(margin) === 0,
        `the page margin is "${margin}", so the browser has room to print its headers and footers`,
      );
      return true;
    });

    await check('a quote with no discount does not print the Discounted Rate column', async () => {
      const body = await page.locator('body').innerText();
      assert.ok(!body.includes('Discounted Rate'), 'the column is on a quote with no discount');
      return true;
    });

    await check('a quote with a discount does print it', async () => {
      const { data: discounted } = await service
        .from('quotes').select('id').ilike('company_name', '%Discounted Ltd').limit(1);
      await page.goto(`${APP}/quotes/${discounted[0].id}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=Proforma Invoice', { timeout: 30000 });
      const body = await page.locator('body').innerText();
      assert.ok(body.includes('Discounted Rate'), 'the column is missing from a discounted quote');
      return true;
    });

    await check('a quote with two rates says which rate each line is on', async () => {
      await page.goto(`${APP}/quotes/${mixedQuoteId}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=Proforma Invoice', { timeout: 30000 });
      const body = await page.locator('body').innerText();
      assert.ok(body.includes('GST'), 'the GST column is missing from a quote with two rates');
      // The tax breaks out by rate — one CGST and one SGST for each.
      assert.equal((body.match(/CGST/g) || []).length, 2, 'the tax did not break out by rate');
      assert.equal((body.match(/SGST/g) || []).length, 2, 'the tax did not break out by rate');
      assert.ok(body.includes('₹14,500.00'), 'the total is not on the page');
      return true;
    });

    // ---- the letterhead ------------------------------------------------------
    // The owner's own proforma: the logo at the top left, the golden rule
    // trailing down the sheet, and the band with the contact details at the
    // foot — all of it the same, however big the quote is.

    await check('the sheet is a full A4 page', async () => {
      await page.goto(`${APP}/quotes/${testQuoteId}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=Proforma Invoice', { timeout: 30000 });
      const sheet = await page.evaluate(() => {
        const el = document.querySelector('.quote-page');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const MM = 96 / 25.4;
        return { w: r.width / MM, h: r.height / MM };
      });
      assert.ok(sheet, 'the sheet is not on the page');
      assert.ok(Math.abs(sheet.w - 210) < 0.5, `the sheet is ${sheet.w.toFixed(1)}mm wide, not A4's 210mm`);
      assert.ok(sheet.h >= 296.5, `the sheet is ${sheet.h.toFixed(1)}mm tall, not a full A4 page`);
      return true;
    });

    await check('the logo is at the top left, and the golden rule trails down from it', async () => {
      const marks = await page.evaluate(() => {
        const MM = 96 / 25.4;
        const el = document.querySelector('.quote-page');
        const logo = document.querySelector('.quote-logo');
        const rule = document.querySelector('.quote-rule');
        if (!el || !logo || !rule) return null;
        const pr = el.getBoundingClientRect();
        const lr = logo.getBoundingClientRect();
        const rr = rule.getBoundingClientRect();
        return {
          src: logo.getAttribute('src') || '',
          logoLeft: (lr.left - pr.left) / MM,
          logoTop: (lr.top - pr.top) / MM,
          ruleCentre: ((rr.left + rr.right) / 2 - pr.left) / MM,
          ruleTop: (rr.top - pr.top) / MM,
          ruleBottomFromFoot: (pr.bottom - rr.bottom) / MM,
        };
      });
      assert.ok(marks, 'the logo or the rule is not on the page');
      assert.ok(/atelier-logo\.jpg$/.test(marks.src), 'the logo on the sheet is not ours');
      assert.ok(Math.abs(marks.logoLeft - 13.9) < 0.5, `the logo is ${marks.logoLeft.toFixed(1)}mm from the left`);
      assert.ok(Math.abs(marks.logoTop - 19.1) < 0.5, `the logo is ${marks.logoTop.toFixed(1)}mm down the sheet`);
      assert.ok(Math.abs(marks.ruleCentre - 21.9) < 0.5, 'the rule is not under the logo’s monogram');
      assert.ok(Math.abs(marks.ruleTop - marks.logoTop) < 0.5, 'the rule does not start at the logo');
      assert.ok(marks.ruleBottomFromFoot > 50, 'the rule does not trail down the sheet');
      return true;
    });

    await check('the band carries the contact details and our name', async () => {
      const band = await page.evaluate(() => {
        const MM = 96 / 25.4;
        const el = document.querySelector('.quote-page');
        const svg = document.querySelector('.quote-band');
        const name = document.querySelector('.quote-band-name');
        const contact = document.querySelector('.quote-contact');
        if (!el || !svg || !name || !contact) return null;
        const pr = el.getBoundingClientRect();
        const sr = svg.getBoundingClientRect();
        const nr = name.getBoundingClientRect();
        const cr = contact.getBoundingClientRect();
        return {
          bandBottomFromFoot: (pr.bottom - sr.bottom) / MM,
          nameText: name.textContent.trim(),
          nameColour: getComputedStyle(name).color,
          nameInsideBand: nr.bottom <= sr.bottom + 0.5 && nr.top >= sr.top - 0.5,
          contactText: contact.textContent.trim(),
          contactBottomFromFoot: (pr.bottom - cr.bottom) / MM,
        };
      });
      assert.ok(band, 'the band is not on the page');
      assert.ok(Math.abs(band.bandBottomFromFoot - 20) < 0.5, 'the band is not at the foot of the sheet');
      assert.ok(band.nameText.includes('Atelier Next Plate Innovations LLP'), 'the band does not carry our name');
      assert.equal(band.nameColour, 'rgb(255, 255, 255)', 'our name is not white on the band');
      assert.ok(band.nameInsideBand, 'our name is not inside the band');
      assert.ok(band.contactText.includes('ateliernextplate@gmail.com'), 'the band does not carry the email');
      assert.ok(band.contactText.includes('+91-9947507324'), 'the band does not carry the phone');
      assert.ok(band.contactText.includes('Koluthara Towers'), 'the band does not carry the address');
      assert.ok(band.contactBottomFromFoot > band.bandBottomFromFoot, 'the contact details are under the band');
      return true;
    });

    await check('the template is the same whatever the quote’s size', async () => {
      // The tax and the total land in the same place on the sheet, whether
      // the quote carries one line or four. The two quotes differ in their
      // lines and nothing else, so this is the template and nothing but it.
      const raise = async (name, count) => {
        const res = await fetch(`${APP}/api/quotes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            ...QUOTE_BODY,
            company_name: name,
            lines: Array.from({ length: count }, (_, i) => ({
              description: `TEMPLATE LINE ${i + 1}`, quantity: 10, unit: 'NOS', mrp: 100, tax_rate: 5,
            })),
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || 'the quote was refused');
        return body.quote.id;
      };
      const one = await raise(`${MARKER} Template One Ltd`, 1);
      const four = await raise(`${MARKER} Template Four Ltd`, 4);

      const positionOf = async (id) => {
        await page.goto(`${APP}/quotes/${id}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('text=Proforma Invoice', { timeout: 30000 });
        await page.waitForTimeout(300);
        return page.evaluate(() => {
          const pr = document.querySelector('.quote-page').getBoundingClientRect();
          const cell = [...document.querySelectorAll('td')].find(td => td.textContent.trim() === 'CGST');
          if (!cell) return null;
          const r = cell.getBoundingClientRect();
          return { top: r.top - pr.top, fromFoot: pr.bottom - r.bottom };
        });
      };
      const little = await positionOf(one);
      const big = await positionOf(four);
      assert.ok(little && big, 'the tax is not on the document');
      assert.ok(
        Math.abs(little.top - big.top) < 2,
        `the tax sits ${Math.round(little.top - big.top)}px apart on a one-line quote and a four-line quote`,
      );
      return true;
    });

    // ---- printing -----------------------------------------------------------
    // The owner's four asks, after the letterhead was deployed:
    //   1. A4 by default, and the whole quote in one PDF.
    //   2. No border between the line items — the quote keeps its box.
    //   3. One page: the foot must not spill onto a second.
    //   4. The golden rule must still be there when it is printed.

    await check('the print is A4, and the whole quote is on one page', async () => {
      await page.goto(`${APP}/quotes/${testQuoteId}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=Proforma Invoice', { timeout: 30000 });
      await page.waitForTimeout(300);

      // The @page rule has to sit at the **top level** of the stylesheet: that
      // is where the print dialog looks for it, and that is what makes A4 the
      // paper it offers by default. Inside @media print it is ignored here.
      const pageRule = await page.evaluate(() => {
        const PAGE = window.CSSRule.PAGE_RULE;
        for (const sheet of document.styleSheets) {
          let rules; try { rules = sheet.cssRules; } catch { continue; }
          for (const r of rules) {
            if (r.type === PAGE) return { size: r.style.size, margin: r.style.margin };
          }
        }
        return null;
      });
      assert.ok(pageRule, 'the paper size is not set at all');
      assert.match(pageRule.size, /a4/i, `the paper is ${pageRule.size}, not A4`);
      assert.match(pageRule.margin, /^0(px)?$/, `the paper has a ${pageRule.margin} margin`);

      // And what comes out of the printer is one page — with the browser's
      // backgrounds off, which is how Chrome prints by default.
      const pdf = await page.pdf({
        format: 'A4', preferCSSPageSize: true, printBackground: false,
        margin: { top: 0, right: 0, bottom: 0, left: 0 },
      });
      const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
      assert.equal(pages, 1, `the quote printed on ${pages} pages, not one`);
      return true;
    });

    await check('the line items are not separated by a border', async () => {
      await page.goto(`${APP}/quotes/${testQuoteId}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=Proforma Invoice', { timeout: 30000 });
      const marks = await page.evaluate(() => {
        const table = document.querySelector('.quote-table-lines');
        if (!table) return null;
        const edge = (el) => {
          const s = getComputedStyle(el);
          return { top: s.borderTopWidth, bottom: s.borderBottomWidth, left: s.borderLeftWidth, right: s.borderRightWidth };
        };
        const body = [...table.querySelectorAll('tbody tr')];
        const isItem = (r) => {
          const t = r.textContent;
          return !/CGST|SGST|DISCOUNT|ROUND-OFF|Total/.test(t);
        };
        const items = body.filter(isItem);
        const tax = body.filter((r) => /CGST|SGST|DISCOUNT|ROUND-OFF/.test(r.textContent));
        const total = body.filter((r) => /Total/.test(r.textContent));
        const head = table.querySelector('thead th');
        return {
          items: items.length,
          itemEdges: items.map((r) => edge(r.cells[1])),
          taxEdges: tax.map((r) => edge(r.cells[1])),
          totalEdges: total.map((r) => edge(r.cells[1])),
          headEdges: head ? edge(head) : null,
          tableEdge: edge(table),
          firstCell: items[0] ? edge(items[0].cells[0]) : null,
          lastCell: items[0] ? edge(items[0].cells[items[0].cells.length - 1]) : null,
        };
      });
      assert.ok(marks, 'the lines table is not on the page');
      assert.ok(marks.items > 0, 'the quote carries no line items');
      // No rule above or below a line item.
      for (const e of marks.itemEdges) {
        assert.equal(e.top, '0px', 'a line item has a rule above it');
        assert.equal(e.bottom, '0px', 'a line item has a rule below it');
      }
      // Nor above or below the tax rows, the discount or the round-off.
      for (const e of marks.taxEdges) {
        assert.equal(e.top, '0px', 'a tax row has a rule above it');
        assert.equal(e.bottom, '0px', 'a tax row has a rule below it');
      }
      // The box is still there: the head, the total and the outer frame.
      assert.ok(parseFloat(marks.headEdges.bottom) > 0, 'the head of the table has lost its rule');
      assert.ok(parseFloat(marks.totalEdges[0].top) > 0, 'the total has lost its rule');
      assert.ok(parseFloat(marks.tableEdge.top) > 0, 'the table has lost its top edge');
      assert.ok(parseFloat(marks.firstCell.left) > 0, 'the table has lost its left edge');
      assert.ok(parseFloat(marks.lastCell.right) > 0, 'the table has lost its right edge');
      return true;
    });

    await check('the golden rule prints', async () => {
      // Chrome leaves **backgrounds** out of the print unless "Background
      // graphics" is ticked — and a border always prints. So the rule has to
      // be a border, or it disappears the moment the quote is printed.
      await page.goto(`${APP}/quotes/${testQuoteId}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=Proforma Invoice', { timeout: 30000 });
      const rule = await page.evaluate(() => {
        const el = document.querySelector('.quote-rule');
        if (!el) return null;
        const s = getComputedStyle(el);
        return { border: s.borderLeftWidth, colour: s.borderLeftColor, background: s.backgroundColor };
      });
      assert.ok(rule, 'the golden rule is not on the page');
      assert.ok(parseFloat(rule.border) > 0, 'the golden rule is not a border, so it would not print');
      assert.equal(rule.colour, 'rgb(236, 138, 97)', 'the rule is not the golden colour');
      assert.match(rule.background, /rgba\(0, 0, 0, 0\)/, 'the rule is a background, and Chrome leaves those out of the print');

      // And the printed page really does carry it: the PDF's own drawing
      // instructions hold the golden colour, even with the backgrounds off.
      const pdf = await page.pdf({
        format: 'A4', preferCSSPageSize: true, printBackground: false,
        margin: { top: 0, right: 0, bottom: 0, left: 0 },
      });
      const text = inflatePdf(pdf);
      const gold = text.match(/\.?([\d.]+)\s+\.?([\d.]+)\s+\.?([\d.]+)\s+(?:rg|RG)/g) || [];
      const isGolden = gold.some((c) => {
        const n = c.split(/\s+/).map(Number);
        return Math.abs(n[0] * 255 - 236) < 3 && Math.abs(n[1] * 255 - 138) < 3 && Math.abs(n[2] * 255 - 97) < 3;
      });
      assert.ok(isGolden, 'the golden rule is not in the printed PDF');
      return true;
    });

    await check('the golden rule is as thick as the logo’s own line', async () => {
      // The logo carries a vertical stroke through its monogram, and the rule
      // carries on down from it — so the two must be the same thickness. The
      // logo's stroke is **measured off the image**, not off a number: the
      // stroke is the only mark in the logo that runs the full height of it,
      // so the columns that carry gold on nearly every row are it.
      await page.goto(`${APP}/quotes/${testQuoteId}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=Proforma Invoice', { timeout: 30000 });
      const marks = await page.evaluate(async () => {
        const MM = 96 / 25.4;
        const rule = document.querySelector('.quote-rule');
        const logo = document.querySelector('.quote-logo');
        if (!rule || !logo) return null;
        const ruleMm = parseFloat(getComputedStyle(rule).borderLeftWidth) / MM;

        const img = new Image();
        img.src = logo.getAttribute('src');
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width; canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, img.width, img.height).data;
        const isGold = (x, y) => {
          const i = (y * img.width + x) * 4;
          return data[i] > 170 && data[i] < 255 && data[i + 1] > 80 && data[i + 1] < 190
            && data[i + 2] > 40 && data[i + 2] < 150;
        };
        const rows = [];
        for (let y = 0; y < img.height; y += 4) rows.push(y);
        const counts = [];
        for (let x = 0; x < Math.floor(img.width / 4); x++) {
          let n = 0;
          for (const y of rows) if (isGold(x, y)) n++;
          counts.push({ x, n });
        }
        const max = Math.max(...counts.map(c => c.n));
        const strokeColumns = counts.filter(c => c.n >= max * 0.8).map(c => c.x);
        const runs = [];
        let run = strokeColumns.length ? [strokeColumns[0]] : null;
        for (let i = 1; i < strokeColumns.length; i++) {
          if (strokeColumns[i] === strokeColumns[i - 1] + 1) run.push(strokeColumns[i]);
          else { runs.push(run); run = [strokeColumns[i]]; }
        }
        if (run) runs.push(run);
        const widest = runs.reduce((a, b) => (b.length > a.length ? b : a), []);
        const logoWidthMm = logo.getBoundingClientRect().width / MM;
        return {
          ruleMm,
          strokeMm: (widest.length / img.width) * logoWidthMm,
          strokeColumns: widest.length,
        };
      });
      assert.ok(marks, 'the rule or the logo is not on the page');
      assert.ok(marks.strokeColumns > 0, 'the logo carries no vertical line to match');
      assert.ok(
        Math.abs(marks.ruleMm - marks.strokeMm) / marks.strokeMm < 0.15,
        `the rule is ${marks.ruleMm.toFixed(3)}mm wide and the logo's own line is ${marks.strokeMm.toFixed(3)}mm`,
      );
      return true;
    });

    await check('the quote book page lists the quotes', async () => {
      await page.goto(`${APP}/quotes`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#period', { timeout: 30000 });
      // All time, so the book does not depend on the month it is opened in.
      await page.selectOption('#period', 'all');
      await page.waitForSelector(`text=${MARKER}`, { timeout: 30000 });
      const body = await page.locator('body').innerText();
      assert.ok(body.includes('The next quote'), 'the next number is not shown');
      assert.ok(body.includes('List price'), 'the quote is not marked as a list-price quote');
      return true;
    });

    await check('the book shows the quote once, and its number opens the versions', async () => {
      const { data: master } = await service
        .from('quotes').select('*').eq('id', testQuoteId).maybeSingle();

      await page.goto(`${APP}/quotes`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#period', { timeout: 30000 });
      // All time, so the quote is on the book whatever the month is.
      await page.selectOption('#period', 'all');
      await page.waitForSelector(`text=${MARKER}`, { timeout: 30000 });

      const before = await page.locator('body').innerText();
      assert.ok(!before.includes('Revision 1'), 'the versions were open before the number was clicked');

      const row = page.locator('tbody tr', { hasText: master.quote_number }).first();
      await row.locator('button').first().click();
      await page.waitForSelector('text=Revision 2', { timeout: 30000 });

      const after = await page.locator('body').innerText();
      assert.ok(after.includes('Revision 1'), 'the first revision is not shown');
      assert.ok(after.includes('Revision 2'), 'the second revision is not shown');
      assert.ok(after.includes('Latest'), 'the latest version is not marked');
      // The master's number is the one on the book — the revisions carry their
      // own numbers after the serial.
      assert.ok(after.includes(master.quote_number), 'the master’s number is not on the book');
      assert.ok(
        after.includes(revisionNumber(master.serial, 1, master.number_month)),
        'the first revision’s number is not shown',
      );
      return true;
    });

    await check('the filter narrows the book to the dates chosen', async () => {
      await page.goto(`${APP}/quotes`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#period', { timeout: 30000 });

      // A range that ends before the quote was raised leaves nothing on it.
      await page.selectOption('#period', 'custom');
      await page.waitForSelector('#from', { timeout: 30000 });
      await page.fill('#from', '2020-01-01');
      await page.fill('#to', '2020-01-31');
      await page.waitForFunction(() => {
        const body = document.body.innerText;
        return body.includes('No quotes between');
      }, { timeout: 30000 });
      const empty = await page.locator('body').innerText();
      assert.ok(!empty.includes(`${MARKER} Industries Pvt Ltd`), 'a quote outside the range is on the book');

      // Widening it to all time brings the book back.
      await page.selectOption('#period', 'all');
      await page.waitForSelector(`text=${MARKER} Industries Pvt Ltd`, { timeout: 30000 });
      return true;
    });

    await check('a discount saved the old way is not lost when the quote is revised', async () => {
      await page.goto(`${APP}/quotes/${legacyQuoteId}/edit`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#discount-mode', { timeout: 30000 });
      // The discount is on the items, so the form opens that way — and the
      // price each item is sold at is still there.
      const mode = await page.locator('#discount-mode').inputValue();
      assert.equal(mode, 'item', 'the discount is not on the items');
      const price = await page.locator('[aria-label="Discount for line 1"]').inputValue();
      assert.equal(Number(price), 20, 'the discounted price is not on the form');
      return true;
    });

    await check('the edit form will not let the company name be changed', async () => {
      await page.goto(`${APP}/quotes/${testQuoteId}/edit`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#company', { timeout: 30000 });
      const readonly = await page.locator('#company').evaluate(el => el.readOnly);
      assert.ok(readonly, 'the company name can be typed into on an edit');
      const value = await page.locator('#company').inputValue();
      assert.equal(value, `${MARKER} Industries Pvt Ltd`);
      // The address and the GST number are editable.
      const addressEditable = await page.locator('#address').evaluate(el => !el.readOnly);
      assert.ok(addressEditable, 'the address cannot be changed on an edit');
      // And so is the date — a further discounted version may go out days
      // after the first quote.
      const dateEditable = await page.locator('#date').evaluate(el => !el.readOnly);
      assert.ok(dateEditable, 'the date cannot be changed on an edit');
      return true;
    });

    await check('a discount on the bill prints under the tax', async () => {
      await page.goto(`${APP}/quotes/${billQuoteId}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=Proforma Invoice', { timeout: 30000 });
      const body = await page.locator('body').innerText();
      assert.ok(body.includes('DISCOUNT'), 'the discount is not on the document');
      assert.ok(body.includes('₹952.38'), 'the discount amount is not on the document');
      assert.ok(body.includes('₹9,048.00'), 'the rounded-off total is not on the document');
      // A quote with a discount on the bill carries no line discount, so the
      // Discounted Rate column is not on it.
      assert.ok(!body.includes('Discounted Rate'), 'the line discount column is on a bill-discount quote');
      return true;
    });

    await check('the form offers a discount on the bill, or on each item', async () => {
      await page.goto(`${APP}/quotes/new`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#discount-mode', { timeout: 30000 });

      // On each item — the discount is typed on the line.
      await page.selectOption('#discount-mode', 'item');
      await page.waitForSelector('[aria-label="Discount for line 1"]', { timeout: 30000 });

      // On the bill — one figure, and it comes off after the tax.
      await page.selectOption('#discount-mode', 'invoice');
      await page.waitForSelector('#discount-value', { timeout: 30000 });
      const body = await page.locator('body').innerText();
      assert.ok(body.includes('comes off the bill after the tax'), 'the bill discount is not explained');

      // A percentage, or an amount.
      await page.selectOption('#discount-type', 'percent');
      await page.waitForSelector('#discount-value', { timeout: 30000 });
      await page.selectOption('#discount-type', 'value');
      await page.waitForSelector('#discount-value', { timeout: 30000 });
      return true;
    });

    await check('the form works out the discount on the bill as it is typed', async () => {
      await page.goto(`${APP}/quotes/new`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#discount-mode', { timeout: 30000 });
      await page.selectOption('#discount-mode', 'invoice');
      await page.selectOption('#discount-type', 'percent');
      await page.fill('[aria-label="MRP for line 1"]', '25');
      await page.fill('[aria-label="Quantity for line 1"]', '100');
      await page.fill('#discount-value', '10');
      await page.waitForFunction(() => {
        const text = document.body.innerText;
        return text.includes('off the bill');
      }, { timeout: 30000 });
      const body = await page.locator('body').innerText();
      // 25 × 100 at 5% is 2,500 with the tax in it; 10% of the before-tax
      // amount (2,380.95) is 238.10 off the bill.
      assert.ok(body.includes('₹238.10 off the bill'), 'the discount was not worked out');
      assert.ok(body.includes('₹2,262.00'), 'the rounded-off total was not worked out');
      return true;
    });

    await check('the lines table fits inside the box, and nothing is cut off', async () => {
      await page.goto(`${APP}/quotes/new`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#discount-mode', { timeout: 30000 });
      // A discount on each item is the widest table — it carries a column
      // more than a plain one.
      await page.selectOption('#discount-mode', 'item');
      await page.waitForSelector('[aria-label="Discount for line 1"]', { timeout: 30000 });

      const fit = await page.evaluate(() => {
        const table = document.querySelector('table');
        const box = table.parentElement;
        const heads = [...table.querySelectorAll('thead th')];
        const cells = [...table.querySelectorAll('tbody tr:first-child td')]
          .map(td => Math.round(td.getBoundingClientRect().width));
        const unit = heads.findIndex(h => h.innerText.trim() === 'UNIT');
        return {
          scrolls: table.getBoundingClientRect().width > box.clientWidth + 1,
          unitWidth: unit >= 0 ? cells[unit] : 0,
        };
      });

      // The table has to fit the panel it sits in — the owner should never
      // have to scroll sideways to see a line.
      assert.equal(fit.scrolls, false, 'the lines table has to be scrolled sideways');
      // And the unit box has to hold "NOS" and the dropdown arrow.
      assert.ok(fit.unitWidth >= 80, `the unit box is only ${fit.unitWidth}px wide — "NOS" is cut off`);
      return true;
    });

    await check('the button under the last line adds the next line', async () => {
      await page.goto(`${APP}/quotes/new`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[aria-label="Add a line"]', { timeout: 30000 });
      const before = await page.locator('tbody tr').count();

      await page.click('[aria-label="Add a line"]');
      await page.waitForFunction(
        (n) => document.querySelectorAll('table tbody tr').length === n + 1,
        before,
        { timeout: 30000 },
      );

      // And it sits under the last line, so a quote can be built in sequence
      // without reaching back up to the panel's head.
      const below = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('table tbody tr')];
        const button = document.querySelector('[aria-label="Add a line"]');
        const b = button.getBoundingClientRect();
        const last = rows[rows.length - 1].getBoundingClientRect();
        return b.top >= last.bottom - 1;
      });
      assert.equal(below, true, 'the add button is not under the last line');
      return true;
    });

    await check('the form suggests a company we have quoted before', async () => {
      await page.goto(`${APP}/quotes/new`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#company', { timeout: 30000 });
      await page.fill('#company', MARKER);
      // Wait for the suggestion itself, not for a fixed delay.
      await page.waitForSelector(`button:has-text("${MARKER}")`, { timeout: 30000 });
      await page.locator(`button:has-text("${MARKER}")`).first().click();
      await page.waitForFunction(() => {
        const gst = document.querySelector('#gst');
        return gst && gst.value === '32AAAAA0000A1Z5';
      }, { timeout: 30000 });
      const address = await page.locator('#address').inputValue();
      return address.includes('Test Street');
    });

    await check('the form works out the rate before the tax, and does not let it be typed', async () => {
      await page.goto(`${APP}/quotes/new`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#company', { timeout: 30000 });

      // The first line: an MRP of 25 at 5% is 23.81 before the tax.
      const mrp = page.locator('table input[placeholder="25.00"]').first();
      await mrp.fill('25');
      await page.waitForFunction(() => {
        const cell = document.querySelector('[aria-label="Rate before GST for line 1"]');
        return cell && cell.textContent.includes('23.81');
      }, { timeout: 30000 });

      // It is worked out, not typed — there is no box to type into.
      const editable = await page.locator('[aria-label="Rate before GST for line 1"] input').count();
      assert.equal(editable, 0, 'the rate before the tax can be typed into');

      // Change the tax type to 12% and it is worked out again: 25 ÷ 1.12.
      await page.locator('select[aria-label="Tax type for line 1"]').selectOption('12');
      await page.waitForFunction(() => {
        const cell = document.querySelector('[aria-label="Rate before GST for line 1"]');
        return cell && cell.textContent.includes('22.32');
      }, { timeout: 30000 });
      return true;
    });
  } finally {
    await browser.close();
  }
} finally {
  // ---- leave the books exactly as they were found --------------------------
  const removed = await sweep(counterBefore);
  console.log(`  (removed ${removed} test row(s))`);
  await admin.auth.admin.signOut(minted.session.access_token);
}

console.log(`\n${passed} check(s) passed`);
if (process.exitCode) console.error('\nSome checks failed.');

// The counter is the last thing said, so a gap in the owner's numbers can
// never pass unnoticed.
const { data: finalCounter } = await service.from('quote_counters').select('last_serial').eq('scope_key', 'all').maybeSingle();
console.log(`(the counter stands at ${finalCounter?.last_serial})`);
