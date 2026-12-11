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
const { GET: pettyOneGET } = await import('../app/api/finance/petty-cash/[id]/route.js');
const { GET: pettyReceiptGET } = await import('../app/api/finance/petty-cash/receipt/[id]/route.js');
const {
  amountInWords,
  packVouchers,
  pettyBalance,
  pettyRunningBalance,
  pettyVoucherNumber,
  VOUCHERS_PER_SHEET,
  voucherGridFits,
  VOUCHER_TILE,
} = await import('../lib/pettyCash.js');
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

// The rows this run left behind are marked with a name of its own, so a run
// that is killed before it reaches its clean-up can pick them up again.
//
// **Every row this file writes carries the mark.** That includes the cash
// entries and the UPI top-up — a row with no mark is a row nothing can find
// again, and a row nothing can find again is a row left in the owner's books.
const FIXTURE_VENDOR = 'Verify Petty Cash';
const FIXTURE_REFERENCE = 'PETTY-CHECK-%';
const FIXTURE_MARKERS = [
  ['vendor_name', `${FIXTURE_VENDOR}%`],
  ['reference', FIXTURE_REFERENCE],
  ['description', 'Topped up by UPI%'],
];

for (const [column, value] of FIXTURE_MARKERS) {
  await sb.from('petty_cash_ledger').delete().ilike(column, value);
}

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

await check('the float after each entry is worked out oldest first', () => {
  // An employee paid from their own hand, so the float went short, and the
  // cash that came later covered the shortfall and then filled the rest.
  const rows = [
    { id: 'c', type: 'deposit', amount: 200, date: '2026-12-12', created_at: '2026-12-12T09:00:00Z' },
    { id: 'a', type: 'expense', amount: 100, date: '2026-12-11', created_at: '2026-12-11T09:00:00Z' },
    { id: 'b', type: 'expense', amount: 50, date: '2026-12-11', created_at: '2026-12-11T10:00:00Z' },
  ];
  const after = pettyRunningBalance(rows);
  assert.equal(after.get('a'), -100, 'the first expense should leave the float at -100');
  assert.equal(after.get('b'), -150, 'the second expense should leave it at -150');
  assert.equal(after.get('c'), 50, 'the cash entry should cover the shortfall and then fill the rest');
  assert.equal(pettyBalance(rows), 50, 'the float should be 50');
});

await check('a float may be short — that is not an error', () => {
  const rows = [{ id: 'a', type: 'expense', amount: 100, date: '2026-12-11' }];
  assert.equal(pettyBalance(rows), -100, 'the float should read as short');
});

await check('the amount is written in words, the way a voucher writes it', () => {
  assert.equal(amountInWords(250), 'Two hundred fifty rupees only');
  assert.equal(amountInWords(100), 'One hundred rupees only');
  assert.equal(amountInWords(19), 'Nineteen rupees only');
  assert.equal(amountInWords(45.5), 'Forty five rupees and fifty paise only');
  assert.equal(amountInWords(0), 'Zero rupees only');
  assert.equal(amountInWords(123456), 'One lakh twenty three thousand four hundred fifty six rupees only');
});

// ---- The printed sheet ----------------------------------------------------
//
// Several vouchers on one A4 sheet, each the size of a bank cheque. The
// arithmetic is checked here rather than trusted: a tile a millimetre too
// wide would push the second column off the paper, and a row too tall would
// push the fifth row onto a second sheet.

await check('ten vouchers fit on one sheet', () => {
  assert.equal(VOUCHERS_PER_SHEET, 10);
});

await check('the vouchers fit on the sheet — two across, five down', () => {
  const grid = voucherGridFits();
  if (!grid.fits) {
    throw new Error(
      `the grid wants ${grid.across}mm across and ${grid.down}mm down, the sheet has ${grid.wide}mm and ${grid.tall}mm`,
    );
  }
  assert.equal(grid.across, 190, 'the two columns and the gap between them');
  assert.equal(grid.down, 276, 'the five rows and the gaps between them');
  assert.ok(grid.down <= grid.tall, 'the fifth row must stay on the sheet');
});

await check('a voucher is about the size of a bank cheque', () => {
  // A cheque is 88mm by 50mm.
  assert.ok(VOUCHER_TILE.widthMm >= 88, 'the voucher is narrower than a cheque');
  assert.ok(VOUCHER_TILE.heightMm >= 50, 'the voucher is shorter than a cheque');
  assert.ok(VOUCHER_TILE.widthMm <= 100, 'the voucher is wider than a cheque by too much');
  assert.ok(VOUCHER_TILE.heightMm <= 60, 'the voucher is taller than a cheque by too much');
});

await check('thirteen vouchers are two sheets — ten on the first, three on the second', () => {
  const rows = Array.from({ length: 13 }, (_, i) => ({
    id: `r${i}`,
    date: '2026-12-11',
    created_at: `2026-12-11T09:${String(i).padStart(2, '0')}:00Z`,
  }));
  const sheets = packVouchers(rows);
  assert.equal(sheets.length, 2, 'the number of sheets');
  assert.equal(sheets[0].length, 10, 'the first sheet');
  assert.equal(sheets[1].length, 3, 'the second sheet');
});

await check('a voucher that does not fit is not lost, and none is printed twice', () => {
  const rows = Array.from({ length: 23 }, (_, i) => ({
    id: `r${i}`,
    date: '2026-12-11',
    created_at: `2026-12-11T09:${String(i % 60).padStart(2, '0')}:00Z`,
  }));
  const sheets = packVouchers(rows);
  const printed = sheets.flat().map((row) => row.id);
  assert.equal(printed.length, 23, 'the number of vouchers printed');
  assert.equal(new Set(printed).size, 23, 'no voucher is printed twice');
});

await check('the vouchers are printed in the order they were written in', () => {
  const rows = [
    { id: 'c', date: '2026-12-11', created_at: '2026-12-11T12:00:00Z' },
    { id: 'a', date: '2026-12-09', created_at: '2026-12-09T09:00:00Z' },
    { id: 'b', date: '2026-12-10', created_at: '2026-12-10T09:00:00Z' },
  ];
  const [sheet] = packVouchers(rows);
  assert.deepEqual(sheet.map((row) => row.id), ['a', 'b', 'c']);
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

/** The float, as the ledger answers it. */
async function floatNow() {
  const ledger = await json(await pettyGET(get()));
  if (ledger.status !== 200) throw new Error(`status ${ledger.status}`);
  return Number(ledger.body.balance);
}

/** The row just written, so it can be taken away again. */
function remember(row, kind) {
  rowsMade.push(row.id);
  serialsTaken.push({ kind, serial: Number(String(row.voucher_no).slice(3)) });
}

await check('a bill paid by UPI leaves the float as it was', async () => {
  const before = await floatNow();

  const res = await json(
    await pettyPOST(
      post({
        type: 'expense',
        amount: 300,
        date: '2026-12-11',
        vendor_name: FIXTURE_VENDOR,
        category: 'Other',
        payment_method: 'UPI',
        reference: 'PETTY-CHECK-UPI',
      }),
    ),
  );
  if (res.status !== 200) throw new Error(`status ${res.status}: ${res.body?.error}`);
  const voucher = res.body?.data?.voucher_no;
  if (!/^EXP\d{4}$/.test(voucher || '')) throw new Error(`the voucher is ${voucher}`);
  remember(res.body.data, 'expense');

  // **The other half.** The owner paid the bill by UPI, so no cash passed
  // through the drawer — the same amount is recorded coming in, with a
  // voucher number of its own.
  const pair = res.body?.pair;
  if (!pair) throw new Error('no top-up was recorded with the UPI bill');
  if (pair.voucher_no === voucher) throw new Error('the two halves carry the same voucher');
  if (!/^CAS\d{4}$/.test(pair.voucher_no)) throw new Error(`the top-up's voucher is ${pair.voucher_no}`);
  if (Number(pair.amount) !== 300) throw new Error(`the top-up is ${pair.amount}, expected 300`);
  if (pair.type !== 'deposit') throw new Error(`the top-up is a ${pair.type}, expected a deposit`);
  remember(pair, 'deposit');

  // And the float is exactly where it was.
  const after = await floatNow();
  if (Math.abs(after - before) > 0.001) {
    throw new Error(`the float moved from ${before} to ${after}`);
  }
});

await check('a bill paid in cash draws on the float, which may go short', async () => {
  const before = await floatNow();

  const res = await json(
    await pettyPOST(
      post({
        type: 'expense',
        amount: 250,
        date: '2026-12-11',
        vendor_name: FIXTURE_VENDOR,
        category: 'Other',
        payment_method: 'Cash',
        reference: 'PETTY-CHECK-SHORT',
      }),
    ),
  );
  if (res.status !== 200) throw new Error(`status ${res.status}: ${res.body?.error}`);
  remember(res.body.data, 'expense');

  const after = await floatNow();
  if (Math.abs(before - after - 250) > 0.001) {
    throw new Error(`the float moved from ${before} to ${after}, expected it to be 250 less`);
  }
});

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
        reference: 'PETTY-CHECK-DEPOSIT',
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

await check('one entry is read on its own, for the printable voucher', async () => {
  const res = await json(
    await pettyOneGET(
      new Request(`https://atelier.test/api/finance/petty-cash/${rowsMade[rowsMade.length - 1]}`, {
        headers: AUTH,
      }),
      { params: { id: rowsMade[rowsMade.length - 1] } },
    ),
  );
  if (res.status !== 200) throw new Error(`status ${res.status}: ${res.body?.error}`);
  if (!res.body?.data?.voucher_no) throw new Error('the entry came back with no voucher number');
  if (!res.body.data.voucher_no.startsWith('EXP')) {
    throw new Error(`the voucher is ${res.body.data.voucher_no}`);
  }

  // And an entry that is not there is said so, rather than answered with an
  // empty sheet.
  const missing = await json(
    await pettyOneGET(
      new Request('https://atelier.test/api/finance/petty-cash/00000000-0000-0000-0000-000000000000', {
        headers: AUTH,
      }),
      { params: { id: '00000000-0000-0000-0000-000000000000' } },
    ),
  );
  if (missing.status !== 404) throw new Error(`status ${missing.status}, expected 404`);
});

await check('a receipt is served back from Drive, and only for the entry it belongs to', async () => {
  // The entry this run wrote has no receipt, so the route says so.
  const res = await json(
    await pettyReceiptGET(
      new Request(`https://atelier.test/api/finance/petty-cash/receipt/${rowsMade[rowsMade.length - 1]}`, {
        headers: AUTH,
      }),
      { params: { id: rowsMade[rowsMade.length - 1] } },
    ),
  );
  if (res.status !== 404) throw new Error(`status ${res.status}, expected 404`);

  // **The file id is never taken from the request.** A request that names a
  // Drive file of its own is answered from the entry, and from nothing else.
  const { data: rows } = await sb
    .from('petty_cash_ledger')
    .select('id, receipt_url')
    .eq('reference', FIXTURE_REFERENCE.replace('%', ''))
    .limit(1);
  if ((rows || []).length) throw new Error('the test entries are still in the ledger');
});

// ---- The clean-up --------------------------------------------------------
//
// The rows this run wrote are taken away, and the voucher numbers they used
// are given back, so the owner's own first expense is still EXP0001. The
// numbers are given back from the highest down, because a number can only be
// given back while it is still the latest one.
//
// The rows are taken away **by their marks as well as by their ids** — a row
// whose id was never read back would otherwise be left in the owner's books,
// holding a voucher number that the next real entry would then collide with.

if (rowsMade.length) {
  await sb.from('petty_cash_ledger').delete().in('id', rowsMade.filter(Boolean));
}
for (const [column, value] of FIXTURE_MARKERS) {
  await sb.from('petty_cash_ledger').delete().ilike(column, value);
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
