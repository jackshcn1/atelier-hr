/**
 * tests/platform-settlements-verify.mjs
 *
 * The platforms' own settlement statement.
 *
 * The rule being checked is in `lib/platformSettlements.js`:
 *
 *     what was sold  -  what the platform took  =  what the platform paid us
 *
 * **The statement is the record for what the platform took.** The order ledger
 * says what was sold on the platform; the statement says what the platform
 * deducted and what it paid — and its two halves are exact. So a row that does
 * not add up is a transcription error, and it is refused rather than written.
 *
 * What is checked here:
 *
 *   1. **The reading.** The platform's own total row is left out, the header is
 *      optional, and a row that does not add up is refused with the reason.
 *
 *   2. **The rate.** It is worked out against the platform's own sales figure —
 *      the one its percentages are of — and not against our ledger, which can
 *      read a little under it.
 *
 *   3. **The charge.** It is worked out from the statement, so it cannot be
 *      mistyped: one row per platform per month, with the two Swiggy listings
 *      added up into the one Swiggy cost.
 *
 *   4. **The record.** The cash record names what the platform paid, so the
 *      owner can add it in the month it arrives.
 *
 * **No figure of the owner's own is written in this file.** The repository is
 * public, so the numbers stay out of it — the checks use their own, and they
 * check the owner's rows for arithmetic without repeating what they are.
 *
 * The checks write rows of their own into the books and take them away again,
 * so the owner's own figures are left as they were.
 *
 * Run: npm run test:platform-settlements
 */

import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// The handlers read the database address and the service key from the
// environment, so they are loaded the way the server loads them.
for (const line of readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n')) {
  const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (match && process.env[match[1]] === undefined) {
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
}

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

const {
  AVENUES,
  avenueKey,
  parseSettlementRows,
  settlementFromRow,
  settlements,
  byPlatform,
  settlementRate,
  saveSettlement,
} = await import('../lib/platformSettlements.js');
const { platformChargeReadiness, saveChargeFromSettlements } = await import('../lib/platformCharges.js');
const { cashRecord } = await import('../lib/cashRecord.js');
const { financePeriod } = await import('../lib/financePeriod.js');
const { createClient } = await import('@supabase/supabase-js');

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

/**
 * The month the checks write into.
 *
 * A month the owner has not entered anything for, so a check cannot land on
 * top of the owner's own rows — and everything the checks write is taken away
 * again at the end.
 */
const MONTH = '2026-01';

/** Take away whatever the checks wrote. */
async function clearChecks() {
  await sb.from('platform_settlements').delete().eq('month', MONTH);
  await sb.from('expenses').delete().like('source_key', `platform_charge:%:${MONTH}`);
}

/**
 * A statement the checks use — three avenues for one month, and the platform's
 * own total row beneath them.
 *
 * The numbers are the checks' own. What matters is the shape: what was sold,
 * less the three deductions, is what was paid.
 */
const STATEMENT = [
  '2026-01,Zomato,500,10,200000,50000,20000,10000,80000,120000',
  '2026-01,Swiggy-Ambrosia,300,5,150000,42000,5000,6000,53000,97000',
  '2026-01,Swiggy-Atelier,200,4,120000,33000,6000,5000,44000,76000',
  '2026-01,ALL,1000,19,470000,125000,31000,21000,177000,293000',
].join('\n');

console.log('platform settlements');

await clearChecks();

// ---- the reading ------------------------------------------------------------

await check('the platform\'s own total row is left out', () => {
  const parsed = parseSettlementRows(STATEMENT);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rows.length, 3, 'the total row was read as an avenue');
  assert.deepEqual(
    parsed.rows.map((row) => row.avenue).sort(),
    ['swiggy_ambrosia', 'swiggy_atelier', 'zomato'],
  );
});

await check('the header is optional', () => {
  const withHeader = parseSettlementRows(
    `month,avenue,orders,cancelled,sales,fees_commission_taxes,discounts,ads,total_deductions,we_receive\n${STATEMENT}`,
  );
  const without = parseSettlementRows(STATEMENT);
  assert.equal(withHeader.ok, true);
  assert.equal(without.ok, true);
  assert.deepEqual(withHeader.rows, without.rows);
});

await check('the two Swiggy listings are kept apart', () => {
  const parsed = parseSettlementRows(STATEMENT);
  const ambrosia = parsed.rows.find((row) => row.avenue === 'swiggy_ambrosia');
  const atelier = parsed.rows.find((row) => row.avenue === 'swiggy_atelier');
  assert.equal(ambrosia.sales, 150000);
  assert.equal(atelier.sales, 120000);
  // Both are Swiggy, and both carry the platform they belong to.
  assert.equal(ambrosia.avenue === 'swiggy_ambrosia', true);
  assert.equal(AVENUES.filter((a) => a.platform === 'swiggy').length, 2);
});

await check('a row whose deductions do not add up is refused', () => {
  const parsed = parseSettlementRows(
    '2026-01,Zomato,500,10,200000,50000,20000,10000,90000,120000',
  );
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /do not add up|add up to/);
});

await check('a row where the money does not add up is refused', () => {
  const parsed = parseSettlementRows(
    '2026-01,Zomato,500,10,200000,50000,20000,10000,80000,99999',
  );
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /not the/);
});

await check('a row for a listing that is not ours is left out', () => {
  const parsed = parseSettlementRows(
    '2026-01,Amazon,500,10,200000,50000,20000,10000,80000,120000',
  );
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /not one of our avenues/);
});

await check('the avenue a row is for is found by the name the platform writes', () => {
  assert.equal(avenueKey('Zomato'), 'zomato');
  assert.equal(avenueKey('Swiggy-Ambrosia'), 'swiggy_ambrosia');
  assert.equal(avenueKey('swiggy-atelier'), 'swiggy_atelier');
  assert.equal(avenueKey('Amazon'), null);
  assert.equal(avenueKey(''), null);
});

// ---- the rate ---------------------------------------------------------------

await check('the rate is worked out against the platform\'s own sales', () => {
  // 80,000 out of 200,000 sold is forty in every hundred.
  assert.equal(settlementRate(80000, 200000), 40);
  // 53,000 out of 150,000 sold — the share of the platform's own sales, not
  // of ours.
  assert.equal(settlementRate(53000, 150000), (53000 / 150000) * 100);
});

await check('no sales, no rate', () => {
  assert.equal(settlementRate(100, 0), null);
});

await check('the platform\'s cut adds up to what it took', () => {
  const checked = settlementFromRow({
    month: '2026-01',
    avenue: 'zomato',
    orders: 500,
    cancelled: 10,
    sales: 200000,
    fees: 50000,
    discounts: 20000,
    ads: 10000,
    total_deductions: 80000,
    we_receive: 120000,
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.settlement.totalDeductions, 80000);
  assert.equal(checked.settlement.weReceive, 120000);
});

// ---- the write, into the real books -----------------------------------------

await check('a statement is written once per month per avenue', async () => {
  try {
    const parsed = parseSettlementRows(STATEMENT);
    for (const row of parsed.rows) await saveSettlement(sb, row);
    // Write the same month again — it replaces rather than adding to it.
    for (const row of parsed.rows) await saveSettlement(sb, row);

    const rows = await settlements(sb, MONTH);
    assert.equal(rows.length, 3, 'the statement was written more than once');
  } finally {
    await clearChecks();
  }
});

await check('the charge is worked out from the statement', async () => {
  try {
    const parsed = parseSettlementRows(STATEMENT);
    for (const row of parsed.rows) await saveSettlement(sb, row);

    const written = await saveChargeFromSettlements(sb, MONTH);
    assert.equal(written.length, 2, 'there should be one charge per platform');

    const { data, error } = await sb
      .from('expenses')
      .select('source_key, amount, category, vendor_name, description')
      .like('source_key', `platform_charge:%:${MONTH}`);
    if (error) throw error;
    assert.equal(data.length, 2, 'there should be one charge per platform');

    const zomato = data.find((row) => row.source_key === `platform_charge:zomato:${MONTH}`);
    const swiggy = data.find((row) => row.source_key === `platform_charge:swiggy:${MONTH}`);
    // Zomato took 80,000 of what it sold.
    assert.equal(Number(zomato.amount), 80000);
    // Swiggy is the two listings added up: 53,000 + 44,000.
    assert.equal(Number(swiggy.amount), 97000);
    assert.equal(zomato.category, 'Zomato commission');
    assert.equal(swiggy.category, 'Swiggy commission');

    // **Swiggy's charge names how it was made up**, because it is two
    // listings added up and the two rates are very different.
    assert.match(swiggy.description, /Swiggy — Ambrosia sold 1,50,000 and took 53,000/);
    assert.match(swiggy.description, /Swiggy — Atelier sold 1,20,000 and took 44,000/);
    // A platform with one listing is not made to repeat itself.
    assert.doesNotMatch(zomato.description, /Zomato sold/);
  } finally {
    await clearChecks();
  }
});

await check('the charge lands in the month it belongs to, as a cost', async () => {
  try {
    const parsed = parseSettlementRows(STATEMENT);
    for (const row of parsed.rows) await saveSettlement(sb, row);
    await saveChargeFromSettlements(sb, MONTH);

    const { monthCosts } = await import('../lib/financeCosts.js');
    const costs = await monthCosts(sb, financePeriod(MONTH));
    const zomato = costs.breakdown.variable.find((b) => b.label === 'Zomato commission');
    const swiggy = costs.breakdown.variable.find((b) => b.label === 'Swiggy commission');
    assert.ok(zomato, 'the Zomato charge is not in the cost breakdown');
    assert.ok(swiggy, 'the Swiggy charge is not in the cost breakdown');
    assert.equal(Math.round(zomato.amount), 80000);
    assert.equal(Math.round(swiggy.amount), 97000);
  } finally {
    await clearChecks();
  }
});

await check('the charge is written once, and a second write replaces it', async () => {
  try {
    const parsed = parseSettlementRows(STATEMENT);
    for (const row of parsed.rows) await saveSettlement(sb, row);
    await saveChargeFromSettlements(sb, MONTH);
    await saveChargeFromSettlements(sb, MONTH);

    const { data, error } = await sb
      .from('expenses')
      .select('id, amount')
      .like('source_key', `platform_charge:%:${MONTH}`);
    if (error) throw error;
    assert.equal(data.length, 2, 'the month has more than one charge on it');
  } finally {
    await clearChecks();
  }
});

// ---- what the readiness says -------------------------------------------------

await check('the readiness carries the platform\'s own statement', () => {
  const statements = byPlatform([
    {
      avenue: 'zomato',
      name: 'Zomato',
      platform: 'zomato',
      sales: 200000,
      fees: 50000,
      discounts: 20000,
      ads: 10000,
      totalDeductions: 80000,
      weReceive: 120000,
      orders: 500,
      cancelled: 10,
    },
  ]);

  const r = platformChargeReadiness({
    sales: { zomato: { orders: 500, gross: 180000 } },
    charges: [
      {
        id: 'x',
        platform: 'zomato',
        month: '2026-01',
        amount: 80000,
        source_key: 'platform_charge:zomato:2026-01',
      },
    ],
    settlements: statements,
  });

  const zomato = r.platforms.find((p) => p.platform === 'zomato');
  assert.ok(zomato.statement, 'the readiness has no statement in it');
  assert.equal(zomato.statement.weReceive, 120000);
  // The rate is against the platform's own sales, not our ledger's.
  assert.equal(zomato.rate, 40);
  // And the difference against our books is named.
  assert.equal(zomato.salesDifference, 20000);

  // **The three parts of what the platform took** — a total with nothing under
  // it is not a statement.
  const avenue = zomato.statement.avenues[0];
  assert.equal(avenue.fees, 50000);
  assert.equal(avenue.discounts, 20000);
  assert.equal(avenue.ads, 10000);
  assert.equal(avenue.totalDeductions, 80000);
});

await check('a platform with only a statement is still on the page', () => {
  const statements = byPlatform([
    {
      avenue: 'zomato',
      name: 'Zomato',
      platform: 'zomato',
      sales: 200000,
      fees: 50000,
      discounts: 20000,
      ads: 10000,
      totalDeductions: 80000,
      weReceive: 120000,
      orders: 500,
      cancelled: 10,
    },
  ]);
  const r = platformChargeReadiness({ sales: {}, charges: [], settlements: statements });
  assert.equal(r.platforms.length, 1);
  assert.equal(r.platforms[0].platform, 'zomato');
  assert.equal(r.platforms[0].statement.sales, 200000);
});

// ---- the cash record ---------------------------------------------------------

await check('the cash record names what the platform paid', async () => {
  try {
    const parsed = parseSettlementRows(STATEMENT);
    for (const row of parsed.rows) await saveSettlement(sb, row);

    const record = await cashRecord(sb, financePeriod(MONTH));
    const zomato = record.notes.find((note) => note.key === 'platform_zomato');
    const swiggy = record.notes.find((note) => note.key === 'platform_swiggy');
    assert.ok(zomato, 'the record does not name what Zomato paid');
    assert.ok(swiggy, 'the record does not name what Swiggy paid');
    assert.match(zomato.text, /1,20,000/);
    assert.match(swiggy.text, /1,73,000/);
    // The money arrives later, so the note says it is not in the record.
    assert.match(zomato.text, /not in this record/);
  } finally {
    await clearChecks();
  }
});

// ---- the route, called the way the browser calls it ---------------------------

/**
 * Who is asking. The session is minted with the service key — no password, no
 * email, no new account — so the route is asked exactly as a person asks it.
 */
const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);
const { data: profiles } = await sb.from('profiles').select('id').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email =
  (userPage?.users || []).find((u) => u.id === profiles?.[0]?.id)?.email ||
  (userPage?.users || [])[0]?.email;
if (!email) {
  console.error('There is no account to sign in as.');
  process.exit(2);
}
const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const signer = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  { auth: { persistSession: false } },
);
const { data: minted, error: mintError } = await signer.auth.verifyOtp({
  token_hash: link.properties.hashed_token,
  type: 'magiclink',
});
if (mintError || !minted?.session) {
  console.error(`Could not sign in as ${email}: ${mintError?.message}`);
  process.exit(2);
}
const AUTH = { Authorization: `Bearer ${minted.session.access_token}` };

const { GET: settlementGET, POST: settlementPOST } = await import(
  '../app/api/finance/platform-charges/settlement/route.js'
);

await check('the route reads the statement', async () => {
  try {
    const parsed = parseSettlementRows(STATEMENT);
    for (const row of parsed.rows) await saveSettlement(sb, row);

    const res = await settlementGET(
      new Request(`https://atelier.test/api/finance/platform-charges/settlement?month=${MONTH}`, {
        headers: AUTH,
      }),
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.data.settlements.length, 3);
    assert.equal(json.data.label, financePeriod(MONTH).label);
  } finally {
    await clearChecks();
  }
});

await check('the route writes the statement and works out the charge', async () => {
  try {
    const res = await settlementPOST(
      new Request('https://atelier.test/api/finance/platform-charges/settlement', {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: STATEMENT }),
      }),
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.data.saved, 3, 'the total row was written as an avenue');
    assert.equal(json.data.charges, 2, 'there should be one charge per platform');

    const { data, error } = await sb
      .from('expenses')
      .select('source_key, amount')
      .like('source_key', `platform_charge:%:${MONTH}`);
    if (error) throw error;
    assert.equal(data.length, 2);
  } finally {
    await clearChecks();
  }
});

await check('the route refuses a statement that does not add up', async () => {
  const res = await settlementPOST(
    new Request('https://atelier.test/api/finance/platform-charges/settlement', {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows: '2026-01,Zomato,500,10,200000,50000,20000,10000,90000,120000' }),
    }),
  );
  assert.equal(res.status, 400);
  const json = await res.json();
  assert.equal(json.success, undefined);
  assert.ok(json.error, 'the route said nothing about why');
});

await check('the route refuses an empty statement', async () => {
  const res = await settlementPOST(
    new Request('https://atelier.test/api/finance/platform-charges/settlement', {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows: '   ' }),
    }),
  );
  assert.equal(res.status, 400);
  const json = await res.json();
  assert.ok(json.error, 'the route said nothing about why');
});

// ---- the owner's own statements, checked for arithmetic ------------------------

await check('the statements on file are on file once, and every one adds up', async () => {
  const rows = await settlements(sb);
  assert.ok(rows.length > 0, 'there are no statements on file');

  const months = [...new Set(rows.map((row) => row.month))].sort();
  for (const month of months) {
    const avenues = rows.filter((row) => row.month === month);
    assert.equal(avenues.length, 3, `${month} does not have all three avenues`);
    for (const row of avenues) {
      const parts = row.fees + row.discounts + row.ads;
      assert.ok(
        Math.abs(parts - row.totalDeductions) <= 1,
        `${month} ${row.avenue}: the three deductions do not add up to the total`,
      );
      const paid = row.sales - row.totalDeductions;
      assert.ok(
        Math.abs(paid - row.weReceive) <= 1,
        `${month} ${row.avenue}: what it sold less what it took is not what it paid`,
      );
    }
  }
});

await check('the charges on file are the statements, worked out', async () => {
  const rows = await settlements(sb);
  const months = [...new Set(rows.map((row) => row.month))].sort();

  for (const month of months) {
    const totals = byPlatform(rows.filter((row) => row.month === month));
    const { data, error } = await sb
      .from('expenses')
      .select('source_key, amount')
      .like('source_key', `platform_charge:%:${month}`);
    if (error) throw error;

    for (const [platform, entry] of Object.entries(totals)) {
      const charge = data.find((row) => row.source_key === `platform_charge:${platform}:${month}`);
      assert.ok(charge, `${month} ${platform} has no charge on the books`);
      assert.ok(
        Math.abs(Number(charge.amount) - entry.totalDeductions) <= 1,
        `${month} ${platform}: the charge on the books is not what the statement says was taken`,
      );
    }
  }
});

// ---- the checks leave the books as they found them ----------------------------

await check('the checks leave the books as they found them', async () => {
  const { data: statements, error: statementError } = await sb
    .from('platform_settlements')
    .select('id')
    .eq('month', MONTH);
  if (statementError) throw statementError;
  assert.equal(statements.length, 0, 'a statement was left behind');

  const { data: charges, error: chargeError } = await sb
    .from('expenses')
    .select('id')
    .like('source_key', `platform_charge:%:${MONTH}`);
  if (chargeError) throw chargeError;
  assert.equal(charges.length, 0, 'a charge was left behind');
});

await check('the page and the route are there', () => {
  const page = readFileSync(new URL('../app/finance/platform-charges/page.js', import.meta.url), 'utf8');
  const route = readFileSync(
    new URL('../app/api/finance/platform-charges/settlement/route.js', import.meta.url),
    'utf8',
  );
  assert.match(page, /settlement statement/i);
  assert.match(page, /\/api\/finance\/platform-charges\/settlement/);
  assert.match(route, /view_platform_charges/);
  assert.match(route, /manage_platform_charges/);
  const migration = readFileSync(
    new URL('../supabase/migrations/20261229090000_platform_settlements.sql', import.meta.url),
    'utf8',
  );
  assert.match(migration, /create table if not exists public\.platform_settlements/);
  assert.match(migration, /unique \(month, avenue\)/);
});

console.log('');
console.log(`${passed} checks passed`);
if (passed === 0) process.exitCode = 1;
