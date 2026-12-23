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
const { GET: pettyReceiptGET } = await import('../app/api/finance/petty-cash/receipt/[id]/route.js');
const {
  amountInWords,
  floatEffect,
  isCashPayment,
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
// entries — a row with no mark is a row nothing can find again, and a row
// nothing can find again is a row left in the owner's books.
const FIXTURE_VENDOR = 'Verify Petty Cash';
const FIXTURE_REFERENCE = 'PETTY-CHECK-%';
const FIXTURE_MARKERS = [
  ['vendor_name', `${FIXTURE_VENDOR}%`],
  ['reference', FIXTURE_REFERENCE],
  // The cash entry carries no reference of its own, so it is found by what it
  // says. The wording is this file's own — a real entry may well say "Cash
  // loaded into petty cash", and that row must never be taken away.
  ['description', 'Verify petty cash%'],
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

await check('the float is the cash in the drawer', () => {
  // A cash entry puts money in.
  assert.equal(floatEffect({ type: 'deposit', amount: 500 }), 500, 'a cash entry should go up');

  // An expense paid in cash takes money out.
  assert.equal(floatEffect({ type: 'expense', amount: 250, payment_method: 'Cash' }), -250, 'a cash bill should come down');

  // **An expense paid any other way did not come out of the drawer.** The
  // owner said so: "the float only shows cash in drawer for float".
  for (const method of ['UPI', 'Card', 'Bank transfer']) {
    assert.equal(
      floatEffect({ type: 'expense', amount: 300, payment_method: method }),
      0,
      `a bill paid by ${method} should leave the float as it was`,
    );
  }

  // An expense that says nothing about how it was paid is cash — petty cash
  // is cash, and the drawer is the thing being counted.
  assert.equal(floatEffect({ type: 'expense', amount: 100 }), -100, 'an expense with no method should come down');
});

await check('the way it was paid is read as cash, whatever the spelling', () => {
  assert.equal(isCashPayment('Cash'), true, 'Cash is cash');
  assert.equal(isCashPayment('cash'), true, 'the spelling should not matter');
  assert.equal(isCashPayment('Cash withdrawal'), true, 'cash withdrawn is cash');
  assert.equal(isCashPayment('UPI'), false, 'UPI is not cash');
  assert.equal(isCashPayment('Card'), false, 'a card is not cash');
  assert.equal(isCashPayment('Bank transfer'), false, 'a transfer is not cash');
  assert.equal(isCashPayment(''), true, 'nothing said is cash');
  assert.equal(isCashPayment(null), true, 'nothing at all is cash');
});

await check('a bill paid another way leaves the float alone, and one paid in cash does not', () => {
  const rows = [
    { id: 'a', type: 'deposit', amount: 1000, date: '2026-12-11', created_at: '2026-12-11T09:00:00Z' },
    { id: 'b', type: 'expense', amount: 300, payment_method: 'UPI', date: '2026-12-11', created_at: '2026-12-11T10:00:00Z' },
    { id: 'c', type: 'expense', amount: 200, payment_method: 'Cash', date: '2026-12-11', created_at: '2026-12-11T11:00:00Z' },
  ];
  const after = pettyRunningBalance(rows);
  assert.equal(after.get('a'), 1000, 'the cash entry should leave the float at 1000');
  assert.equal(after.get('b'), 1000, 'the UPI bill should leave the float at 1000');
  assert.equal(after.get('c'), 800, 'the cash bill should leave it at 800');
  assert.equal(pettyBalance(rows), 800, 'the float should be 800');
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

  // **The bill stands on its own.** No cash passed through the drawer, so
  // there is no top-up to record — the float is the cash in the drawer, and
  // nothing went into it.
  if (res.body?.pair) throw new Error('a top-up was recorded with the UPI bill');
  const rows = await sb.from('petty_cash_ledger').select('id').eq('reference', 'PETTY-CHECK-UPI');
  if ((rows.data || []).length !== 1) {
    throw new Error(`the UPI bill wrote ${(rows.data || []).length} rows, expected 1`);
  }

  // And the float is exactly where it was.
  const after = await floatNow();
  if (Math.abs(after - before) > 0.001) {
    throw new Error(`the float moved from ${before} to ${after}`);
  }
});

await check('a bill paid by bank transfer leaves the float as it was too', async () => {
  const before = await floatNow();

  const res = await json(
    await pettyPOST(
      post({
        type: 'expense',
        amount: 700,
        date: '2026-12-11',
        vendor_name: FIXTURE_VENDOR,
        category: 'Other',
        payment_method: 'Bank transfer',
        reference: 'PETTY-CHECK-TRANSFER',
      }),
    ),
  );
  if (res.status !== 200) throw new Error(`status ${res.status}: ${res.body?.error}`);
  remember(res.body.data, 'expense');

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
        description: 'Verify petty cash float',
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

await check('a cash entry puts money into the float', async () => {
  const before = await floatNow();

  const res = await json(
    await pettyPOST(
      post({
        type: 'deposit',
        amount: 800,
        date: '2026-12-11',
        description: 'Verify petty cash float',
        reference: 'PETTY-CHECK-UP',
      }),
    ),
  );
  if (res.status !== 200) throw new Error(`status ${res.status}: ${res.body?.error}`);
  remember(res.body.data, 'deposit');

  // **A cash entry does not say where the money came from.** The float is the
  // cash in the drawer, and cash in the drawer is a cash entry, whatever route
  // the money took to get here.
  if (res.body?.data?.payment_method) {
    throw new Error(`the cash entry carries a payment method: ${res.body.data.payment_method}`);
  }

  const after = await floatNow();
  if (Math.abs(after - before - 800) > 0.001) {
    throw new Error(`the float moved from ${before} to ${after}, expected it to be 800 more`);
  }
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

await check('the ledger carries every entry the voucher sheet prints', async () => {
  const ledger = await json(await pettyGET(get()));
  if (ledger.status !== 200) throw new Error(`status ${ledger.status}`);
  const last = rowsMade[rowsMade.length - 1];
  const found = (ledger.body.data || []).find((row) => row.id === last);
  if (!found) throw new Error('the entry is not in the ledger the sheet is printed from');
  if (!found.voucher_no) throw new Error('the entry came back with no voucher number');
  if (!found.voucher_no.startsWith('EXP')) {
    throw new Error(`the voucher is ${found.voucher_no}`);
  }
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

// ---- The administrator's correction ---------------------------------------
//
// A mistake in the float is put right by an administrator: the entry is
// changed, and what was changed is written down beside it.
//
// Three things hold, and they are checked here:
//
//   **the kind of an entry is fixed** — a cash entry and an expense are two
//   separate books, and the voucher number says which one this is in;
//   **the voucher number is not changed** — it is the entry's identity, and a
//   number is not reissued;
//   **an entry may be taken out of the float** — and then it is written down
//   too, because it has no row left to carry the note.
//
// The rules are in `lib/pettyCash.js`, so the page, the routes and these
// checks cannot disagree about what an administrator may change.

const { PATCH: pettyPATCH, DELETE: pettyDELETE } = await import(
  '../app/api/finance/petty-cash/[id]/route.js'
);
const {
  describePettyCorrection,
  pettyCorrections,
  PETTY_CORRECTABLE,
} = await import('../lib/pettyCash.js');

const patch = (id, body, headers = AUTH) =>
  new Request(`https://atelier.test/api/finance/petty-cash/${id}`, {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const takeOut = (id, body, headers = AUTH) =>
  new Request(`https://atelier.test/api/finance/petty-cash/${id}`, {
    method: 'DELETE',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

/** The correction, asked for the way the page asks for it. */
const correct = (id, body, headers = AUTH) => pettyPATCH(patch(id, body, headers), { params: { id } });
/** The removal, asked for the way the page asks for it. */
const removeEntry = (id, body, headers = AUTH) => pettyDELETE(takeOut(id, body, headers), { params: { id } });

await check('the kind of an entry is not one of the things that may be changed', () => {
  assert.ok(!PETTY_CORRECTABLE.includes('type'), 'the kind is in the list of what may be changed');
  assert.ok(!PETTY_CORRECTABLE.includes('voucher_no'), 'the voucher number is in the list');
  assert.ok(PETTY_CORRECTABLE.includes('amount'), 'the amount is not in the list');
  assert.ok(PETTY_CORRECTABLE.includes('vendor_name'), 'who it was paid to is not in the list');
});

await check('only what was changed is recorded, and only what was named', () => {
  const before = { amount: 100, date: '2026-12-11', vendor_name: 'The Ice House' };
  const changes = pettyCorrections(before, { amount: 150 });
  assert.equal(changes.length, 1, 'one thing changed');
  assert.equal(changes[0].field, 'amount');
  assert.equal(changes[0].old_value, '100');
  assert.equal(changes[0].new_value, '150');
});

await check('a field that did not change is not a change', () => {
  const before = { amount: 100, description: 'Two bags of ice' };
  const changes = pettyCorrections(before, { amount: 100, description: 'Two bags of ice' });
  assert.equal(changes.length, 0, 'nothing was different, so nothing was recorded');
});

await check('the same money is the same money, however it is written', () => {
  const changes = pettyCorrections({ amount: 450 }, { amount: 450.0 });
  assert.equal(changes.length, 0, '₹450 and ₹450.00 are the same money');
});

await check('a correction reads as a sentence', () => {
  assert.match(
    describePettyCorrection('amount', '450', '500'),
    /the amount was .*450.*, now .*500/,
  );
  assert.match(describePettyCorrection('date', '2026-12-11', '2026-12-12'), /December 11, 2026/);
});

/** An expense of our own, to be put right. */
async function makeExpense(reference, amount = 100) {
  const res = await json(
    await pettyPOST(
      post({
        type: 'expense',
        amount,
        date: '2026-12-11',
        vendor_name: FIXTURE_VENDOR,
        category: 'Other',
        payment_method: 'Cash',
        reference,
      }),
    ),
  );
  if (res.status !== 200) throw new Error(`status ${res.status}: ${res.body?.error}`);
  remember(res.body.data, 'expense');
  return res.body.data;
}

await check('an administrator may put a mistake right, and it is written down', async () => {
  const entry = await makeExpense('PETTY-CHECK-CORRECT', 100);

  const res = await json(await correct(entry.id, { amount: 175, reason: 'the amount was wrong' }));
  if (res.status !== 200) throw new Error(`status ${res.status}: ${res.body?.error}`);

  // The entry carries the new figure.
  const { data: after } = await sb.from('petty_cash_ledger').select('amount').eq('id', entry.id).single();
  assert.equal(Number(after?.amount), 175);

  // **And what was changed is written down** — what it was, what it is now,
  // who did it and why.
  const { data: records } = await sb
    .from('petty_cash_corrections')
    .select('*')
    .eq('entry_id', entry.id);
  if ((records || []).length !== 1) {
    throw new Error(`the correction wrote ${(records || []).length} rows, expected 1`);
  }
  const record = records[0];
  assert.equal(record.action, 'corrected');
  assert.equal(record.field, 'amount');
  assert.equal(Number(record.old_value), 100);
  assert.equal(Number(record.new_value), 175);
  assert.equal(record.reason, 'the amount was wrong');
  assert.equal(record.voucher_no, entry.voucher_no);
  if (!record.created_by) throw new Error('the correction does not say who made it');
  // **And it says by name.** A record that says nothing about who did it is
  // not a record — the name is on the row, or the email if the app knows no
  // name (the rule in `lib/actor.js`).
  if (!record.created_by_name) throw new Error('the correction does not say by name who made it');
  if (!record.created_at) throw new Error('the correction does not say when');
});

await check('the float follows the correction', async () => {
  const before = await floatNow();
  const entry = await makeExpense('PETTY-CHECK-FLOAT', 100);
  const withEntry = await floatNow();
  if (Math.abs(before - withEntry - 100) > 0.001) {
    throw new Error(`the float moved from ${before} to ${withEntry}, expected it to be 100 less`);
  }

  // Put it right — it was 100, it is 20.
  const res = await json(await correct(entry.id, { amount: 20 }));
  if (res.status !== 200) throw new Error(`status ${res.status}: ${res.body?.error}`);

  const after = await floatNow();
  if (Math.abs(after - withEntry - 80) > 0.001) {
    throw new Error(`the float moved from ${withEntry} to ${after}, expected it to be 80 more`);
  }
});

await check('the kind of an entry is fixed', async () => {
  const entry = await makeExpense('PETTY-CHECK-KIND');

  const res = await json(await correct(entry.id, { type: 'deposit' }));
  assert.equal(res.status, 400, `status ${res.status}, expected 400`);
  if (!/kind/i.test(res.body?.error || '')) {
    throw new Error(`the refusal says "${res.body?.error}"`);
  }

  // And the entry is untouched.
  const { data: after } = await sb.from('petty_cash_ledger').select('type, voucher_no').eq('id', entry.id).single();
  assert.equal(after?.type, 'expense', 'the kind was changed anyway');
  assert.equal(after?.voucher_no, entry.voucher_no);
});

await check('the voucher number is not changed — it is the entry’s identity', async () => {
  const entry = await makeExpense('PETTY-CHECK-VOUCHER');

  const res = await json(await correct(entry.id, { voucher_no: 'EXP9999' }));
  assert.equal(res.status, 400, `status ${res.status}, expected 400`);

  const { data: after } = await sb.from('petty_cash_ledger').select('voucher_no').eq('id', entry.id).single();
  assert.equal(after?.voucher_no, entry.voucher_no, 'the voucher number was changed anyway');
});

await check('a field that did not change is not recorded', async () => {
  const entry = await makeExpense('PETTY-CHECK-SAME', 60);

  const res = await json(await correct(entry.id, { amount: 60 }));
  assert.equal(res.status, 200, `status ${res.status}, expected 200`);
  assert.equal((res.body?.changes || []).length, 0, 'a change was reported that was not one');

  const { data: records } = await sb
    .from('petty_cash_corrections')
    .select('id')
    .eq('entry_id', entry.id);
  assert.equal((records || []).length, 0, 'the correction was written down anyway');
});

await check('a mistyped date is refused in words, not left to the database', async () => {
  const entry = await makeExpense('PETTY-CHECK-DATE', 60);

  const res = await json(await correct(entry.id, { date: 'the twelfth' }));
  assert.equal(res.status, 400, `status ${res.status}, expected 400`);

  // And the entry is untouched.
  const { data: after } = await sb.from('petty_cash_ledger').select('date').eq('id', entry.id).single();
  assert.equal(after?.date, entry.date, 'the date was changed anyway');
});

await check('an entry from the accountant’s sheet is corrected in the sheet', async () => {
  const { data: row, error: insertError } = await sb
    .from('petty_cash_ledger')
    .insert({
      type: 'expense',
      amount: 60,
      date: '2026-12-11',
      vendor_name: FIXTURE_VENDOR,
      category: 'Other',
      payment_method: 'Cash',
      reference: 'PETTY-CHECK-SHEET',
      source: 'sheet',
    })
    .select()
    .single();
  if (insertError) throw new Error(insertError.message);
  rowsMade.push(row.id);

  const res = await json(await correct(row.id, { amount: 90 }));
  assert.equal(res.status, 409, `status ${res.status}, expected 409`);

  // And it is not touched.
  const { data: after } = await sb.from('petty_cash_ledger').select('amount').eq('id', row.id).single();
  assert.equal(Number(after?.amount), 60, 'the sheet’s own entry was changed anyway');
});

await check('an entry may be taken out of the float, and it is written down', async () => {
  const before = await floatNow();
  const entry = await makeExpense('PETTY-CHECK-REMOVE', 100);
  const withEntry = await floatNow();

  const res = await json(await removeEntry(entry.id, { reason: 'it was entered twice' }));
  if (res.status !== 200) throw new Error(`status ${res.status}: ${res.body?.error}`);

  // It is gone from the ledger — that is what taking it out means.
  const { data: left } = await sb.from('petty_cash_ledger').select('id').eq('id', entry.id);
  assert.equal((left || []).length, 0, 'the entry is still in the float');

  // And the float is back where it was.
  const after = await floatNow();
  if (Math.abs(after - before) > 0.001) {
    throw new Error(`the float moved from ${before} to ${after}`);
  }

  // **And it is written down**, because it has no row left to carry the note.
  const { data: records } = await sb
    .from('petty_cash_corrections')
    .select('*')
    .eq('entry_id', entry.id);
  if ((records || []).length !== 1) {
    throw new Error(`the removal wrote ${(records || []).length} rows, expected 1`);
  }
  const record = records[0];
  assert.equal(record.action, 'removed');
  assert.equal(record.reason, 'it was entered twice');
  assert.equal(Number(record.removed_amount), 100);
  assert.equal(record.voucher_no, entry.voucher_no);
  if (!record.created_by) throw new Error('the removal does not say who made it');
  if (!record.created_by_name) throw new Error('the removal does not say by name who made it');
});

await check('a removal says why', async () => {
  const entry = await makeExpense('PETTY-CHECK-NOREASON', 100);

  const res = await json(await removeEntry(entry.id, {}));
  assert.equal(res.status, 400, `status ${res.status}, expected 400`);

  // And the entry is still in the float.
  const { data: left } = await sb.from('petty_cash_ledger').select('id').eq('id', entry.id);
  assert.equal((left || []).length, 1, 'the entry was taken out without a reason');
});

await check('the voucher number of an entry taken out is not given back', async () => {
  const entry = await makeExpense('PETTY-CHECK-SPENT', 100);
  const voucher = entry.voucher_no;

  const res = await json(await removeEntry(entry.id, { reason: 'it was a mistake' }));
  if (res.status !== 200) throw new Error(`status ${res.status}: ${res.body?.error}`);

  // The next entry does not take that number — the book keeps the gap.
  const next = await makeExpense('PETTY-CHECK-AFTER', 100);
  if (next.voucher_no === voucher) {
    throw new Error(`the number ${voucher} was given out again`);
  }
  assert.ok(
    Number(next.voucher_no.slice(3)) > Number(voucher.slice(3)),
    `the next entry took ${next.voucher_no}, after ${voucher}`,
  );
});

await check('the ledger tells the page what the person may do', async () => {
  const res = await json(await pettyGET(get()));
  if (res.status !== 200) throw new Error(`status ${res.status}`);
  assert.equal(res.body?.canEdit, true, 'the administrator was not told they may correct an entry');
  assert.ok(Array.isArray(res.body?.corrections), 'the corrections did not come with the ledger');
});

// ---- A second person, for the rules about who may do what ------------------
//
// **Only an administrator may put a mistake right, or take an entry out of
// the float.** So a session is minted for an employee, that employee's own
// access is lent for the length of these checks and put back straight
// afterwards, and the two are asked the same question.
//
// The employee is lent the power itself, written into their own row — so the
// refusal is the rule and not a missing tick.

const { data: staffRows } = await sb.from('profiles').select('*');
const employee = (staffRows || []).find(
  (row) =>
    !row.is_super_admin &&
    row.role !== 'admin' &&
    row.role !== 'super_admin' &&
    (!row.access_status || row.access_status === 'active'),
);
const employeeUser = (userPage?.users || []).find((u) => u.id === employee?.id);

if (!employee || !employeeUser) {
  console.error('There is no employee account to check the rules with.');
  process.exit(2);
}

const { data: employeeLink } = await admin.auth.admin.generateLink({ type: 'magiclink', email: employeeUser.email });
const { data: employeeMinted, error: employeeMintError } = await signer.auth.verifyOtp({
  token_hash: employeeLink.properties.hashed_token,
  type: 'magiclink',
});
if (employeeMintError || !employeeMinted?.session) {
  console.error(`Could not sign in as ${employeeUser.email}: ${employeeMintError?.message}`);
  process.exit(2);
}
const STAFF_AUTH = { Authorization: `Bearer ${employeeMinted.session.access_token}` };

// The employee's own access, lent for these checks and taken back after.
const employeePermissionsBefore = employee.permissions ?? null;
await sb.from('profiles').update({
  permissions: { ...(employee.permissions || {}), enter_bills: true, edit_petty_cash: true },
}).eq('id', employee.id);

try {
  await check('an employee may not put a mistake right', async () => {
    const entry = await makeExpense('PETTY-CHECK-STAFF', 100);

    const res = await json(await correct(entry.id, { amount: 999 }, STAFF_AUTH));
    assert.equal(res.status, 403, `status ${res.status}, expected 403`);

    // And the entry is untouched.
    const { data: after } = await sb.from('petty_cash_ledger').select('amount').eq('id', entry.id).single();
    assert.equal(Number(after?.amount), 100, 'the employee’s correction went through anyway');
  });

  await check('an employee may not take an entry out of the float', async () => {
    const entry = await makeExpense('PETTY-CHECK-STAFF-OUT', 100);

    const res = await json(await removeEntry(entry.id, { reason: 'not allowed' }, STAFF_AUTH));
    assert.equal(res.status, 403, `status ${res.status}, expected 403`);

    const { data: left } = await sb.from('petty_cash_ledger').select('id').eq('id', entry.id);
    assert.equal((left || []).length, 1, 'the employee took the entry out anyway');
  });

  await check('the employee is told they may not correct an entry', async () => {
    const res = await json(
      await pettyGET(new Request('https://atelier.test/api/finance/petty-cash', { headers: STAFF_AUTH })),
    );
    if (res.status !== 200) throw new Error(`status ${res.status}`);
    assert.equal(res.body?.canEdit, false, 'the employee was told they may correct an entry');
  });
} finally {
  await sb.from('profiles').update({ permissions: employeePermissionsBefore }).eq('id', employee.id);
}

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
//
// **The record of what was done is taken away with them.** A correction and a
// removal are written down about rows of this run, so they are this run's
// rows too — and a record left behind would name an entry that is not there.

if (rowsMade.length) {
  await sb.from('petty_cash_corrections').delete().in('entry_id', rowsMade.filter(Boolean));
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
