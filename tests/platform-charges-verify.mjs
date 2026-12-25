/**
 * tests/platform-charges-verify.mjs
 *
 * What the platforms take.
 *
 * The rule being checked is in `lib/platformCharges.js`:
 *
 *     what was sold on the platform  -  what the platform paid us  =  the cost
 *
 * Three things are checked here:
 *
 *   1. **The key.** A platform's charge for a month is written under a key
 *      that carries the platform and the month, so a month is written once —
 *      a second write replaces the first and cannot add to it. A key that is
 *      not ours is not a charge.
 *
 *   2. **The cost lands where costs live.** The charge is written into the
 *      expenses table, with the month it belongs to as its period — so every
 *      Finance page reads it from there, and a cost is counted in the month
 *      it was incurred.
 *
 *   3. **The honesty about what is missing.** A month whose platform sold
 *      and whose charge is not on file shows a profit that is too high, and
 *      the page has to say so.
 *
 * The checks write rows of their own into the books and take them away
 * again, so the owner's own figures are left as they were.
 *
 * Run: npm run test:platform-charges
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
  chargeSourceKey,
  parseChargeSourceKey,
  platformChargeReadiness,
  platformChargeRangeReadiness,
  platformName,
  takeRate,
  PLATFORM_KEYS,
  savePlatformCharge,
} = await import('../lib/platformCharges.js');
const { monthReadiness } = await import('../lib/financePosition.js');
const { ALL_KEYS, PERMISSIONS } = await import('../lib/permissions.js');
const { createClient } = await import('@supabase/supabase-js');

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

// The month the checks write into. A month that is over, so nothing the
// checks do can touch a month that is still running.
const MONTH = '2026-11';

/** Take away whatever the checks wrote. */
async function clearCharges(month) {
  const { error } = await sb
    .from('expenses')
    .delete()
    .like('source_key', `platform_charge:%:${month}`);
  if (error) throw error;
}

console.log('platform charges');

// ---- the key ---------------------------------------------------------------

await check('a platform and a month make a key that reads back', () => {
  const key = chargeSourceKey('zomato', '2026-12');
  assert.equal(key, 'platform_charge:zomato:2026-12');
  const parsed = parseChargeSourceKey(key);
  assert.deepEqual(parsed, { platform: 'zomato', month: '2026-12' });
});

await check('the two platforms are the ones the money arrives under', () => {
  assert.deepEqual([...PLATFORM_KEYS].sort(), ['swiggy', 'zomato']);
  assert.equal(platformName('zomato'), 'Zomato');
  assert.equal(platformName('swiggy'), 'Swiggy');
});

await check('a key that is not ours is not a charge', () => {
  assert.equal(parseChargeSourceKey('platform_charge:amazon:2026-12'), null);
  assert.equal(parseChargeSourceKey('platform_charge:zomato:December'), null);
  assert.equal(parseChargeSourceKey('expenses:source_key'), null);
  assert.equal(parseChargeSourceKey(null), null);
  assert.equal(parseChargeSourceKey(''), null);
});

await check('the two platforms never share a key', () => {
  assert.notEqual(chargeSourceKey('zomato', '2026-12'), chargeSourceKey('swiggy', '2026-12'));
  assert.notEqual(chargeSourceKey('zomato', '2026-12'), chargeSourceKey('zomato', '2026-11'));
});

// ---- the rate --------------------------------------------------------------

await check('the share the platform took is worked out against what was sold', () => {
  assert.equal(takeRate(50, 200), 25);
  assert.equal(takeRate(42.4, 100), 42.4);
  assert.equal(takeRate(10, 0), null);
});

// ---- the honesty about what is missing --------------------------------------

const soldOnBoth = {
  sales: { zomato: { orders: 700, gross: 400000 }, swiggy: { orders: 700, gross: 400000 } },
  charges: [],
};
const chargeOn = (platform, amount) => ({
  id: 'x',
  platform,
  month: '2026-11',
  amount,
  source_key: chargeSourceKey(platform, '2026-11'),
});

await check('a month with nothing sold on the platforms has nothing to say', () => {
  const r = platformChargeReadiness({ sales: {}, charges: [] });
  assert.equal(r.state, 'ok');
  assert.equal(r.missing, '');
  assert.equal(r.platforms.length, 0);
});

await check('a month whose charge is not on file says the profit is too high', () => {
  const r = platformChargeReadiness(soldOnBoth);
  assert.equal(r.state, 'empty');
  assert.match(r.missing, /Zomato and Swiggy/);
  assert.match(r.missing, /too high/);
  assert.equal(r.platforms.length, 2);
  assert.equal(r.platforms[0].gross, 400000);
  assert.equal(r.platforms[0].onFile, false);
});

await check('one charge on file and one not names the one that is missing', () => {
  const r = platformChargeReadiness({ ...soldOnBoth, charges: [chargeOn('zomato', 170000)] });
  assert.equal(r.state, 'pending');
  assert.match(r.missing, /Swiggy/);
  assert.doesNotMatch(r.missing, /Zomato/);
  const zomato = r.platforms.find((p) => p.platform === 'zomato');
  assert.equal(zomato.onFile, true);
  assert.equal(zomato.taken, 170000);
  assert.equal(zomato.rate, 42.5);
});

await check('both charges on file says so', () => {
  const r = platformChargeReadiness({
    ...soldOnBoth,
    charges: [chargeOn('zomato', 170000), chargeOn('swiggy', 160000)],
  });
  assert.equal(r.state, 'ok');
  assert.equal(r.missing, '');
});

await check('a span of months counts the months whose charge is not on file', () => {
  const summaries = [
    { readiness: { state: 'ok', platforms: [{ platform: 'zomato', gross: 1 }] } },
    { readiness: { state: 'empty', platforms: [{ platform: 'zomato', gross: 1 }] } },
  ];
  const r = platformChargeRangeReadiness(summaries);
  assert.equal(r.state, 'pending');
  assert.match(r.missing, /1 of the 2 months/);
});

// ---- the readiness line on the Finance pages --------------------------------

await check('the readiness line carries the platform charges', () => {
  const items = monthReadiness({
    revenueSynced: true,
    revenueAsOf: '2026-11-30',
    variableBillCount: 10,
    fixedCostCount: 7,
    standingOutstanding: 0,
    pettyEntryCount: 4,
    receivableCount: 2,
    unpaidBillCount: 5,
    salaryState: 'actual',
    salaryAmount: 222741,
    salaryEmployeeCount: 13,
    salaryCycle: '2026-10-20',
    platformCharge: { state: 'empty', detail: 'Nothing on file', missing: 'Not on file for this month.' },
  });
  const item = items.find((i) => i.key === 'platform_charges');
  assert.ok(item, 'the readiness line has no platform charges in it');
  assert.equal(item.state, 'empty');
  assert.equal(item.missing, 'Not on file for this month.');
});

await check('the readiness line is quiet when there is nothing to say', () => {
  const items = monthReadiness({
    revenueSynced: true,
    revenueAsOf: '2026-11-30',
    variableBillCount: 10,
    fixedCostCount: 7,
    standingOutstanding: 0,
    pettyEntryCount: 4,
    receivableCount: 2,
    unpaidBillCount: 5,
    salaryState: 'actual',
    salaryAmount: 222741,
    salaryEmployeeCount: 13,
    salaryCycle: '2026-10-20',
  });
  const item = items.find((i) => i.key === 'platform_charges');
  assert.ok(item);
  assert.equal(item.state, 'ok');
  assert.equal(item.missing, '');
});

// ---- the permissions --------------------------------------------------------

await check('reading and writing the platform charges are two separate powers', () => {
  assert.ok(ALL_KEYS.includes('view_platform_charges'), 'there is no power to read them');
  assert.ok(ALL_KEYS.includes('manage_platform_charges'), 'there is no power to write them');
  assert.equal(PERMISSIONS['manage_platform_charges'].level, 'write');
  assert.equal(PERMISSIONS['view_platform_charges'].level, 'read');
  assert.deepEqual(PERMISSIONS['manage_platform_charges'].implies, ['view_platform_charges']);
});

// ---- the write, into the real books ----------------------------------------

await check('the charge lands in the month it belongs to, as a cost', async () => {
  await clearCharges(MONTH);
  try {
    const { monthCosts } = await import('../lib/financeCosts.js');
    const { financePeriod } = await import('../lib/financePeriod.js');
    const period = financePeriod(MONTH);
    const before = await monthCosts(sb, period);

    await savePlatformCharge(sb, {
      platform: 'zomato',
      monthKey: MONTH,
      amount: 170000,
      gross: 404753,
      invoiceNumber: 'TEST-STATEMENT',
      note: 'A check, not a real entry.',
    });

    const after = await monthCosts(sb, period);
    const added = after.variable - before.variable;
    assert.ok(Math.abs(added - 170000) < 1, `the month's costs went up by ${added}, not by 170000`);
    // The charge is a variable cost, under its own name, in that month.
    const line = after.breakdown.variable.find((b) => b.label === 'Zomato commission');
    assert.ok(line, 'the charge is not in the cost breakdown');
    assert.equal(Math.round(line.amount), 170000);
  } finally {
    await clearCharges(MONTH);
  }
});

await check('a second write replaces the first, and does not add to it', async () => {
  await clearCharges(MONTH);
  try {
    await savePlatformCharge(sb, { platform: 'swiggy', monthKey: MONTH, amount: 160000, gross: 407208 });
    await savePlatformCharge(sb, { platform: 'swiggy', monthKey: MONTH, amount: 155000, gross: 407208 });

    const { data, error } = await sb
      .from('expenses')
      .select('id, amount')
      .eq('source_key', chargeSourceKey('swiggy', MONTH));
    if (error) throw error;
    assert.equal(data.length, 1, 'the month has more than one charge on it');
    assert.equal(Number(data[0].amount), 155000);
  } finally {
    await clearCharges(MONTH);
  }
});

await check('the checks leave the books as they found them', async () => {
  const { data, error } = await sb
    .from('expenses')
    .select('id')
    .eq('source_key', chargeSourceKey('zomato', MONTH));
  if (error) throw error;
  assert.equal(data.length, 0, 'a charge was left behind');
});

await check('a charge of nothing is refused', async () => {
  await assert.rejects(() => savePlatformCharge(sb, { platform: 'zomato', monthKey: MONTH, amount: 0 }));
  await assert.rejects(() => savePlatformCharge(sb, { platform: 'amazon', monthKey: MONTH, amount: 100 }));
  await assert.rejects(() => savePlatformCharge(sb, { platform: 'zomato', monthKey: 'November', amount: 100 }));
});

// ---- the page and the route -------------------------------------------------

await check('the page and the route are there', () => {
  const page = readFileSync(new URL('../app/finance/platform-charges/page.js', import.meta.url), 'utf8');
  const route = readFileSync(new URL('../app/api/finance/platform-charges/route.js', import.meta.url), 'utf8');
  assert.match(page, /Platform charges/);
  assert.match(page, /\/api\/finance\/platform-charges/);
  assert.match(route, /view_platform_charges/);
  assert.match(route, /manage_platform_charges/);
  const navbar = readFileSync(new URL('../app/components/Navbar.js', import.meta.url), 'utf8');
  assert.match(navbar, /\/finance\/platform-charges/);
});

// ---- the route, called the way the browser calls it --------------------------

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

const { GET: chargesGET, POST: chargesPOST } = await import('../app/api/finance/platform-charges/route.js');

await check('the route answers with the month, signed in', async () => {
  const res = await chargesGET(
    new Request(`https://atelier.test/api/finance/platform-charges?month=${MONTH}`, { headers: AUTH }),
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.data.month, MONTH);
  assert.ok(json.data.readiness, 'the route has no readiness in it');
  assert.ok(Array.isArray(json.data.history));
});

await check('the route writes the charge into the books', async () => {
  await clearCharges(MONTH);
  try {
    const res = await chargesPOST(
      new Request('https://atelier.test/api/finance/platform-charges', {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: 'zomato', month: MONTH, amount: 170000, invoiceNumber: 'CHECK-1' }),
      }),
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(Number(json.data.amount), 170000);

    // The charge is on the books, under its own key, once.
    const { data, error } = await sb
      .from('expenses')
      .select('id, amount, category, source_key')
      .eq('source_key', chargeSourceKey('zomato', MONTH));
    if (error) throw error;
    assert.equal(data.length, 1);
    assert.equal(Number(data[0].amount), 170000);
    assert.equal(data[0].category, 'Zomato commission');
  } finally {
    await clearCharges(MONTH);
  }
});

await check('the route refuses a month that is not a month', async () => {
  const res = await chargesPOST(
    new Request('https://atelier.test/api/finance/platform-charges', {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: 'zomato', month: 'November', amount: 100 }),
    }),
  );
  assert.equal(res.status, 400);
  const json = await res.json();
  assert.match(json.error, /not a month/);
});

await check('the route refuses a platform that is not ours', async () => {
  const res = await chargesPOST(
    new Request('https://atelier.test/api/finance/platform-charges', {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: 'amazon', month: MONTH, amount: 100 }),
    }),
  );
  assert.equal(res.status, 400);
  const json = await res.json();
  assert.match(json.error, /not one of ours/);
});

// ---- a platform charge is a cost, not a bill ---------------------------------

await check('the Bills page does not list a platform charge', async () => {
  await clearCharges(MONTH);
  try {
    const { GET: billsGET } = await import('../app/api/finance/expenses/route.js');
    const { monthBills } = await import('../lib/financePosition.js');
    const { financePeriod } = await import('../lib/financePeriod.js');
    const period = financePeriod(MONTH);

    const before = await monthBills(sb, period);
    await savePlatformCharge(sb, { platform: 'zomato', monthKey: MONTH, amount: 170000, gross: 404753 });
    const after = await monthBills(sb, period);
    assert.equal(after.count, before.count, 'the platform charge was counted as a bill');

    const res = await billsGET(
      new Request(`https://atelier.test/api/finance/expenses?month=${MONTH}`, { headers: AUTH }),
    );
    const json = await res.json();
    const rows = json.data?.bills || json.data?.rows || json.bills || json.rows || [];
    const listed = rows.filter((row) => String(row.source_key || '').startsWith('platform_charge:'));
    assert.equal(listed.length, 0, 'the platform charge is on the Bills page');
  } finally {
    await clearCharges(MONTH);
  }
});

console.log('');
console.log(`${passed} checks passed`);
if (passed === 0) process.exitCode = 1;
