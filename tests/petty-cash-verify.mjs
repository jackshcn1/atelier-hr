/**
 * tests/petty-cash-verify.mjs
 *
 * The petty cash float, and the voucher book that goes with it.
 *
 * Two things are checked here:
 *
 *   1. **The voucher number.** EXP0001 for an expense, CAS0001 for a cash
 *      entry. The number is taken by the database, so two people saving at the
 *      same moment cannot end up with the same voucher — and a number that was
 *      taken but never used is given back, so the book has no gap in it.
 *
 *   2. **The receipt.** A petty entry can carry the bill it is for. The link
 *      to it is only ever kept when it is a proper link.
 *
 * The checks write rows of their own into the real float and take them away
 * again, and they give back the voucher numbers they used — so the owner's
 * first real expense is still EXP0001.
 *
 * Run: npm run test:petty-cash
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

const { POST: pettyPOST, GET: pettyGET } = await import('../app/api/finance/petty-cash/route.js');
const { pettyVoucherNumber } = await import('../lib/pettyCash.js');
const { createClient } = await import('@supabase/supabase-js');

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

// Who is asking. The session is minted with the service key — no password, no
// email, no new account — on a client of its own, so the service key stays
// the service key.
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

const post = (body) =>
  new Request('https://atelier.test/api/finance/petty-cash', {
    method: 'POST',
    headers: { ...AUTH, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const get = () =>
  new Request('https://atelier.test/api/finance/petty-cash', { headers: AUTH });
const json = async (res) => ({ status: res.status, body: await res.json() });

// The rows this file leaves behind are marked with a name of its own, so a run
// that is killed before it reaches its clean-up can pick them up again.
const FIXTURE_VENDOR = 'Verify Petty Cash';
const FIXTURE_REFERENCE = 'PETTY-CHECK-%';
await sb.from('petty_cash_ledger').delete().ilike('vendor_name', `${FIXTURE_VENDOR}%`);
await sb.from('petty_cash_ledger').delete().ilike('reference', FIXTURE_REFERENCE);

console.log('petty cash');

// ---- The number, on its own ----------------------------------------------

await check('an expense is EXP0001 and a cash entry is CAS0001', () => {
  assert.equal(pettyVoucherNumber('expense', 1), 'EXP0001');
  assert.equal(pettyVoucherNumber('deposit', 1), 'CAS0001');
});

await check('the numbers are padded to four digits', () => {
  assert.equal(pettyVoucherNumber('expense', 42), 'EXP0042');
  assert.equal(pettyVoucherNumber('deposit', 7), 'CAS0007');
});

await check('past 9999 the number grows rather than starting again', () => {
  assert.equal(pettyVoucherNumber('expense', 9999), 'EXP9999');
  assert.equal(pettyVoucherNumber('expense', 10000), 'EXP10000');
});

// ---- The number, from the database ---------------------------------------

// Where the counters were before the run, so the run only gives back the
// numbers it took and never touches one that was handed out for real.
async function counters() {
  const { data, error } = await sb.rpc('exec_sql_select', {
    q: 'select kind, last_serial from public.petty_cash_counters order by kind',
  });
  if (error) throw new Error(error.message);
  const rows = data?.ok ? data.rows : [];
  return {
    expense: Number(rows.find((r) => r.kind === 'expense')?.last_serial || 0),
    deposit: Number(rows.find((r) => r.kind === 'deposit')?.last_serial || 0),
  };
}
const startCounters = await counters();

await check('the database hands a number out, and gives it back when nothing was written', async () => {
  const before = await counters();
  const { data: serial, error } = await sb.rpc('next_petty_voucher', { p_kind: 'expense' });
  if (error) throw new Error(error.message);
  const taken = Number(serial);

  const { data: released, error: relErr } = await sb.rpc('release_petty_voucher', {
    p_kind: 'expense',
    p_serial: taken,
  });
  if (relErr) throw new Error(relErr.message);
  if (released !== true) throw new Error('the number was not given back');

  const { data: again } = await sb.rpc('next_petty_voucher', { p_kind: 'expense' });
  if (Number(again) !== taken) {
    throw new Error(`the number came back as ${again}, expected ${taken}`);
  }
  await sb.rpc('release_petty_voucher', { p_kind: 'expense', p_serial: taken });

  const after = await counters();
  if (after.expense !== before.expense) {
    throw new Error(`the counter moved from ${before.expense} to ${after.expense}`);
  }
});

// ---- The route, against the real books -----------------------------------

const rowsMade = [];
const serialsTaken = [];

await check('an expense is given a voucher number, and a cash entry one of its own', async () => {
  const expense = await json(
    await pettyPOST(
      post({
        type: 'expense',
        amount: 123.45,
        date: '2026-12-10',
        vendor_name: FIXTURE_VENDOR,
        category: 'Other',
        payment_method: 'Cash',
        reference: 'PETTY-CHECK-EXPENSE',
      }),
    ),
  );
  if (expense.status !== 200) throw new Error(`status ${expense.status}: ${expense.body?.error}`);
  const voucher = expense.body?.data?.voucher_no;
  if (!voucher) throw new Error('the expense was given no voucher number');
  if (!/^EXP\d{4}$/.test(voucher)) throw new Error(`the voucher is ${voucher}, expected EXP0001`);
  rowsMade.push(expense.body.data.id);
  serialsTaken.push({ kind: 'expense', serial: Number(voucher.slice(3)) });

  const deposit = await json(
    await pettyPOST(
      post({
        type: 'deposit',
        amount: 500,
        date: '2026-12-10',
        description: 'Cash loaded into petty cash',
        payment_method: 'Bank withdrawal',
      }),
    ),
  );
  if (deposit.status !== 200) throw new Error(`status ${deposit.status}: ${deposit.body?.error}`);
  const cashVoucher = deposit.body?.data?.voucher_no;
  if (!cashVoucher) throw new Error('the cash entry was given no voucher number');
  if (!/^CAS\d{4}$/.test(cashVoucher)) throw new Error(`the voucher is ${cashVoucher}, expected CAS0001`);
  rowsMade.push(deposit.body.data.id);
  serialsTaken.push({ kind: 'deposit', serial: Number(cashVoucher.slice(3)) });
});

await check('two entries never carry the same voucher', async () => {
  const vouchers = [];
  for (const kind of ['expense', 'expense']) {
    const res = await json(
      await pettyPOST(
        post({
          type: kind,
          amount: 10,
          date: '2026-12-10',
          vendor_name: FIXTURE_VENDOR,
          category: 'Other',
          payment_method: 'Cash',
          reference: 'PETTY-CHECK-TWICE',
        }),
      ),
    );
    if (res.status !== 200) throw new Error(`status ${res.status}: ${res.body?.error}`);
    vouchers.push(res.body.data.voucher_no);
    rowsMade.push(res.body.data.id);
    serialsTaken.push({ kind: 'expense', serial: Number(res.body.data.voucher_no.slice(3)) });
  }
  if (vouchers[0] === vouchers[1]) throw new Error(`both entries carry ${vouchers[0]}`);
});

await check('the voucher is on the row in the books, and the ledger shows it', async () => {
  const ledger = await json(await pettyGET(get()));
  if (ledger.status !== 200) throw new Error(`status ${ledger.status}`);
  for (const row of ledger.body.data || []) {
    if (!row.voucher_no) throw new Error('a row in the ledger carries no voucher number');
    if (!/^(EXP|CAS)\d{4}$/.test(row.voucher_no)) {
      throw new Error(`the voucher ${row.voucher_no} is not one of ours`);
    }
  }
});

await check('a receipt that is not a document is turned away', async () => {
  const form = new FormData();
  form.append('type', 'expense');
  form.append('amount', '55');
  form.append('date', '2026-12-10');
  form.append('vendor_name', FIXTURE_VENDOR);
  form.append('category', 'Other');
  form.append('payment_method', 'Cash');
  form.append('reference', 'PETTY-CHECK-BADFILE');
  form.append('file', new File(['not a document'], 'note.txt', { type: 'text/plain' }));

  const res = await json(
    await pettyPOST(
      new Request('https://atelier.test/api/finance/petty-cash', {
        method: 'POST',
        headers: AUTH,
        body: form,
      }),
    ),
  );
  if (res.status !== 400) throw new Error(`status ${res.status}, expected 400`);
  if (!/PDF or a JPEG/.test(res.body?.error || '')) {
    throw new Error(`the refusal says "${res.body?.error}"`);
  }

  // Nothing was written, so nothing has to be cleaned up.
  const { data: left } = await sb
    .from('petty_cash_ledger')
    .select('id')
    .eq('reference', 'PETTY-CHECK-BADFILE');
  if ((left || []).length) throw new Error('the refused receipt was written down anyway');
});

await check('the link to a receipt is kept only when it is a proper link', async () => {
  const res = await json(
    await pettyPOST(
      post({
        type: 'expense',
        amount: 66,
        date: '2026-12-10',
        vendor_name: FIXTURE_VENDOR,
        category: 'Other',
        payment_method: 'Cash',
        reference: 'PETTY-CHECK-LINK',
        receipt_url: 'javascript:alert(1)',
      }),
    ),
  );
  if (res.status !== 200) throw new Error(`status ${res.status}: ${res.body?.error}`);
  if (res.body?.data?.receipt_url) {
    throw new Error(`the link was kept: ${res.body.data.receipt_url}`);
  }
  rowsMade.push(res.body.data.id);
  serialsTaken.push({ kind: 'expense', serial: Number(res.body.data.voucher_no.slice(3)) });
});

// ---- The clean-up --------------------------------------------------------
//
// The rows this run wrote are taken away, and the voucher numbers they used
// are given back, so the owner's own first expense is still EXP0001. The
// numbers are given back from the highest down, because a number can only be
// given back while it is still the latest one.

if (rowsMade.length) {
  await sb.from('petty_cash_ledger').delete().in('id', rowsMade);
}

serialsTaken.sort((a, b) => b.serial - a.serial);
for (const { kind, serial } of serialsTaken) {
  const before = await counters();
  const floor = kind === 'expense' ? startCounters.expense : startCounters.deposit;
  if (serial <= floor) continue;
  if (before[kind] !== serial) continue;
  await sb.rpc('release_petty_voucher', { p_kind: kind, p_serial: serial });
}

const endCounters = await counters();
if (endCounters.expense !== startCounters.expense || endCounters.deposit !== startCounters.deposit) {
  console.error(
    `  ! the counters were ${JSON.stringify(startCounters)} and are ${JSON.stringify(endCounters)} — ` +
      'the numbers this run used were not all given back.',
  );
}

console.log(`\n${passed} check(s) passed`);
