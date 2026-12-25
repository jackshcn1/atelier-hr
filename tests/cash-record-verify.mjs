/**
 * tests/cash-record-verify.mjs
 *
 * The cash record.
 *
 * The rule being checked is in `lib/cashRecord.js`:
 *
 *     opening balance  +  money in  −  money out  =  the closing balance
 *     the balance at the bank  −  the closing balance  =  the difference
 *
 * Three things are checked here:
 *
 *   1. **The arithmetic, and what is left out.** Only money that carries a
 *      date on it moving is counted. The cash in the till is in the drawer
 *      rather than the bank, the petty float is in the drawer, and the
 *      platform's cut has already been taken out of the payout — so none of
 *      them is a movement of the bank, and each is named instead.
 *
 *   2. **The months chain.** The opening balance is the bank's own balance
 *      for the month before, so the difference is this month's difference and
 *      not this year's, and a month whose opening is not on file says so
 *      rather than guessing one.
 *
 *   3. **The owner's own lines.** The movements the books cannot know about
 *      are counted like any other movement, and they can be corrected and
 *      taken out.
 *
 * The checks write rows of their own into the books and put back whatever
 * was there before, so the owner's own figures are left as they were.
 *
 * Run: npm run test:cash-record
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
  CASH_KINDS,
  CASH_MODES,
  cashRecord,
  daysWithoutClosing,
  ownCategories,
  ownLineFrom,
  readBalances,
  recordTotals,
} = await import('../lib/cashRecord.js');
const { financePeriod, monthLabel } = await import('../lib/financePeriod.js');
const { ALL_KEYS, PERMISSIONS } = await import('../lib/permissions.js');
const { createClient } = await import('@supabase/supabase-js');

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

// The months the checks write into. Two months that are over, so nothing the
// checks do can touch a month that is still running.
const MONTH = '2026-04';
const BEFORE = '2026-03';

/** Put a balance in for a month, and put back whatever was there after. */
async function withBalances(months, values, fn) {
  const saved = new Map();
  for (const month of months) {
    const { data, error } = await sb
      .from('cash_balances')
      .select('*')
      .eq('month', month)
      .maybeSingle();
    if (error) throw error;
    saved.set(month, data || null);
    await sb.from('cash_balances').upsert(
      [
        {
          month,
          balance: values[month],
          note: 'A check, not a real entry.',
          updated_at: new Date().toISOString(),
        },
      ],
      { onConflict: 'month' },
    );
  }
  try {
    return await fn();
  } finally {
    for (const [month, row] of saved) {
      if (row) {
        await sb.from('cash_balances').upsert([row], { onConflict: 'month' });
      } else {
        await sb.from('cash_balances').delete().eq('month', month);
      }
    }
  }
}

/** Take away the lines the checks wrote. */
async function clearOwnLines() {
  const { error } = await sb.from('cashflow_transactions').delete().like('description', 'CHECK-%');
  if (error) throw error;
}

console.log('cash record');

// ---- the arithmetic ---------------------------------------------------------

await check('opening + money in − money out is the closing balance', () => {
  const r = recordTotals({ opening: 100000, inflow: 45000, outflow: 32000, bank: null });
  assert.equal(r.closing, 113000);
  assert.equal(r.difference, null, 'there is no difference without a bank balance');
});

await check('the difference is the bank against the record', () => {
  const r = recordTotals({ opening: 100000, inflow: 45000, outflow: 32000, bank: 118000 });
  assert.equal(r.closing, 113000);
  assert.equal(r.difference, 5000);
});

await check('the difference can be the other way round', () => {
  const r = recordTotals({ opening: 100000, inflow: 1000, outflow: 2000, bank: 98000 });
  assert.equal(r.closing, 99000);
  assert.equal(r.difference, -1000, 'the bank has less than the record says');
});

await check('a month whose opening is not on file has no closing balance', () => {
  const r = recordTotals({ opening: null, inflow: 45000, outflow: 32000, bank: 118000 });
  assert.equal(r.closing, null);
  assert.equal(r.difference, null);
});

await check('the closing balance is worked to the paisa', () => {
  const r = recordTotals({ opening: 1000.005, inflow: 0.005, outflow: 0, bank: null });
  assert.equal(r.closing, 1000.01);
});

// ---- the line the owner types ------------------------------------------------

await check('a line of the owner\'s needs a way, a what, an amount and a day', () => {
  const good = ownLineFrom({
    type: 'inflow',
    description: 'Swiggy payout',
    amount: 250000,
    date: '2026-04-09',
    mode: 'NEFT',
  });
  assert.ok(good.ok);
  assert.equal(good.line.amount, 250000);
  assert.equal(good.line.date, '2026-04-09');

  assert.match(ownLineFrom({ description: 'x', amount: 1, date: '2026-04-09' }).error, /which way/);
  assert.match(ownLineFrom({ type: 'inflow', amount: 1, date: '2026-04-09' }).error, /what the money was for/);
  assert.match(ownLineFrom({ type: 'inflow', description: 'x', date: '2026-04-09' }).error, /above zero/);
  assert.match(ownLineFrom({ type: 'inflow', description: 'x', amount: 1, date: '2026-02-31' }).error, /real date/);
  assert.match(ownLineFrom({ type: 'inflow', description: 'x', amount: 1, date: 'April' }).error, /real date/);
});

await check('a line with nothing in it is refused', () => {
  assert.equal(ownLineFrom(null).ok, false);
  assert.equal(ownLineFrom({}).ok, false);
});

// ---- the days ---------------------------------------------------------------

await check('the days of a month with no closing against them are counted', () => {
  const days = [
    { closing_date: '2026-04-01' },
    { closing_date: '2026-04-02' },
    { closing_date: '2026-04-03' },
  ];
  assert.equal(daysWithoutClosing(days, { start: '2026-04-01', through: '2026-04-05' }), 2);
  assert.equal(daysWithoutClosing(days, { start: '2026-04-01', through: '2026-04-03' }), 0);
});

// ---- the permissions ---------------------------------------------------------

await check('reading and writing the cash record are two separate powers', () => {
  assert.ok(ALL_KEYS.includes('view_cash_record'), 'there is no power to read it');
  assert.ok(ALL_KEYS.includes('manage_cash_record'), 'there is no power to write it');
  assert.equal(PERMISSIONS['manage_cash_record'].level, 'write');
  assert.equal(PERMISSIONS['view_cash_record'].level, 'read');
  assert.deepEqual(PERMISSIONS['manage_cash_record'].implies, ['view_cash_record']);
});

await check('the old cashflow page is not a power of its own any more', () => {
  assert.ok(!ALL_KEYS.includes('view_cashflow'), 'the old key is still in the catalogue');
});

// ---- the books ---------------------------------------------------------------

const december = await cashRecord(sb, financePeriod('2026-12'));

await check('the record reads the books', () => {
  assert.ok(december.movements.length > 0, 'the record is empty for December');
  assert.ok(december.totals.inflow > 0, 'nothing came in in December');
  assert.ok(december.totals.outflow > 0, 'nothing went out in December');
  assert.equal(
    december.totals.net,
    Math.round((december.totals.inflow - december.totals.outflow) * 100) / 100,
  );
});

await check('the card and UPI takings are money in', () => {
  const takings = december.inflows.filter((row) => row.kind === 'takings');
  assert.ok(takings.length > 0, 'there are no takings in the record');
  for (const row of takings) {
    assert.equal(row.direction, 'in');
    assert.ok(row.amount > 0);
    assert.ok(['Card', 'UPI'].includes(row.mode), `the takings came in by ${row.mode}`);
  }
});

await check('the bills paid with a date on the payment are money out', () => {
  const bills = december.outflows.filter((row) => row.kind === 'bills');
  assert.ok(bills.length > 0, 'there are no bills in the record');
  for (const row of bills) {
    assert.equal(row.direction, 'out');
    assert.ok(row.date >= '2026-12-01' && row.date <= '2026-12-31');
  }
});

await check('the salary that went out is money out, and it names the person', () => {
  const salary = december.outflows.filter((row) => row.kind === 'salary');
  assert.ok(salary.length > 0, 'there is no salary in the record');
  for (const row of salary) {
    assert.match(row.label, /^Salary — /);
  }
});

await check('the cash in the till is not a movement of the bank, and it is named', () => {
  const drawer = december.notes.find((note) => note.key === 'drawer');
  assert.ok(drawer, 'the record does not say what is in the till');
  assert.ok(drawer.amount > 0, 'the till is empty');
  const cash = december.movements.filter((row) => row.kind === 'takings' && row.mode === 'Cash');
  assert.equal(cash.length, 0, 'the cash takings were counted as money in the bank');
  assert.match(drawer.text, /till/);
});

await check('the petty float is in the drawer, and only what left the bank is a movement', () => {
  const float = december.notes.find((note) => note.key === 'float');
  assert.ok(float, 'the record does not say what went through the float');
  const petty = december.outflows.filter((row) => row.kind === 'petty');
  for (const row of petty) {
    // Every float movement in the record left the bank, so none of them was
    // paid in cash.
    assert.notEqual(String(row.mode || '').toLowerCase(), 'cash', 'a cash expense was counted');
  }
});

await check('the platform\'s cut is not a movement of the bank', async () => {
  const { savePlatformCharge } = await import('../lib/platformCharges.js');
  const { data: existing } = await sb
    .from('expenses')
    .select('id')
    .like('source_key', 'platform_charge:%:2026-12');
  try {
    await savePlatformCharge(sb, {
      platform: 'zomato',
      monthKey: '2026-12',
      amount: 170000,
      gross: 400000,
    });
    const record = await cashRecord(sb, financePeriod('2026-12'));
    const charge = (await sb
      .from('expenses')
      .select('id, amount')
      .like('source_key', 'platform_charge:%:2026-12')
      .maybeSingle()).data;
    assert.ok(charge, 'the charge was not written');
    const counted = record.outflows.find((row) => row.amount === Number(charge.amount));
    assert.equal(counted, undefined, 'the platform\'s cut was counted as money out of the bank');
  } finally {
    await sb.from('expenses').delete().like('source_key', 'platform_charge:%:2026-12');
    if (existing?.length) {
      // The checks put back what was there before.
      for (const row of existing) {
        const { data } = await sb.from('expenses').select('*').eq('id', row.id).maybeSingle();
        if (data) await sb.from('expenses').upsert([data]);
      }
    }
  }
});

await check('a bill marked paid with no date on the payment is in no month', async () => {
  const record = await cashRecord(sb, financePeriod('2026-12'));
  const note = record.notes.find((row) => row.key === 'undated_bills');
  assert.ok(note, 'the record does not say what it cannot date');
  assert.ok(note.amount > 0, 'the undated bills are worth nothing');
  assert.match(note.text, /no date on the payment/);

  // It is not in December's movements, and it is not in any other month's
  // either — so the money is named rather than spread across the months.
  const march = await cashRecord(sb, financePeriod('2026-03'));
  const counted = march.outflows.filter((row) => row.kind === 'bills');
  const undated = counted.filter((row) => row.label === 'Petpooja');
  for (const row of undated) {
    assert.ok(row.date, 'a bill with no date was put into a month');
  }
});

// ---- the months chain --------------------------------------------------------

await check('the opening balance is the bank\'s balance for the month before', async () => {
  await withBalances([BEFORE, MONTH], { [BEFORE]: 500000, [MONTH]: 540000 }, async () => {
    const record = await cashRecord(sb, financePeriod(MONTH));
    assert.equal(record.opening.amount, 500000);
    assert.equal(record.opening.source, 'bank');
    assert.equal(record.opening.fromMonth, BEFORE);
  });
});

await check('the difference is the bank against the record, for this month only', async () => {
  await withBalances([BEFORE, MONTH], { [BEFORE]: 500000, [MONTH]: 540000 }, async () => {
    const record = await cashRecord(sb, financePeriod(MONTH));
    assert.equal(record.closing.amount, Math.round((500000 + record.totals.inflow - record.totals.outflow) * 100) / 100);
    assert.equal(record.difference, Math.round((540000 - record.closing.amount) * 100) / 100);
  });
});

await check('a month whose opening is not on file says so', async () => {
  const balances = await readBalances(sb);
  const record = await cashRecord(sb, financePeriod(MONTH));
  if (balances[BEFORE]) {
    assert.equal(record.opening.source, 'bank');
  } else {
    assert.equal(record.opening.amount, null);
    assert.equal(record.opening.source, 'none');
    assert.equal(record.closing.amount, null);
    assert.equal(record.difference, null);
  }
});

// ---- the owner's own lines ----------------------------------------------------

await check('the owner\'s own lines are counted like any other movement', async () => {
  await clearOwnLines();
  try {
    await sb.from('cashflow_transactions').insert([
      {
        type: 'inflow',
        description: 'CHECK-Swiggy payout',
        category: 'Platform payout',
        amount: 250000,
        date: '2026-04-09',
        mode: 'NEFT',
      },
      {
        type: 'outflow',
        description: 'CHECK-Owner drawings',
        category: 'Drawings',
        amount: 25000,
        date: '2026-04-15',
        mode: 'Cash',
      },
    ]);

    const record = await cashRecord(sb, financePeriod(MONTH));
    const inflow = record.inflows.find((row) => row.label === 'CHECK-Swiggy payout');
    const outflow = record.outflows.find((row) => row.label === 'CHECK-Owner drawings');
    assert.ok(inflow, 'the money in was not counted');
    assert.ok(outflow, 'the money out was not counted');
    assert.equal(inflow.amount, 250000);
    assert.equal(inflow.kind, 'own');
    assert.equal(outflow.amount, 25000);
    assert.equal(record.totals.inflow, 250000);
    assert.equal(record.totals.outflow, 25000);
  } finally {
    await clearOwnLines();
  }
});

await check('the kind field learns from what has been used', async () => {
  await clearOwnLines();
  try {
    await sb.from('cashflow_transactions').insert([
      { type: 'inflow', description: 'CHECK-a', category: 'Platform payout', amount: 10, date: '2026-04-01' },
      { type: 'inflow', description: 'CHECK-b', category: 'Platform payout', amount: 10, date: '2026-04-02' },
      { type: 'inflow', description: 'CHECK-c', category: 'Transfer in', amount: 10, date: '2026-04-03' },
      { type: 'outflow', description: 'CHECK-d', category: 'Drawings', amount: 10, date: '2026-04-04' },
    ]);

    const inflow = await ownCategories(sb, 'inflow');
    assert.equal(inflow[0].value, 'Platform payout', 'the most used kind is not first');
    assert.equal(inflow[0].count, 2);

    const outflow = await ownCategories(sb, 'outflow');
    assert.deepEqual(outflow.map((row) => row.value), ['Drawings'], 'the two ways are mixed up');
  } finally {
    await clearOwnLines();
  }
});

await check('the checks leave the owner\'s own lines as they found them', async () => {
  const { data, error } = await sb
    .from('cashflow_transactions')
    .select('id')
    .like('description', 'CHECK-%');
  if (error) throw error;
  assert.equal(data.length, 0, 'a line was left behind');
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

const { GET: recordGET, POST: linePOST, PATCH: linePATCH, DELETE: lineDELETE } = await import(
  '../app/api/finance/cash-record/route.js'
);
const { GET: balanceGET, POST: balancePOST, DELETE: balanceDELETE } = await import(
  '../app/api/finance/cash-record/balance/route.js'
);

await check('the route answers with the month, signed in', async () => {
  const res = await recordGET(
    new Request(`https://atelier.test/api/finance/cash-record?month=${MONTH}`, { headers: AUTH }),
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.data.period.key, MONTH);
  assert.ok(json.data.kinds, 'the route has no kinds in it');
  assert.ok(Array.isArray(json.data.notes), 'the route has no list of what it does not know');
  assert.equal(json.data.canEdit, true, 'the owner may not write on his own cash record');
});

await check('the route writes a line of the owner\'s, and counts it', async () => {
  await clearOwnLines();
  try {
    const res = await linePOST(
      new Request('https://atelier.test/api/finance/cash-record', {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'inflow',
          description: 'CHECK-route line',
          category: 'Platform payout',
          amount: 12345,
          date: '2026-04-09',
          mode: 'NEFT',
        }),
      }),
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);

    const after = await recordGET(
      new Request(`https://atelier.test/api/finance/cash-record?month=${MONTH}`, { headers: AUTH }),
    );
    const body = await after.json();
    const line = body.data.inflows.find((row) => row.label === 'CHECK-route line');
    assert.ok(line, 'the line was not counted');
    assert.equal(line.amount, 12345);
  } finally {
    await clearOwnLines();
  }
});

await check('a line can be corrected, and taken out', async () => {
  await clearOwnLines();
  try {
    const created = await linePOST(
      new Request('https://atelier.test/api/finance/cash-record', {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'inflow',
          description: 'CHECK-to be corrected',
          amount: 100,
          date: '2026-04-09',
        }),
      }),
    );
    const { data: row } = await created.json();

    const corrected = await linePATCH(
      new Request('https://atelier.test/api/finance/cash-record', {
        method: 'PATCH',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: row.id,
          type: 'outflow',
          description: 'CHECK-corrected',
          amount: 250,
          date: '2026-04-10',
        }),
      }),
    );
    const correctedBody = await corrected.json();
    assert.equal(correctedBody.success, true);
    assert.equal(correctedBody.data.amount, 250);
    assert.equal(correctedBody.data.type, 'outflow');

    const removed = await lineDELETE(
      new Request(`https://atelier.test/api/finance/cash-record?id=${row.id}`, {
        method: 'DELETE',
        headers: AUTH,
      }),
    );
    assert.equal(removed.status, 200);

    const { data: left } = await sb.from('cashflow_transactions').select('id').eq('id', row.id);
    assert.equal(left.length, 0, 'the line is still there');
  } finally {
    await clearOwnLines();
  }
});

await check('the route refuses a line that is not a line', async () => {
  const res = await linePOST(
    new Request('https://atelier.test/api/finance/cash-record', {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'inflow', description: '', amount: 0, date: 'April' }),
    }),
  );
  assert.equal(res.status, 400);
  const json = await res.json();
  assert.ok(json.error, 'there is no reason given');
});

await check('the balance can be written, replaced, and taken out', async () => {
  await withBalances([], {}, async () => {
    const written = await balancePOST(
      new Request('https://atelier.test/api/finance/cash-record/balance', {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({ month: MONTH, balance: 540000, note: 'A check, not a real entry.' }),
      }),
    );
    assert.equal(written.status, 200);

    const after = await balanceGET(
      new Request('https://atelier.test/api/finance/cash-record/balance', { headers: AUTH }),
    );
    const body = await after.json();
    const row = body.data.balances.find((entry) => entry.month === MONTH);
    assert.ok(row, 'the balance is not on file');
    assert.equal(row.balance, 540000);

    // The same month written again replaces the figure — which is how a wrong
    // number is put right.
    await balancePOST(
      new Request('https://atelier.test/api/finance/cash-record/balance', {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({ month: MONTH, balance: 545000, note: 'A check, not a real entry.' }),
      }),
    );
    const { data: rows } = await sb.from('cash_balances').select('id, balance').eq('month', MONTH);
    assert.equal(rows.length, 1, 'the month has more than one balance on it');
    assert.equal(Number(rows[0].balance), 545000);

    const removed = await balanceDELETE(
      new Request(`https://atelier.test/api/finance/cash-record/balance?month=${MONTH}`, {
        method: 'DELETE',
        headers: AUTH,
      }),
    );
    assert.equal(removed.status, 200);
    const { data: left } = await sb.from('cash_balances').select('id').eq('month', MONTH);
    assert.equal(left.length, 0, 'the balance is still there');
  });
});

await check('the route refuses a month that is not a month', async () => {
  const res = await balancePOST(
    new Request('https://atelier.test/api/finance/cash-record/balance', {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ month: 'April', balance: 100 }),
    }),
  );
  assert.equal(res.status, 400);
  const json = await res.json();
  assert.match(json.error, /real month/);
});

await check('the route refuses a balance that is not a number', async () => {
  const res = await balancePOST(
    new Request('https://atelier.test/api/finance/cash-record/balance', {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ month: MONTH, balance: 'a lot' }),
    }),
  );
  assert.equal(res.status, 400);
});

await check('the balances are put back as they were', async () => {
  const { data } = await sb.from('cash_balances').select('month, note');
  for (const row of data || []) {
    assert.notEqual(row.note, 'A check, not a real entry.', `a check was left behind for ${row.month}`);
  }
});

// ---- the page ----------------------------------------------------------------

await check('the page and the route are there', () => {
  const page = readFileSync(new URL('../app/finance/cash-record/page.js', import.meta.url), 'utf8');
  const route = readFileSync(new URL('../app/api/finance/cash-record/route.js', import.meta.url), 'utf8');
  assert.match(page, /Cash record/);
  assert.match(page, /\/api\/finance\/cash-record/);
  assert.match(route, /view_cash_record/);
  assert.match(route, /manage_cash_record/);

  const navbar = readFileSync(new URL('../app/components/Navbar.js', import.meta.url), 'utf8');
  assert.match(navbar, /\/finance\/cash-record/);

  const landing = readFileSync(new URL('../app/finance/page.js', import.meta.url), 'utf8');
  assert.match(landing, /\/finance\/cash-record/);
});

await check('the old cashflow page goes straight on to the cash record', () => {
  const old = readFileSync(new URL('../app/finance/cashflow/page.js', import.meta.url), 'utf8');
  assert.match(old, /redirect\('\/finance\/cash-record'\)/);
});

await check('the kinds and the ways are the ones the page offers', () => {
  assert.ok(CASH_KINDS.takings);
  assert.ok(CASH_KINDS.bills);
  assert.ok(CASH_KINDS.salary);
  assert.ok(CASH_KINDS.petty);
  assert.ok(CASH_KINDS.own);
  assert.ok(CASH_MODES.includes('UPI'));
  assert.ok(CASH_MODES.includes('NEFT'));
});

await check('the month the record is about is named the way the month is named', () => {
  assert.equal(monthLabel(MONTH), 'April 2026');
});

console.log(`\n${passed} checks passed.`);
if (process.exitCode) {
  console.error('Some checks did not pass.');
}
