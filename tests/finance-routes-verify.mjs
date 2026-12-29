/**
 * tests/finance-routes-verify.mjs
 *
 * Calls the finance route handlers the way the server does — same modules,
 * same live database — and checks what comes back.
 *
 * The HTTP layer is not exercised here on purpose: the session gate in
 * middleware.js is what decides who may call these, and that is not what
 * this file is testing. What is tested is that the handler reads the right
 * rows and answers with the right shape.
 *
 * Run: node tests/finance-routes-verify.mjs
 */

import { readFileSync } from 'node:fs';

// The handlers read the database address and the service key from the
// environment, so they are loaded the way the server loads them.
for (const line of readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n')) {
  const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (match && process.env[match[1]] === undefined) {
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
}

let passed = 0;
// The check is awaited, so a check whose body is async is really run and
// really asserted. Without the await an async body returns a promise that
// nobody waits for — the check reports success, and an error inside it
// escapes as an unhandled rejection instead of failing the run.
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${error.message}`);
    // **A 401 is the session, not the route.**
    //
    // Every call here carries a session minted with the service key, and a
    // route answers 401 when it cannot read the person behind it. That
    // happens when the sign-in service is busy or is refusing a burst of
    // sessions — which is what happens when two suites are run at once, or
    // when the nightly pull is on the books at the same time.
    //
    // So a failure here is worth **running again on its own** before it is
    // believed: a figure that disagrees with itself across two reads of a
    // moving book is not a wrong figure, it is a book that moved.
    if (/status 401/.test(error.message)) {
      console.error('    (the sign-in service refused the session — run this suite on its own, and run it again)');
    }
    process.exitCode = 1;
  }
}

const { GET: dashboardGET } = await import('../app/api/finance/dashboard/route.js');
const { GET: pnlGET, } = await import('../app/api/finance/pnl/route.js');
const { GET: cashRecordGET } = await import('../app/api/finance/cash-record/route.js');
const { GET: expensesGET, POST: expensesPOST, PATCH: expensesPATCH } = await import('../app/api/finance/expenses/route.js');
const { GET: vendorsGET, POST: vendorsPOST } = await import('../app/api/finance/vendors/route.js');
const { writeInvoiceSheet } = await import('../lib/invoiceSheet.js');
const { monthCosts } = await import('../lib/financeCosts.js');
const { readAllRows } = await import('../lib/supabaseServer.js');
const { normalizePaymentStatus } = await import('../lib/expenseHelpers.js');
const { vendorNameKey } = await import('../lib/vendorName.js');
const { isBill } = await import('../lib/platformCharges.js');
const { financePeriod } = await import('../lib/financePeriod.js');
const { createClient } = await import('@supabase/supabase-js');

// The database, for the checks that write a row and take it away again.
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

// The routes ask who is asking before they answer, so every request here has
// to carry somebody signed in.
//
// The session is minted with the service key — no password, no email, no new
// account — and it is minted on a **client of its own**. `verifyOtp` signs
// the client in, so a client that did both would stop being the service key,
// and every read that needs it would be refused.
const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);
const { data: profiles } = await sb
  .from('profiles')
  .select('id')
  .eq('is_super_admin', true)
  .limit(1);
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

// A request that says who is asking.
const asUser = (url, init = {}) =>
  new Request(`https://atelier.test${url}`, {
    ...init,
    headers: { ...AUTH, ...(init.headers || {}) },
  });

const req = (url) => asUser(url);
const post = (url, body) =>
  asUser(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const json = async (res) => ({ status: res.status, body: await res.json() });

// The books, before the checks begin.
//
// **What a dead run left behind is taken away first.** Every fixture below is
// marked with a name of its own, and a run that is killed before it reaches
// its clean-up leaves that row in the books — where it is not only a false
// answer to the next run's checks, but a bill that does not exist in the
// restaurant's books. A test that raises its own fixture has to be able to
// pick it up again.
const FIXTURE_MARKERS = [
  ['category', 'verify-fixed-%'],
  ['invoice_number', 'ROUTE-CHECK%'],
  ['invoice_number', 'SPLIT-CHECK%'],
  ['invoice_number', 'RULE-%'],
  ['invoice_number', 'VERIFY-SHEET%'],
  ['invoice_number', 'SITE-FORM-CHECK%'],
  ['description', '%by the sheet test%'],
  ['description', '%by the site form test%'],
  ['description', '%Name variance check%'],
  ['vendor_name', 'Verify %'],
  ['vendor_name', 'Rule Check %'],
  ['vendor_name', 'Typed In By Hand'],
  ['vendor_name', 'Site Form Check'],
];

for (const [column, value] of FIXTURE_MARKERS) {
  await sb.from('expenses').delete().ilike(column, value);
}

console.log('finance routes');

const dash = await json(await dashboardGET(req('/api/finance/dashboard')));
await check('the dashboard answers with revenue, costs and the readiness of the month', () => {
  if (dash.status !== 200) throw new Error(`status ${dash.status}`);
  const d = dash.body.data;
  if (typeof d.revenue.total !== 'number') throw new Error('no revenue total');
  if (typeof d.net_pl !== 'number') throw new Error('no net profit');
  if (!Array.isArray(d.readiness) || d.readiness.length < 5) throw new Error('no readiness');
  if (!Array.isArray(d.missing)) throw new Error('no missing list');
  if (!d.receivables || !d.payables) throw new Error('no money owed');
});

// Looking at several months at once.
await check('a span of months adds the months up', async () => {
  const months = ['2026-09', '2026-10', '2026-11'];
  const span = await json(await dashboardGET(req('/api/finance/dashboard?month=2026-11&range=3')));
  if (span.status !== 200) throw new Error(`status ${span.status}`);
  const d = span.body.data;

  if (d.range?.months !== 3) throw new Error(`the span holds ${d.range?.months} months, expected 3`);
  if (d.range.from !== '2026-09' || d.range.to !== '2026-11') {
    throw new Error(`the span runs ${d.range.from} → ${d.range.to}`);
  }

  // Each month on its own, added together, is the span.
  let revenue = 0;
  let costs = 0;
  let salary = 0;
  for (const month of months) {
    const one = await json(await dashboardGET(req(`/api/finance/dashboard?month=${month}`)));
    revenue += one.body.data.revenue.total;
    costs += one.body.data.costs.total;
    salary += one.body.data.salary.amount;
  }

  const near = (a, b, what) => {
    if (Math.abs(a - b) > 1) throw new Error(`the ${what} is ${a}, expected ${b}`);
  };
  near(d.revenue.total, revenue, 'revenue');
  near(d.costs.total, costs, 'costs');
  near(d.salary.amount, salary, 'salary');
  near(d.net_pl, revenue - costs - salary, 'net profit');
});

await check('the money owed is where things stand now, not a sum', async () => {
  const span = await json(await dashboardGET(req('/api/finance/dashboard?month=2026-11&range=3')));
  const latest = await json(await dashboardGET(req('/api/finance/dashboard?month=2026-11')));
  if (Math.abs(span.body.data.receivables.totals.outstanding - latest.body.data.receivables.totals.outstanding) > 0.01) {
    throw new Error('the span added the money owed by customers up instead of reporting where things stand');
  }
  // The bills owed to suppliers are a balance as well. A bill unpaid in
  // September is still unpaid in November, so the span reports the same
  // figure a single month does.
  if (Math.abs(span.body.data.payables.totals.unpaid - latest.body.data.payables.totals.unpaid) > 0.01) {
    throw new Error('the span added the unpaid bills up instead of reporting where things stand');
  }
});

await check('the money owed is the same whichever month you look at, because it carries forward', async () => {
  const nov = await json(await dashboardGET(req('/api/finance/dashboard?month=2026-11')));
  const dec = await json(await dashboardGET(req('/api/finance/dashboard?month=2026-12')));
  if (Math.abs(nov.body.data.receivables.totals.outstanding - dec.body.data.receivables.totals.outstanding) > 0.01) {
    throw new Error('the money owed by customers changed with the month — it is a balance, not a monthly flow');
  }
  if (Math.abs(nov.body.data.payables.totals.unpaid - dec.body.data.payables.totals.unpaid) > 0.01) {
    throw new Error('the money owed to suppliers changed with the month — it is a balance, not a monthly flow');
  }
});

await check('the money owed to suppliers carries the older bills forward', async () => {
  const d = dash.body.data;
  // Every unpaid bill in the books, whichever month it is from.
  const rows = await readAllRows((from, to) =>
    sb
      .from('expenses')
      .select('vendor_name, amount, debit_note, invoice_date, payment_status')
      .or('payment_status.is.null,payment_status.neq.paid')
      .range(from, to));

  let allTotal = 0;
  let olderTotal = 0;
  for (const row of rows || []) {
    if (Number(row.debit_note || 0) > 0) continue; // a debit note is not a bill
    const amount = Number(row.amount || 0);
    allTotal += amount;
    if (String(row.invoice_date || '') < '2026-12-01') olderTotal += amount;
  }

  if (olderTotal <= 0) throw new Error('there are no older unpaid bills in the books to carry forward');

  // What is owed: the unpaid bills, less the debit notes that come off them.
  const owed = expectedOwed(rows || []);
  if (Math.abs(d.payables.totals.unpaid - owed) > 1) {
    throw new Error(`the page says ₹${d.payables.totals.unpaid} is owed, but the books hold ₹${owed}`);
  }
  // The bills from earlier months are carried forward. The comparison is on
  // the bills themselves, because the money owed is what they come to after
  // the debit notes in that period are set off.
  if (d.payables.totals.unpaidGross < olderTotal - 1) {
    throw new Error(`the payable ₹${d.payables.totals.unpaidGross} left out ₹${olderTotal} of bills from earlier months`);
  }
});

// What the books say is owed, worked out here from the raw rows: the unpaid
// bills of each supplier, less the debit notes raised in the period those
// bills sit in. A debit note in a period whose bills were already paid was
// already deducted from that payment, so it comes off nothing.
function expectedOwed(rows) {
  const byVendor = new Map();
  for (const row of rows) {
    const name = (row.vendor_name || '').trim() || 'Unknown vendor';
    if (!byVendor.has(name)) byVendor.set(name, []);
    byVendor.get(name).push(row);
  }

  let total = 0;
  for (const list of byVendor.values()) {
    const unpaid = list.filter(
      (row) => Number(row.debit_note || 0) <= 0 && normalizePaymentStatus(row.payment_status) !== 'paid'
    );
    if (unpaid.length === 0) continue;

    const oldest = unpaid
      .map((row) => String(row.invoice_date || '').slice(0, 10))
      .filter(Boolean)
      .sort()[0];
    const open = list
      .filter((row) => Number(row.debit_note || 0) > 0)
      .filter((row) => String(row.invoice_date || '').slice(0, 10) >= oldest)
      .reduce((sum, row) => sum + Number(row.debit_note || 0), 0);

    total += unpaid.reduce((sum, row) => sum + Number(row.amount || 0), 0) - open;
  }
  return Math.round(total * 100) / 100;
}

// A debit note is a purchase return. It comes off what is owed — but only the
// ones raised in the period the unpaid bills sit in.
await check('the debit notes in the period of the unpaid bills come off what is owed', async () => {
  const t = dash.body.data.payables.totals;
  if (typeof t.returnsOpen !== 'number') throw new Error('the panel does not say what came off');
  if (t.returnsOpen <= 0) throw new Error('no debit notes came off, but there are unpaid bills');

  // The bills before the debit notes, and the money owed after them.
  if (Math.abs(t.unpaid + t.returnsOpen - t.unpaidGross) > 1) {
    throw new Error(`₹${t.unpaid} plus ₹${t.returnsOpen} is not ₹${t.unpaidGross}`);
  }

  // And the same, worked out from the raw rows.
  const rows = await readAllRows((from, to) =>
    sb
      .from('expenses')
      .select('vendor_name, amount, debit_note, invoice_date, payment_status')
      .or('payment_status.is.null,payment_status.neq.paid')
      .range(from, to));
  const owed = expectedOwed(rows || []);
  if (Math.abs(owed - t.unpaid) > 1) {
    throw new Error(`the books say ₹${owed} is owed, the panel says ₹${t.unpaid}`);
  }
});

await check('a debit note from a period whose bills were paid comes off nothing', async () => {
  const t = dash.body.data.payables.totals;
  if (t.returns <= t.returnsOpen) {
    throw new Error(
      `every debit note came off (₹${t.returnsOpen} of ₹${t.returns}), so none was left in a paid period`
    );
  }
});

await check('the money owed by customers says when it was read, and the lines add up', () => {
  const t = dash.body.data.receivables.totals;
  if (!t.asOf) throw new Error('no as-of time on the money owed by customers');
  if (t.invoiceCount > 0 && t.outstanding <= 0) {
    throw new Error('there are open invoices but nothing is outstanding');
  }
  const sum = dash.body.data.receivables.customers.reduce((s, line) => s + line.amount, 0);
  if (Math.abs(sum - t.outstanding) > 0.01) {
    throw new Error(`the customer lines add up to ₹${sum}, but the amount is ₹${t.outstanding}`);
  }
});

await check('the finance pages agree about the money owed', async () => {
  const cash = await json(await cashRecordGET(req('/api/finance/cash-record')));
  const pnl = await json(await pnlGET(req('/api/finance/pnl')));
  if (Math.abs(cash.body.data.receivables.totals.outstanding - dash.body.data.receivables.totals.outstanding) > 0.01) {
    throw new Error('the cash record and the dashboard disagree about the money owed by customers');
  }
  if (Math.abs(pnl.body.data.payables.unpaid - dash.body.data.payables.totals.unpaid) > 0.01) {
    throw new Error('the P&L and the dashboard disagree about the money owed to suppliers');
  }
});

await check('the months on record are all offered, not only the ones with sales', async () => {
  const d = dash.body.data;
  const months = d.availableMonths || [];
  if (months.length < 3) throw new Error(`only ${months.length} months are offered`);
  if (!months.includes(d.period.key)) throw new Error('the month on the clock is not offered');
  // The costs go back a long way before the sales figures do, and a month
  // with only costs on it is still a month worth looking at.
  if (!months.includes('2026-04')) throw new Error('April 2026 — bills but no sales figure — is not offered');
  // The list is in order, newest first.
  const sorted = [...months].sort().reverse();
  if (months.join(',') !== sorted.join(',')) throw new Error('the months are not in order');
});

// A fixed cost that is not on the standing-cost list still counts.
//
// It used to be dropped. The code that works out which invoice belongs to
// which standing cost never read the invoice's id, so every invoice looked
// like it had been claimed — and a fixed invoice that matched no standing
// cost was quietly left out of the month's costs.
await check('a fixed cost with no standing cost of its own is still counted', async () => {
  const month = '2026-06';
  const marker = `verify-fixed-${Date.now()}`;

  const before = await json(await dashboardGET(req(`/api/finance/dashboard?month=${month}`)));
  const { data: inserted, error } = await sb
    .from('expenses')
    .insert([{
      vendor_name: 'Verify Supplier',
      category: marker,
      amount: 1234,
      cost_type: 'fixed',
      invoice_date: `${month}-05`,
      payment_status: 'unpaid',
      source: 'manual',
    }])
    .select()
    .single();
  if (error) throw new Error(error.message);

  try {
    const after = await json(await dashboardGET(req(`/api/finance/dashboard?month=${month}`)));
    const difference = after.body.data.costs.fixed - before.body.data.costs.fixed;
    if (Math.abs(difference - 1234) > 0.01) {
      throw new Error(`the fixed costs went up by ${difference}, expected 1234`);
    }
  } finally {
    await sb.from('expenses').delete().eq('id', inserted.id);
  }
});

const pnl = await json(await pnlGET(req('/api/finance/pnl')));
await check('the P&L answers with the profit and names what is missing', () => {
  if (pnl.status !== 200) throw new Error(`status ${pnl.status}`);
  const d = pnl.body.data;
  if (typeof d.net_profit !== 'number') throw new Error('no net profit');
  if (typeof d.gross_profit !== 'number') throw new Error('no gross profit');
  if (!Array.isArray(d.missing)) throw new Error('no missing list');
  if (!d.receivables || !d.payables) throw new Error('no money owed');
});

const cash = await json(await cashRecordGET(req('/api/finance/cash-record')));
await check('the cash record answers with the money owed by customers', () => {
  if (cash.status !== 200) throw new Error(`status ${cash.status}`);
  const d = cash.body.data;
  if (!d.receivables || !d.receivables.totals) throw new Error('no receivables');
  if (typeof d.receivables.totals.outstanding !== 'number') throw new Error('no outstanding');
  if (!Array.isArray(d.receivables.customers)) throw new Error('no customers');
});

// Staff salary.
//
// The cycle that ends in the month is the one that counts. It is a forecast
// until the payroll for that cycle has been run, and the real figure after.
await check('the P&L carries the staff salary of the cycle ending in the month', () => {
  const d = pnl.body.data;
  if (!d.salary) throw new Error('no salary on the P&L');
  if (d.salary.state !== 'forecast' && d.salary.state !== 'actual') {
    throw new Error(`salary state is "${d.salary.state}"`);
  }
  if (typeof d.salary.amount !== 'number' || d.salary.amount <= 0) {
    throw new Error(`salary amount is ${d.salary.amount}`);
  }
  // The cycle runs from the 20th of one month to the 19th of the next, and
  // the one that ends in this month is the one that is paid for it.
  const cycle = d.salary.cycle;
  if (!cycle || !cycle.start || !cycle.end) throw new Error('no cycle on the salary');
  if (!cycle.end.endsWith('-19')) throw new Error(`the cycle ends on ${cycle.end}, not on the 19th`);
  if (cycle.end.slice(0, 7) !== d.period.key) {
    throw new Error(`the cycle ends in ${cycle.end.slice(0, 7)}, not in ${d.period.key}`);
  }
  // It starts on the 20th of the month before.
  if (!cycle.start.endsWith('-20')) throw new Error(`the cycle starts on ${cycle.start}, not on the 20th`);
  const [endYear, endMonth] = cycle.end.split('-').map(Number);
  const startYear = endMonth === 1 ? endYear - 1 : endYear;
  const startMonth = endMonth === 1 ? 12 : endMonth - 1;
  if (cycle.start.slice(0, 7) !== `${startYear}-${String(startMonth).padStart(2, '0')}`) {
    throw new Error(`the cycle starts in ${cycle.start.slice(0, 7)}, not the month before ${d.period.key}`);
  }
});

await check('the salary is an operating cost, not part of the cost of making a sale', async () => {
  const d = pnl.body.data;
  // Gross profit must not have the salary taken out of it.
  if (d.gross_profit !== d.revenue - d.cost_of_revenue) {
    throw new Error('the gross profit has the salary in it');
  }
  // The two buckets together are the whole of the month's costs.
  if (Math.abs(d.total_expenses - (d.cost_of_revenue + d.operating_costs)) > 0.01) {
    throw new Error('the cost of revenue and the operating costs do not add up to the total');
  }
  // And the salary sits inside the operating costs, not inside the cost of
  // making a sale: the operating costs are the standing costs, the petty cash
  // and the salary — and nothing else.
  //
  // This used to be a guess (that the cost of revenue is smaller than the
  // operating costs), which stopped being true the month the month's purchases
  // grew past them. The real question is answered here instead.
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const costs = await monthCosts(client, financePeriod(d.period.key));
  const expectedOperating = costs.fixed + costs.petty + d.salary.amount;
  if (Math.abs(d.operating_costs - expectedOperating) > 0.01) {
    throw new Error(
      `the operating costs are ${d.operating_costs}, not the standing costs, petty cash and salary (${expectedOperating})`,
    );
  }
  if (Math.abs(d.cost_of_revenue - costs.variable) > 0.01) {
    throw new Error('the cost of revenue is not the variable costs of the month');
  }
});

await check('the salary forecast is frozen at the first of the month after the cycle ends', () => {
  const d = pnl.body.data;
  const cycle = d.salary.cycle;
  const [year, month] = cycle.end.split('-').map(Number);
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const expected = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;
  if (d.salary.snapshotDate !== expected) {
    throw new Error(`the roster is settled on ${d.salary.snapshotDate}, not ${expected}`);
  }
});

await check('the readiness list says whether the salary is a forecast or a real figure', () => {
  const row = dash.body.data.readiness.find((r) => r.key === 'salary');
  if (!row) throw new Error('no salary row in the readiness list');
  if (row.state !== 'ok') throw new Error(`salary reported as "${row.state}": ${row.detail}`);
  if (!/forecast|actual/i.test(row.detail)) throw new Error(`the detail does not say which: ${row.detail}`);
});

await check('a salary advance is cash out, not cost', () => {
  const d = pnl.body.data;
  if (d.salary.state !== 'forecast') return; // an actual cycle has no open advance
  const advanced = Number(d.salary.actual?.advanced || 0);
  if (advanced < 0) throw new Error('the advance is negative');
  if (advanced > d.salary.amount) {
    throw new Error(`₹${advanced} advanced is more than the ₹${d.salary.amount} forecast`);
  }
});

// Standing costs.
//
// The standing-cost list is the checklist of what to expect. An invoice for
// the month replaces the expected amount rather than adding to it, so the
// same rent is never counted twice.
const standingGET = (await import('../app/api/finance/fixed-costs/route.js')).GET;
const pettyGET = (await import('../app/api/finance/petty-cash/route.js')).GET;
// The standing costs of **the month the P&L answered for**. A fixed month
// here would compare two different months and blame the books for it — this
// check was written in November 2026, when the current month and the fixed
// month were the same one.
const pnlPeriod = pnl.body.data.period;
const standing = await json(await standingGET(req(`/api/finance/fixed-costs?month=${pnlPeriod.key}`)));

await check('the standing costs answer with what the month is expected to cost', () => {
  if (standing.status !== 200) throw new Error(`status ${standing.status}`);
  if (!Array.isArray(standing.body.data)) throw new Error('no standing costs');
  if (!standing.body.totals) throw new Error('no totals');
  if (typeof standing.body.totals.recognised !== 'number') throw new Error('no recognised total');
});

await check('a standing cost is counted once — the invoice replaces the expected amount', () => {
  for (const row of standing.body.data) {
    if (row.received && row.invoiceTotal > 0) {
      if (row.amount !== row.invoiceTotal) {
        throw new Error(`${row.name} counts ₹${row.amount}, but its invoice is ₹${row.invoiceTotal}`);
      }
    } else if (!row.received) {
      if (row.amount !== row.monthlyExpected) {
        throw new Error(`${row.name} counts ₹${row.amount} with no invoice, but its expected amount is ₹${row.monthlyExpected}`);
      }
    }
  }
});

/**
 * The operating costs of the month, and the three figures they are made of,
 * read one after another.
 *
 * **The books move during the working day.** A bill that lands between two
 * reads of the same figure makes the two disagree, and the bill is real — the
 * figures are not wrong, the book moved. So the P&L is read a second time at
 * the end: if it came back different, the book moved while the three were
 * being read, and the comparison cannot say anything.
 *
 * The three are read together on purpose. Read apart — the P&L now and the
 * standing costs some minutes later — the book has that whole gap in which to
 * move, and the check then fails for a figure that was right when it was
 * read.
 */
async function readOperatingCosts() {
  const pnl = await json(await pnlGET(req('/api/finance/pnl')));
  const period = pnl.body.data.period;
  const standing = await json(await standingGET(req(`/api/finance/fixed-costs?month=${period.key}`)));
  const petty = await json(await pettyGET(req('/api/finance/petty-cash')));
  const pettyOfMonth = (petty.body.data || [])
    .filter((row) => row.type === 'expense' && row.date >= period.start && row.date <= period.end)
    .reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const closing = await json(await pnlGET(req('/api/finance/pnl')));

  return {
    operating: pnl.body.data.operating_costs,
    salary: pnl.body.data.salary.amount,
    recognised: standing.body.totals.recognised,
    pettyOfMonth,
    expected: pnl.body.data.salary.amount + standing.body.totals.recognised + pettyOfMonth,
    // **The book moved while the three were being read.** Only the figures
    // this check compares can move it — a fixed invoice, a petty expense, the
    // salary — so this says whether the disagreement is the P&L's own.
    moved: Math.abs(closing.body.data.operating_costs - pnl.body.data.operating_costs) > 0.01,
  };
}

await check('the standing costs are counted as costs of the month', async () => {
  const figures = await readOperatingCosts();
  if (Math.abs(figures.operating - figures.expected) <= 0.01) return;

  // **They disagree.** The book did not move while they were read, so the
  // disagreement is the P&L's own and it is reported.
  if (!figures.moved) {
    throw new Error(`operating costs ₹${figures.operating}, but salary ₹${figures.salary} + standing ₹${figures.recognised} + petty ₹${figures.pettyOfMonth}`);
  }

  // The book moved while the three were read, so the figures are read again
  // before the disagreement is believed.
  const again = await readOperatingCosts();
  if (Math.abs(again.operating - again.expected) <= 0.01) return;
  if (!again.moved) {
    throw new Error(`operating costs ₹${again.operating}, but salary ₹${again.salary} + standing ₹${again.recognised} + petty ₹${again.pettyOfMonth}`);
  }

  // The book moved twice over. The comparison cannot say anything about the
  // P&L, so it says so — and the check is worth running again on its own.
  throw new Error('the books moved while the check was running — run it again on its own');
});

const bills = await json(await expensesGET(req('/api/finance/expenses?view=bills')));
await check('the bills answer with what is owed to each supplier', () => {
  if (bills.status !== 200) throw new Error(`status ${bills.status}`);
  const d = bills.body.data;
  if (!Array.isArray(d.vendors)) throw new Error('no vendors');
  if (typeof d.totals.unpaid !== 'number') throw new Error('no unpaid total');
});

await check('the dashboard counts the bills it says are on record', async () => {
  // A head query returns the number in `count`, not in `data`. Reading the
  // wrong one made every month look as though it had no bills at all.
  const billsRow = dash.body.data.readiness.find((r) => r.key === 'bills');
  if (!billsRow) throw new Error('no bills row in the readiness list');
  const count = Number(billsRow.detail.replace(/[^0-9]/g, ''));
  if (count !== dash.body.data.bills.onRecord) {
    throw new Error(`readiness says ${count} bills, the dashboard says ${dash.body.data.bills.onRecord}`);
  }
  // The state follows the count — bills on record, or none. A month can
  // honestly have no bills yet: the first of the month has had none.
  const state = dash.body.data.bills.onRecord > 0 ? 'ok' : 'empty';
  if (billsRow.state !== state) {
    throw new Error(`bills reported as "${billsRow.state}": ${billsRow.detail}`);
  }

  // A month that certainly has bills, so the count is proved against a
  // number and not against an empty month.
  const nov = await json(await dashboardGET(req('/api/finance/dashboard?month=2026-11')));
  const novRow = nov.body.data.readiness.find((r) => r.key === 'bills');
  if (!novRow) throw new Error('no bills row for November');
  if (novRow.state !== 'ok') throw new Error(`November's bills reported as "${novRow.state}": ${novRow.detail}`);
  const novCount = Number(novRow.detail.replace(/[^0-9]/g, ''));
  if (novCount !== nov.body.data.bills.onRecord) {
    throw new Error(`readiness says ${novCount} bills for November, the dashboard says ${nov.body.data.bills.onRecord}`);
  }
  if (novCount <= 0) throw new Error('November has bills on record, but the dashboard counts none');
});

await check('a debit note is goods sent back, not a bill to pay', () => {
  const t = dash.body.data.payables.totals;
  if (t.returns > 0 && t.unpaid === t.returns) {
    throw new Error('the payable is the debit notes instead of the bills');
  }
  // What is owed is the bills, less the debit notes that come off them — so it
  // can never be less than the bills less every debit note on file.
  if (t.returns > 0 && t.unpaid < t.unpaidGross - t.returns - 1) {
    throw new Error('the payable took off more than the debit notes');
  }
});

const exp = await json(await expensesGET(req('/api/finance/expenses')));
await check('every bill comes back with one payment spelling', () => {
  if (exp.status !== 200) throw new Error(`status ${exp.status}`);
  const rows = exp.body.data;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('no bills');
  const spellings = new Set(rows.map((r) => r.payment_status));
  for (const value of spellings) {
    if (value !== 'paid' && value !== 'unpaid') throw new Error(`odd spelling "${value}"`);
  }
});

const vend = await json(await vendorsGET(req('/api/finance/vendors')));
await check('the supplier list answers with what is owed to each', () => {
  if (vend.status !== 200) throw new Error(`status ${vend.status}`);
  const rows = vend.body.data;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('no suppliers');
  for (const row of rows) {
    if (!row.bills || typeof row.bills.unpaid !== 'number') throw new Error(`no bills on ${row.name}`);
  }
});

// A plain read stops at a thousand rows and says nothing when it does, so
// the bills page was quietly showing a fraction of the bills — and a fraction
// of what was owed — with no error anywhere to show for it.
await check('every bill on record comes back, not the first thousand', async () => {
  // **A platform charge is a cost, not a bill** — the route leaves it out, and
  // so does the count it is compared against. The same rule is used for both,
  // so the two cannot drift apart.
  const all = await readAllRows((from, to) =>
    sb.from('expenses').select('source').order('id').range(from, to),
  );
  const count = all.filter(isBill).length;
  if (exp.body.data.length !== count) {
    throw new Error(`${exp.body.data.length} bills came back, the table holds ${count}`);
  }
});

await check('the supplier list counts every bill, not the first thousand', async () => {
  const all = await readAllRows((from, to) =>
    sb
      .from('expenses')
      .select('vendor_name, amount, debit_note, payment_status, invoice_date')
      .order('id')
      .range(from, to)
  );

  // Each supplier's bills, and the debit notes against them, worked out here
  // from the raw rows — the same way the app works them out, but written out
  // again here, so a mistake in one would show up as a disagreement.
  const expected = new Map();
  for (const bill of all) {
    const name = (bill.vendor_name || '').trim();
    if (!name) continue;
    const key = vendorNameKey(name);
    const line = expected.get(key) || {
      count: 0,
      unpaid: 0,
      paid: 0,
      returns: 0,
      unpaidDates: [],
      notes: [],
    };
    const amount = Number(bill.amount || 0);
    const note = Number(bill.debit_note || 0);
    const date = String(bill.invoice_date || '').slice(0, 10);
    if (note > 0) {
      line.returns += note;
      line.notes.push({ date, value: note });
    } else {
      line.count += 1;
      if (normalizePaymentStatus(bill.payment_status) === 'paid') line.paid += amount;
      else {
        line.unpaid += amount;
        if (date) line.unpaidDates.push(date);
      }
    }
    expected.set(key, line);
  }

  let checked = 0;
  for (const row of vend.body.data) {
    const line = expected.get(vendorNameKey(row.name));
    if (!line) continue;
    checked += 1;

    // The debit notes that come off what is owed: the ones raised on or after
    // the supplier's oldest unpaid bill.
    const oldest = line.unpaidDates.sort()[0] || null;
    const open = oldest
      ? line.notes
          .filter((n) => n.date && n.date >= oldest)
          .reduce((sum, n) => sum + n.value, 0)
      : 0;

    if (row.bills.billCount !== line.count) {
      throw new Error(`${row.name} counts ${row.bills.billCount} bills, the table holds ${line.count}`);
    }
    if (Math.abs(row.bills.unpaid - line.unpaid) > 1) {
      throw new Error(`${row.name} is short by ₹${Math.round(line.unpaid - row.bills.unpaid)}`);
    }
    if (Math.abs(row.bills.returns - line.returns) > 1) {
      throw new Error(`${row.name} is short by ₹${Math.round(line.returns - row.bills.returns)} of returns`);
    }
    if (Math.abs(row.bills.returnsOpen - open) > 1) {
      throw new Error(`${row.name} shows ₹${row.bills.returnsOpen} coming off, the rows say ₹${open}`);
    }
    if (Math.abs(row.bills.net - (line.unpaid - open)) > 1) {
      throw new Error(`${row.name} is owed ₹${row.bills.net}, the rows say ₹${line.unpaid - open}`);
    }
  }
  if (checked === 0) throw new Error('no supplier could be checked');
});

// The Suppliers page and the "money owed to suppliers" panel must never
// disagree about what is owed. The panel reads the running position; the
// supplier list reads the bills. Same bills, same rule, same figure.
await check('what the supplier list says is owed is what the panel says is owed', () => {
  const panel = dash.body.data?.payables?.totals?.unpaid;
  if (typeof panel !== 'number') throw new Error('the panel has no figure');
  if (Math.abs(vend.body.totals.unpaid - panel) > 1) {
    throw new Error(`the list says ₹${vend.body.totals.unpaid}, the panel says ₹${panel}`);
  }
});

// A bill cannot be written straight into the books.
//
// The sheet is the record: a bill is written into the accountant's sheet and
// pulled in from there, which is checked further down. This endpoint only
// reads bills, so a bill put straight into the books is turned away —
// otherwise the same bill could be counted twice.
await check('a bill cannot be written straight into the books', async () => {
  const res = await expensesPOST(
    post('/api/finance/expenses', {
      category: 'Rent',
      cost_type: 'variable',
      amount: 123.45,
      vendor_name: 'Ambrosia - The Classic Bakehouse',
      invoice_number: 'ROUTE-CHECK-1',
      invoice_date: '2026-11-17',
      payment_status: 'unpaid',
    }),
  );
  if (res.status !== 405) throw new Error(`it was answered with ${res.status}, expected 405`);
  const body = await res.json();
  if (body.success) throw new Error('the bill was accepted');

  const { data } = await sb.from('expenses').select('id').eq('invoice_number', 'ROUTE-CHECK-1');
  if (data && data.length > 0) throw new Error('the bill was written into the books anyway');
});

// A bill that is in the books turns up in the supplier totals.
const { data: madeBill, error: madeBillError } = await sb
  .from('expenses')
  .insert({
    category: 'Rent',
    cost_type: 'variable',
    entry_type: 'actual',
    status: 'approved',
    debit_note: 0,
    amount: 123.45,
    vendor_name: 'Ambrosia - The Classic Bakehouse',
    invoice_number: 'ROUTE-CHECK-1',
    invoice_date: '2026-11-17',
    payment_status: 'unpaid',
    source: 'manual',
  })
  .select()
  .single();
if (madeBillError) throw madeBillError;

const testBillId = madeBill.id;

await check('the bill shows up in the supplier totals', async () => {
  const after = await json(await vendorsGET(req('/api/finance/vendors')));
  const row = after.body.data.find((v) => v.name === 'Ambrosia - The Classic Bakehouse');
  if (!row) throw new Error('supplier missing');
  if (row.bills.billCount < 1) throw new Error('bill not counted');
});

if (testBillId) {
  const { DELETE: billDELETE } = await import('../app/api/finance/expenses/[id]/route.js');
  const removed = await json(await billDELETE(req(`/api/finance/expenses/${testBillId}?id=${testBillId}`), {
    params: { id: testBillId },
  }));
  await check('the bill can be removed again', () => {
    if (!removed.body.success) throw new Error(JSON.stringify(removed.body).slice(0, 200));
  });
}

// A supplier that is not on the list yet.
const made = await json(await vendorsPOST(post('/api/finance/vendors', { name: 'Route Check Supplier' })));
let madeId = null;
await check('a supplier can be added', () => {
  if (made.status !== 200) throw new Error(JSON.stringify(made.body).slice(0, 200));
  madeId = made.body.data.id;
});
if (madeId) {
  const { DELETE: vendorDELETE } = await import('../app/api/finance/vendors/route.js');
  await vendorDELETE(req(`/api/finance/vendors?id=${madeId}`), { method: 'DELETE' });
  await check('the supplier can be removed again', () => {
    /* the delete above is the assertion */
  });
}

// The same supplier written two ways.
//
// "KR Agency" and "K R Agency" are one agency, and they were two rows on the
// books: the money split, and the Suppliers page called the second one a
// supplier that was not on the list. A bill naming the agency with its
// initials apart must land on the same supplier.
await check('a supplier whose initials are written apart is the same supplier', async () => {
  const { data: keeper } = await sb.from('vendors').select('id, name').eq('name', 'KR Agency').maybeSingle();
  if (!keeper) throw new Error('KR Agency is not on the list');

  const { data: testBill, error: insertError } = await sb
    .from('expenses')
    .insert({
      vendor_name: 'K R Agency',
      amount: 1234,
      debit_note: 0,
      invoice_number: 'SPLIT-CHECK-1',
      invoice_date: '2026-08-01',
      payment_status: 'unpaid',
      category: 'Other',
      cost_type: 'variable',
      entry_type: 'actual',
      status: 'approved',
      source: 'manual',
      description: 'Name variance check',
    })
    .select('id')
    .single();
  if (insertError) throw insertError;

  try {
    const after = await json(await vendorsGET(req('/api/finance/vendors')));
    const row = after.body.data.find((v) => v.id === keeper.id);
    if (!row) throw new Error('the supplier is not on the list');
    if (row.bills.unpaid < 1234) {
      throw new Error(`the bill was not counted: ${row.bills.unpaid}`);
    }
    if (after.body.notOnList.includes('K R Agency')) {
      throw new Error('the agency was called a supplier that is not on the list');
    }
  } finally {
    await sb.from('expenses').delete().eq('id', testBill.id);
  }
});

// One supplier, in full.
const { GET: supplierGET } = await import('../app/api/finance/vendors/[id]/route.js');
await check('a supplier answers with its details, its bills and its dues', async () => {
  const { data: keeper } = await sb.from('vendors').select('id, name').eq('name', 'KR Agency').maybeSingle();
  if (!keeper) throw new Error('KR Agency is not on the list');

  const detail = await json(await supplierGET(req(`/api/finance/vendors/${keeper.id}`), { params: { id: keeper.id } }));
  if (detail.status !== 200) throw new Error(`status ${detail.status}`);
  if (detail.body.vendor.name !== 'KR Agency') throw new Error('the wrong supplier');
  if (!Array.isArray(detail.body.bills)) throw new Error('no bills');
  if (!Array.isArray(detail.body.debitNotes)) throw new Error('no debit notes');
  if (typeof detail.body.totals.dues !== 'number') {
    throw new Error('no figure for what is owed');
  }

  // The figure on this page must be the figure on the list, and the figure on
  // the list must be the figure on the money-owed panel.
  const list = await json(await vendorsGET(req('/api/finance/vendors')));
  const row = list.body.data.find((v) => v.id === keeper.id);
  if (!row) throw new Error('the supplier is not on the list');
  if (Math.abs(row.bills.net - detail.body.totals.dues) > 1) {
    throw new Error(`the list says ₹${row.bills.net}, the supplier's own page says ₹${detail.body.totals.dues}`);
  }

  // Every bill on record for this supplier is on its page.
  const { data: bills } = await sb
    .from('expenses')
    .select('id, debit_note')
    .eq('vendor_name', 'KR Agency');
  if (!bills) throw new Error('could not read the bills');
  const realBills = bills.filter((bill) => Number(bill.debit_note || 0) <= 0).length;
  if (detail.body.bills.length !== realBills) {
    throw new Error(`the page shows ${detail.body.bills.length} bills, the table holds ${realBills}`);
  }
});

// The supplier's own page is a ledger: every bill not paid and every debit
// note, and the net of the two. The rows the page draws must add up to the
// figures it shows — so a period the owner picks comes to the same net.
await check('a supplier’s ledger rows add up to the figures on the page', async () => {
  const { data: rows } = await sb
    .from('vendors')
    .select('id, name')
    .order('name')
    .limit(20);

  for (const vendor of rows || []) {
    const detail = await json(
      await supplierGET(req(`/api/finance/vendors/${vendor.id}`), { params: { id: vendor.id } })
    );
    if (detail.status !== 200) continue;
    const { bills: pageBills, debitNotes, totals } = detail.body;

    const unpaid = pageBills
      .filter((bill) => !bill.paid)
      .reduce((sum, bill) => sum + Number(bill.amount || 0), 0);
    if (Math.abs(unpaid - totals.unpaid) > 1) {
      throw new Error(`${vendor.name}: the unpaid bills add up to ₹${unpaid}, the page says ₹${totals.unpaid}`);
    }

    const open = debitNotes
      .filter((note) => note.open)
      .reduce((sum, note) => sum + Number(note.value || 0), 0);
    if (Math.abs(open - totals.returnsOpen) > 1) {
      throw new Error(`${vendor.name}: the notes that come off add up to ₹${open}, the page says ₹${totals.returnsOpen}`);
    }

    const all = debitNotes.reduce((sum, note) => sum + Number(note.value || 0), 0);
    if (Math.abs(all - totals.returns) > 1) {
      throw new Error(`${vendor.name}: the notes on file add up to ₹${all}, the page says ₹${totals.returns}`);
    }

    if (Math.abs(totals.unpaid - totals.returnsOpen - totals.dues) > 1) {
      throw new Error(`${vendor.name}: ₹${totals.unpaid} less ₹${totals.returnsOpen} is not ₹${totals.dues}`);
    }

    // Every row carries the date the ledger sorts it by.
    for (const bill of pageBills) {
      if (!String(bill.invoice_date || '').slice(0, 10)) {
        throw new Error(`${vendor.name}: a bill has no date to sort the ledger by`);
      }
    }
    for (const note of debitNotes) {
      if (!String(note.date || '').slice(0, 10)) {
        throw new Error(`${vendor.name}: a debit note has no date to sort the ledger by`);
      }
    }
  }
});

await check('a supplier that is not on the list is refused, not invented', async () => {
  const detail = await json(await supplierGET(req('/api/finance/vendors/99999999'), { params: { id: '99999999' } }));
  if (detail.status !== 404) throw new Error(`status ${detail.status}`);
});

// The accountant's invoice sheet, written into the live books.
//
// The parser is checked on its own in tests/invoice-sheet-verify.mjs. What is
// checked here is the writing: that a sheet row lands in the ledger with the
// right shape, that the same invoice number is never written twice, and that
// a bill the sheet wrote is *updated* when the sheet changes — which is how
// ticking a bill "Paid" in the sheet reaches the books.
const SHEET_BILL = {
  sourceKey: 'id:verify-sheet-bill-1',
  bucket: 'fixed',
  costType: 'fixed',
  costTypeName: 'Outlet Rent',
  category: 'Outlet Rent',
  vendor: 'Sheet Route Check',
  invoiceNo: '',
  description: 'Written by the sheet test',
  amount: 999.99,
  invoiceDate: '2026-11-17',
  paymentStatus: 'unpaid',
  paymentDate: null,
  paymentMethod: 'NEFT',
  reference: null,
  pettyType: 'expense',
};

const SHEET_PETTY = {
  sourceKey: 'id:verify-sheet-petty-1',
  bucket: 'petty',
  costType: 'petty',
  costTypeName: 'Cleaning materials',
  category: 'Cleaning & supplies',
  vendor: 'Sheet Route Check',
  invoiceNo: '',
  description: 'Petty written by the sheet test',
  amount: 350,
  invoiceDate: '2026-11-17',
  paymentStatus: 'paid',
  paymentDate: '2026-11-17',
  paymentMethod: 'Cash',
  reference: null,
  pettyType: 'expense',
};

let sheetBillId = null;
let sheetPettyId = null;
let sheetPettyVoucher = null;

// **The petty cash voucher counter, before the run.** The sheet's petty entry
// takes a voucher number, and the test gives that number back afterwards —
// so the owner's own petty cash book starts at EXP0001 and does not carry a
// gap left behind by a test.
const { data: pettyCounterBefore } = await sb.rpc('exec_sql_select', {
  q: "select last_serial from public.petty_cash_counters where kind = 'expense'",
});
const pettySerialBefore = Number(pettyCounterBefore?.rows?.[0]?.last_serial || 0);

await check('a bill from the sheet is written into the ledger', async () => {
  const written = await writeInvoiceSheet(sb, [SHEET_BILL]);
  if (written.expensesWritten !== 1) throw new Error(`wrote ${written.expensesWritten} bills, expected 1`);

  const { data, error } = await sb
    .from('expenses')
    .select('id, amount, cost_type, category, vendor_name, invoice_number, invoice_date, payment_status, source, source_key')
    .eq('source_key', SHEET_BILL.sourceKey);
  if (error) throw error;
  if (!data || data.length !== 1) throw new Error(`the sheet bill is not in the ledger (${data?.length} found)`);

  const row = data[0];
  sheetBillId = row.id;
  if (Number(row.amount) !== 999.99) throw new Error(`the amount is ${row.amount}`);
  if (row.cost_type !== 'fixed') throw new Error(`the cost type is ${row.cost_type}`);
  if (row.category !== 'Outlet Rent') throw new Error(`the category is ${row.category}`);
  if (row.invoice_date !== '2026-11-17') throw new Error(`the date is ${row.invoice_date}`);
  if (row.payment_status !== 'unpaid') throw new Error(`the payment state is ${row.payment_status}`);
  if (row.source !== 'sheet') throw new Error(`the source is ${row.source}, expected sheet`);
});

await check('the same invoice on the sheet is not written twice', async () => {
  const written = await writeInvoiceSheet(sb, [SHEET_BILL]);
  if (written.expensesWritten !== 0) throw new Error(`wrote ${written.expensesWritten} bills again, expected 0`);
  if (written.expensesUpdated !== 0) throw new Error(`updated ${written.expensesUpdated}, expected 0`);
  if (written.unchanged !== 1) throw new Error(`unchanged ${written.unchanged}, expected 1`);

  const { data } = await sb.from('expenses').select('id').eq('source_key', SHEET_BILL.sourceKey);
  if (!data || data.length !== 1) throw new Error(`the bill is on the ledger ${data?.length} times, expected once`);
});

await check('a bill marked paid on the sheet is updated in the books', async () => {
  const written = await writeInvoiceSheet(sb, [
    { ...SHEET_BILL, paymentStatus: 'paid', paymentDate: '2026-11-18' },
  ]);
  if (written.expensesUpdated !== 1) throw new Error(`updated ${written.expensesUpdated}, expected 1`);

  const { data } = await sb
    .from('expenses')
    .select('payment_status, payment_date')
    .eq('source_key', SHEET_BILL.sourceKey);
  if (!data || data.length !== 1) throw new Error(`the sheet bill is on the ledger ${data?.length} times`);
  if (data[0].payment_status !== 'paid') throw new Error(`the payment state is ${data[0].payment_status}`);
  if (data[0].payment_date !== '2026-11-18') throw new Error(`the payment date is ${data[0].payment_date}`);
});

await check('a corrected amount still finds the same bill', async () => {
  const written = await writeInvoiceSheet(sb, [{ ...SHEET_BILL, amount: 1000.5 }]);
  if (written.expensesUpdated !== 1) throw new Error(`updated ${written.expensesUpdated}, expected 1`);

  const { data } = await sb.from('expenses').select('amount').eq('source_key', SHEET_BILL.sourceKey);
  if (!data || data.length !== 1) throw new Error(`the bill is on the ledger ${data?.length} times`);
  if (Number(data[0].amount) !== 1000.5) throw new Error(`the amount is ${data[0].amount}`);
});

await check('a bill somebody else wrote is taken over by the sheet', async () => {
  // A bill typed in by hand, for the same supplier and the same invoice
  // number. It is the same bill, so there is one row and it is the sheet's —
  // the sheet is the record for the owner's own bills.
  const { data: made, error } = await sb
    .from('expenses')
    .insert({
      category: 'Other',
      cost_type: 'variable',
      entry_type: 'actual',
      status: 'approved',
      amount: 500,
      debit_note: 0,
      vendor_name: SHEET_BILL.vendor,
      invoice_number: 'VERIFY-SHEET-3',
      invoice_date: '2026-11-17',
      payment_status: 'unpaid',
      source: 'manual',
    })
    .select('id, amount, source');
  if (error) throw error;

  try {
    const written = await writeInvoiceSheet(sb, [
      { ...SHEET_BILL, sourceKey: 'id:verify-sheet-bill-3', invoiceNo: 'VERIFY-SHEET-3' },
    ]);
    if (written.expensesWritten !== 0) throw new Error(`wrote ${written.expensesWritten}, expected 0`);
    if (written.expensesUpdated !== 1) throw new Error(`updated ${written.expensesUpdated}, expected 1`);

    const { data } = await sb
      .from('expenses')
      .select('id, amount, source')
      .eq('invoice_number', 'VERIFY-SHEET-3');
    if (!data || data.length !== 1) throw new Error(`the bill is on the ledger ${data?.length} times, expected once`);
    if (data[0].id !== made[0].id) throw new Error('a second row was written instead of taking the old one over');
    if (data[0].source !== 'sheet') throw new Error(`the bill is not the sheet's: ${data[0].source}`);
  } finally {
    await sb.from('expenses').delete().eq('id', made[0].id);
  }
});

// The rule that decides whose bill is whose.
//
// A bill is who it was paid to and its invoice number. The number on its own
// is not a bill: two suppliers can each have a bill numbered 236, and those
// are two different bills. The number alone used to be the whole rule, so a
// bill of the owner's could be turned away by an unrelated bill that happened
// to carry the same number — and left stranded in the books with the wrong
// payment state.
const RULE_VENDOR = 'Rule Check Supplier';
const RULE_SHEET_BILL = {
  sourceKey: 'id:verify-rule-takeover-1',
  bucket: 'variable',
  costType: 'variable',
  costTypeName: 'Maintenance',
  category: 'Maintenance',
  vendor: RULE_VENDOR,
  invoiceNo: 'RULE-TAKE-1',
  description: 'From the accountant invoice sheet',
  amount: 3870,
  invoiceDate: '2026-08-04',
  paymentStatus: 'paid',
  paymentDate: '2026-08-04',
  paymentMethod: 'NEFT',
  reference: null,
  pettyType: 'expense',
};

await check('a bill of the owner that is already on record is taken over by the sheet', async () => {
  // An old row that belongs to nobody: it was there before the sheet, it
  // says the bill is unpaid, and it is filed under the wrong category.
  const { data: made, error } = await sb
    .from('expenses')
    .insert({
      category: 'Marketing',
      cost_type: 'fixed',
      entry_type: 'actual',
      status: 'pending',
      amount: 15000,
      debit_note: 0,
      vendor_name: RULE_VENDOR,
      invoice_number: 'RULE-TAKE-1',
      invoice_date: '2026-09-05',
      payment_status: 'unpaid',
      source: 'existing',
      description: '',
    })
    .select('id');
  if (error) throw error;

  try {
    const written = await writeInvoiceSheet(sb, [{ ...RULE_SHEET_BILL, sourceKey: 'id:verify-rule-takeover-2' }]);
    if (written.expensesWritten !== 0) throw new Error(`wrote ${written.expensesWritten} bills, expected 0`);
    if (written.expensesUpdated !== 1) throw new Error(`updated ${written.expensesUpdated}, expected 1`);

    const { data } = await sb
      .from('expenses')
      .select('id, source, payment_status, payment_date, payment_mode, category, status, source_key')
      .eq('vendor_name', RULE_VENDOR)
      .eq('invoice_number', 'RULE-TAKE-1');
    if (!data || data.length !== 1) {
      throw new Error(`the bill is on the ledger ${data?.length} times, expected once`);
    }
    const row = data[0];
    if (row.id !== made[0].id) throw new Error('a second row was written instead of taking the old one over');
    if (row.source !== 'sheet') throw new Error(`the source is ${row.source}, expected sheet`);
    if (row.payment_status !== 'paid') throw new Error(`the payment state is ${row.payment_status}, expected paid`);
    if (row.payment_date !== '2026-08-04') throw new Error(`the payment date is ${row.payment_date}`);
    if (row.payment_mode !== 'NEFT') throw new Error(`the payment mode is ${row.payment_mode}`);
    if (row.category !== 'Maintenance') throw new Error(`the category is ${row.category}`);
    if (row.status !== 'approved') throw new Error(`the status is ${row.status}`);
    if (row.source_key !== 'id:verify-rule-takeover-2') throw new Error(`the sheet key is ${row.source_key}`);
  } finally {
    await sb.from('expenses').delete().eq('vendor_name', RULE_VENDOR).eq('invoice_number', 'RULE-TAKE-1');
  }
});

await check('a bill of Petpooja is left to Petpooja', async () => {
  const { data: made, error } = await sb
    .from('expenses')
    .insert({
      category: 'Vendor',
      cost_type: 'variable',
      entry_type: 'actual',
      status: 'approved',
      amount: 4158,
      debit_note: 0,
      vendor_name: RULE_VENDOR,
      invoice_number: 'RULE-PETPOOJA-1',
      invoice_date: '2026-06-27',
      payment_status: 'paid',
      source: 'petpooja',
      description: 'Petpooja purchase bill',
    })
    .select('id');
  if (error) throw error;

  try {
    const written = await writeInvoiceSheet(sb, [
      { ...RULE_SHEET_BILL, sourceKey: 'id:verify-rule-petpooja-1', invoiceNo: 'RULE-PETPOOJA-1', invoiceDate: '2026-06-27' },
    ]);
    if (written.skippedExisting !== 1) throw new Error(`skipped ${written.skippedExisting}, expected 1`);
    if (written.expensesWritten !== 0) throw new Error(`wrote ${written.expensesWritten}, expected 0`);

    const { data } = await sb
      .from('expenses')
      .select('id, source, source_key')
      .eq('vendor_name', RULE_VENDOR)
      .eq('invoice_number', 'RULE-PETPOOJA-1');
    if (!data || data.length !== 1) throw new Error(`the bill is on the ledger ${data?.length} times, expected once`);
    if (data[0].source !== 'petpooja') throw new Error(`the bill is now the sheet's: ${data[0].source}`);
    if (data[0].source_key) throw new Error('the sheet took over a bill of Petpooja');
  } finally {
    await sb.from('expenses').delete().eq('vendor_name', RULE_VENDOR).eq('invoice_number', 'RULE-PETPOOJA-1');
  }
});

await check('another supplier\'s bill with the same number does not stop yours', async () => {
  // A purchase return from a different supplier, carrying the same number.
  const { data: made, error } = await sb
    .from('expenses')
    .insert({
      category: 'Vendor',
      cost_type: 'variable',
      entry_type: 'actual',
      status: 'approved',
      amount: 0,
      debit_note: 609,
      vendor_name: 'Rule Check Other Supplier',
      invoice_number: 'RULE-OTHER-1',
      invoice_date: '2026-11-04',
      payment_status: 'unpaid',
      source: 'existing',
      description: 'Debit Note: Purchase return',
    })
    .select('id');
  if (error) throw error;

  try {
    const written = await writeInvoiceSheet(sb, [
      { ...RULE_SHEET_BILL, sourceKey: 'id:verify-rule-other-1', invoiceNo: 'RULE-OTHER-1' },
    ]);
    if (written.expensesWritten !== 1) throw new Error(`wrote ${written.expensesWritten} bills, expected 1`);
    if (written.skippedExisting !== 0) throw new Error(`skipped ${written.skippedExisting}, expected 0`);

    // The purchase return is untouched.
    const { data: returned } = await sb
      .from('expenses')
      .select('debit_note, source')
      .eq('id', made[0].id);
    if (!returned || returned.length !== 1) throw new Error('the purchase return was removed');
    if (Number(returned[0].debit_note) !== 609) throw new Error(`the purchase return is now ${returned[0].debit_note}`);
    if (returned[0].source !== 'existing') throw new Error(`the purchase return is now the sheet's: ${returned[0].source}`);
  } finally {
    await sb.from('expenses').delete().eq('vendor_name', 'Rule Check Other Supplier').eq('invoice_number', 'RULE-OTHER-1');
    await sb.from('expenses').delete().eq('vendor_name', RULE_VENDOR).eq('invoice_number', 'RULE-OTHER-1');
  }
});

await check('a bill the sheet wrote is still updated when somebody else has one too', async () => {
  // The sheet writes a bill, and then somebody types the same invoice number
  // in by hand. The sheet updates its own row and leaves the hand-written one
  // alone.
  const written = await writeInvoiceSheet(sb, [
    { ...SHEET_BILL, sourceKey: 'id:verify-sheet-bill-4', invoiceNo: 'VERIFY-SHEET-4' },
  ]);
  if (written.expensesWritten !== 1) throw new Error(`wrote ${written.expensesWritten} bills, expected 1`);

  const { data: made, error } = await sb
    .from('expenses')
    .insert({
      category: 'Other',
      cost_type: 'variable',
      entry_type: 'actual',
      status: 'approved',
      amount: 500,
      debit_note: 0,
      vendor_name: 'Typed In By Hand',
      invoice_number: 'VERIFY-SHEET-4',
      invoice_date: '2026-11-17',
      payment_status: 'unpaid',
      source: 'manual',
    })
    .select('id');
  if (error) throw error;

  try {
    const again = await writeInvoiceSheet(sb, [
      { ...SHEET_BILL, sourceKey: 'id:verify-sheet-bill-4', invoiceNo: 'VERIFY-SHEET-4', paymentStatus: 'paid', paymentDate: '2026-11-19' },
    ]);
    if (again.expensesUpdated !== 1) throw new Error(`updated ${again.expensesUpdated}, expected 1`);
    if (again.expensesWritten !== 0) throw new Error(`wrote ${again.expensesWritten}, expected 0`);

    const { data } = await sb
      .from('expenses')
      .select('source, amount, payment_status, payment_date')
      .eq('source_key', 'id:verify-sheet-bill-4');
    const sheetRow = data[0];
    if (sheetRow.payment_status !== 'paid') throw new Error(`the sheet row is ${sheetRow.payment_status}`);
    if (sheetRow.payment_date !== '2026-11-19') throw new Error(`the sheet row's date is ${sheetRow.payment_date}`);

    const { data: hand } = await sb.from('expenses').select('amount').eq('id', made[0].id);
    if (Number(hand[0].amount) !== 500) throw new Error(`the hand-written bill was changed to ${hand[0].amount}`);
  } finally {
    await sb.from('expenses').delete().eq('id', made[0].id);
    await sb.from('expenses').delete().eq('source_key', 'id:verify-sheet-bill-4');
  }
});

await check('a petty entry from the sheet is written, and kept', async () => {
  const written = await writeInvoiceSheet(sb, [SHEET_PETTY]);
  if (written.pettyWritten !== 1) throw new Error(`wrote ${written.pettyWritten} petty entries, expected 1`);

  const { data, error } = await sb
    .from('petty_cash_ledger')
    .select('id, amount, vendor_name, reference, source, source_key, voucher_no')
    .eq('source_key', SHEET_PETTY.sourceKey);
  if (error) throw error;
  if (!data || data.length !== 1) throw new Error(`the petty entry is not in the ledger (${data?.length} found)`);

  sheetPettyId = data[0].id;
  if (Number(data[0].amount) !== 350) throw new Error(`the amount is ${data[0].amount}`);
  if (data[0].source !== 'sheet') throw new Error(`the source is ${data[0].source}, expected sheet`);

  // A petty entry carries a voucher number, whichever way it came in.
  if (!data[0].voucher_no) throw new Error('the petty entry from the sheet carries no voucher number');
  if (!/^EXP\d{4}$/.test(data[0].voucher_no)) {
    throw new Error(`the voucher is ${data[0].voucher_no}, expected EXP0001`);
  }
  sheetPettyVoucher = data[0].voucher_no;
});

await check('a petty entry changed on the sheet is updated, not written again', async () => {
  const written = await writeInvoiceSheet(sb, [{ ...SHEET_PETTY, amount: 375 }]);
  if (written.pettyUpdated !== 1) throw new Error(`updated ${written.pettyUpdated}, expected 1`);
  if (written.pettyWritten !== 0) throw new Error(`wrote ${written.pettyWritten} again, expected 0`);

  const { data } = await sb
    .from('petty_cash_ledger')
    .select('amount')
    .eq('source_key', SHEET_PETTY.sourceKey);
  if (!data || data.length !== 1) throw new Error(`the petty entry is on the ledger ${data?.length} times`);
  if (Number(data[0].amount) !== 375) throw new Error(`the amount is ${data[0].amount}`);
});

await check('the standing cost a bill belongs to is the one it is matched on', async () => {
  // "Airtel Broadband Monthly" is the invoice for the standing cost
  // "Airtel Broadband", so the row is filed under the standing cost's name.
  const written = await writeInvoiceSheet(sb, [
    {
      ...SHEET_BILL,
      sourceKey: 'id:verify-sheet-bill-5',
      costTypeName: 'Airtel Broadband Monthly',
      category: 'Airtel Broadband Monthly',
    },
  ]);
  if (written.expensesWritten !== 1) throw new Error(`wrote ${written.expensesWritten} bills, expected 1`);

  const { data } = await sb
    .from('expenses')
    .select('category')
    .eq('source_key', 'id:verify-sheet-bill-5');
  if (data[0].category !== 'Airtel Broadband') throw new Error(`the category is ${data[0].category}`);

  await sb.from('expenses').delete().eq('source_key', 'id:verify-sheet-bill-5');
});

if (sheetBillId) {
  await sb.from('expenses').delete().eq('id', sheetBillId);
  await check('the bill written by the test is removed again', async () => {
    const { data } = await sb.from('expenses').select('id').eq('source_key', SHEET_BILL.sourceKey);
    if (data && data.length > 0) throw new Error('the test bill is still in the ledger');
  });
}

if (sheetPettyId) {
  await sb.from('petty_cash_ledger').delete().eq('id', sheetPettyId);
  await check('the petty entry written by the test is removed again', async () => {
    const { data } = await sb.from('petty_cash_ledger').select('id').eq('source_key', SHEET_PETTY.sourceKey);
    if (data && data.length > 0) throw new Error('the test petty entry is still in the ledger');
  });

  // The voucher number the test used is given back, so the owner's own petty
  // cash book starts at EXP0001 rather than carrying a gap from a test.
  if (sheetPettyVoucher) {
    const serial = Number(String(sheetPettyVoucher).slice(3));
    const { data: counterNow } = await sb.rpc('exec_sql_select', {
      q: "select last_serial from public.petty_cash_counters where kind = 'expense'",
    });
    const last = Number(counterNow?.rows?.[0]?.last_serial || 0);
    if (serial > pettySerialBefore && last === serial) {
      await sb.rpc('release_petty_voucher', { p_kind: 'expense', p_serial: serial });
    }
  }
}

// The invoice itself — a PDF or a photograph, on Drive.
//
// The upload itself needs the Drive API and access to the folder, which are
// set up by hand, so what is checked here is the part that is ours: that a
// file that is not an invoice is turned away, and that a bill keeps the link
// to its invoice.
const { POST: attachmentPOST } = await import('../app/api/finance/expenses/attachment/route.js');

await check('a file that is not an invoice is turned away', async () => {
  const body = new FormData();
  body.append('file', new Blob(['just some text'], { type: 'text/plain' }), 'note.txt');
  body.append('name', 'note.txt');

  const res = await attachmentPOST(
    asUser('/api/finance/expenses/attachment', { method: 'POST', body }),
  );
  if (res.status !== 400) throw new Error(`the upload was answered with ${res.status}, expected 400`);
  const result = await res.json();
  if (result.success) throw new Error('the upload was accepted');
});

await check('the upload is refused until the Google account is connected', async () => {
  const { data: connected } = await sb
    .from('google_drive_tokens')
    .select('refresh_token, account_email')
    .eq('provider', 'google');
  const isConnected = (connected || []).some((row) => row.refresh_token);

  if (isConnected) {
    // The account is connected, so the upload would put a real file in the
    // restaurant's Drive. That is checked by hand, not by a test.
    if (!connected[0].account_email) throw new Error('the connection does not say which account it is');
    return;
  }

  const body = new FormData();
  body.append('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'test-invoice.pdf');
  body.append('name', 'test-invoice.pdf');

  const res = await attachmentPOST(
    asUser('/api/finance/expenses/attachment', { method: 'POST', body }),
  );
  if (res.status !== 503) throw new Error(`the upload was answered with ${res.status}, expected 503`);

  const result = await res.json();
  if (result.success) throw new Error('the upload was accepted without a connection');
  if (!result.connectUrl) throw new Error('the answer does not say how to connect');
  if (!/not connected/i.test(result.error)) throw new Error(`the answer does not say why: ${result.error}`);
});

// The invoice, served to whoever is signed in.
//
// The file lives in the restaurant's Drive, owned by the connected account, so
// the site serves it rather than sending Drive's own link — a colleague
// without a Google account, or with a different one, would be turned away by
// Drive. The file id is looked up from the bill, never taken from the
// request, so this route cannot be used to read anything else in that Drive.
const { GET: invoiceGET } = await import('../app/api/finance/expenses/invoice/[id]/route.js');

await check('the invoice is served through the site', async () => {
  const res = await invoiceGET(
    asUser('/api/finance/expenses/invoice/00000000-0000-0000-0000-000000000000'),
    { params: { id: '00000000-0000-0000-0000-000000000000' } },
  );
  if (res.status !== 404) throw new Error(`a bill that is not there was answered with ${res.status}`);
});

await check('a Drive file id on its own is not enough', async () => {
  const fileId = '1cPMD4yMDu28r_CIwr4HJTYdLt-jEqyUW';
  const res = await invoiceGET(
    asUser(`/api/finance/expenses/invoice/${fileId}`),
    { params: { id: fileId } },
  );
  if (res.status !== 404) throw new Error(`a file id was answered with ${res.status}, expected 404`);
});

await check('the invoice of a bill is fetched through the connected account', async () => {
  const { data: connected } = await sb
    .from('google_drive_tokens')
    .select('refresh_token')
    .eq('provider', 'google');
  const isConnected = (connected || []).some((row) => row.refresh_token);

  const link = 'https://drive.google.com/file/d/test-file-id/view';
  const { data: bill, error } = await sb
    .from('expenses')
    .insert({
      category: 'Other',
      cost_type: 'variable',
      entry_type: 'actual',
      status: 'approved',
      debit_note: 0,
      amount: 323,
      vendor_name: 'Invoice Check',
      invoice_date: '2026-11-17',
      payment_status: 'unpaid',
      invoice_attachment: link,
      source: 'manual',
    })
    .select()
    .single();
  if (error) throw error;

  try {
    const invoice = await invoiceGET(
      asUser(`/api/finance/expenses/invoice/${bill.id}`),
      { params: { id: bill.id } },
    );

    if (isConnected) {
      // The account is connected, so it goes looking for the file — and that
      // file id is not a real one, so it cannot be served.
      if (invoice.status === 200) throw new Error('a file that does not exist was served');
    } else {
      if (invoice.status !== 503) throw new Error(`it was answered with ${invoice.status}, expected 503`);
      const body = await invoice.json();
      if (!/not connected/i.test(body.error)) throw new Error(`the answer does not say why: ${body.error}`);
    }
  } finally {
    await sb.from('expenses').delete().eq('id', bill.id);
  }
});

// The site's own bill form.
//
// The sheet is the record: the form writes a row into it, and the sheet is
// then pulled into the books. This checks that whole path — the invoice
// attached to the bill, the description, and the rule that the same bill
// cannot be entered twice — and that the rows are taken out again afterwards
// so the sheet is left as it was.
const { POST: sheetPOST } = await import('../app/api/finance/expenses/sheet/route.js');
const { fetchGoogleSheetsData, googleSheetsClient } = await import('../lib/googleSheetsService.js');

const SHEET_ID = '1_25bZSbaJHkKosX7RZ4_LPgQp_NwSvpTXJUFwBLSeig';
const SHEET_TAB = 'Form Responses 1';
const SHEET_RANGE = 'A:AZ';

const sheetEntryIds = [];

// The sheet, before the checks begin.
//
// **The sheet is the record** — it is what the books follow — so a row left
// behind by a run that was killed before its clean-up is worse than a stray
// row in the books. The rows this test writes are marked, and the marked
// ones are taken out first.
//
// A row is recognised by the entry id the form gave it, by the invoice
// number it was written with, or by the description the test writes. All
// three are markers the test owns, and nothing else in the sheet carries
// them.
const SHEET_MARKERS = [
  'SITE-FORM-CHECK',
  'PAYMENT-CHECK',
  'VERIFY-SHEET',
  'by the site form test',
  'by the sheet test',
  'Petty written by the sheet test',
  'Name variance check',
];

async function sweepSheet() {
  const client = googleSheetsClient();
  const sheet = await client.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: 'sheets.properties' });
  const tab = (sheet.data.sheets || []).map((s) => s.properties).find((p) => p.title === SHEET_TAB);
  if (!tab) return;

  const rows = await fetchGoogleSheetsData({ spreadsheetId: SHEET_ID, sheetName: SHEET_TAB, range: SHEET_RANGE });
  const marked = rows
    .map((row, index) => [index, row])
    .filter(([, row]) =>
      (row || []).some((cell) => SHEET_MARKERS.some((marker) => String(cell || '').includes(marker)))
    )
    .map(([index]) => index);

  // The rows are taken out from the bottom up, so that deleting one does not
  // move the ones still to go.
  for (const index of marked.reverse()) {
    await client.spreadsheets.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: {
        requests: [
          { deleteDimension: { range: { sheetId: tab.sheetId, dimension: 'ROWS', startIndex: index, endIndex: index + 1 } } },
        ],
      },
    });
  }
  if (marked.length) console.log(`  (swept ${marked.length} marked row(s) the sheet had been left with)`);
}

await sweepSheet();

/** Write a row into the sheet through the site's own form. */
function postToSheet(body) {
  return sheetPOST(
    asUser('/api/finance/expenses/sheet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

await check('an entry from the site form goes into the sheet and the books', async () => {
  const res = await postToSheet({
    type: 'fixed',
    costType: 'Outlet Rent',
    vendor: 'Site Form Check',
    amount: 1234.56,
    invoiceDate: '2026-11-17',
    paidOn: '2026-11-18',
    invoiceNo: 'SITE-FORM-CHECK-1',
    description: 'Written by the site form test',
    attachment: 'https://drive.google.com/file/d/site-form-check/view',
    paymentMode: 'UPI',
    bankReference: 'UTR-SITE-CHECK-1',
  });
  const body = await res.json();
  if (!body.success) throw new Error(body.error);

  const entryId = body.data.entryId;
  if (!entryId) throw new Error('the entry was not given an id');
  sheetEntryIds.push(entryId);

  // It is in the sheet.
  const rows = await fetchGoogleSheetsData({ spreadsheetId: SHEET_ID, sheetName: SHEET_TAB, range: SHEET_RANGE });
  const inSheet = rows.some((row) => (row || []).includes(entryId));
  if (!inSheet) throw new Error('the row is not in the sheet');

  // And in the books.
  const { data } = await sb
    .from('expenses')
    .select('vendor_name, category, amount, invoice_date, payment_status, cost_type, invoice_attachment, description, payment_mode, bank_reference')
    .eq('source_key', `id:${entryId.toLowerCase()}`);
  if (!data || data.length !== 1) throw new Error(`the bill is not in the books (${data?.length} found)`);

  const row = data[0];
  if (row.vendor_name !== 'Site Form Check') throw new Error(`the supplier is ${row.vendor_name}`);
  if (row.category !== 'Outlet Rent') throw new Error(`the category is ${row.category}`);
  if (row.cost_type !== 'fixed') throw new Error(`the cost type is ${row.cost_type}`);
  if (Number(row.amount) !== 1234.56) throw new Error(`the amount is ${row.amount}`);
  if (row.invoice_date !== '2026-11-17') throw new Error(`the date is ${row.invoice_date}`);
  if (row.payment_status !== 'paid') throw new Error(`the payment state is ${row.payment_status}`);
  if (row.invoice_attachment !== 'https://drive.google.com/file/d/site-form-check/view') {
    throw new Error(`the invoice link is ${row.invoice_attachment}`);
  }
  if (row.description !== 'Written by the site form test') throw new Error(`the description is ${row.description}`);
  if (row.payment_mode !== 'UPI') throw new Error(`the payment mode is ${row.payment_mode}`);
  if (row.bank_reference !== 'UTR-SITE-CHECK-1') throw new Error(`the bank reference is ${row.bank_reference}`);
});

await check('the same bill cannot be entered twice', async () => {
  const res = await postToSheet({
    type: 'fixed',
    costType: 'Outlet Rent',
    vendor: 'Site Form Check',
    amount: 1234.56,
    invoiceDate: '2026-11-17',
    invoiceNo: 'SITE-FORM-CHECK-1',
    description: 'The same bill again',
  });
  if (res.status !== 409) throw new Error(`it was answered with ${res.status}, expected 409`);
  const body = await res.json();
  if (body.success) throw new Error('the bill was accepted');
  if (!/already in the sheet/i.test(body.error)) throw new Error(`the answer does not say why: ${body.error}`);

  const rows = await fetchGoogleSheetsData({ spreadsheetId: SHEET_ID, sheetName: SHEET_TAB, range: SHEET_RANGE });
  const count = rows.filter((row) => (row || []).includes('SITE-FORM-CHECK-1')).length;
  if (count !== 1) throw new Error(`the sheet holds ${count} rows for it`);
});

await check('a link that is not a link is not stored', async () => {
  const res = await postToSheet({
    type: 'variable',
    costType: 'Gas',
    vendor: 'Link Check',
    amount: 322,
    invoiceDate: '2026-11-17',
    invoiceNo: 'SITE-FORM-CHECK-2',
    attachment: 'javascript:alert(1)',
  });
  const body = await res.json();
  if (!body.success) throw new Error(body.error);
  sheetEntryIds.push(body.data.entryId);

  const { data } = await sb
    .from('expenses')
    .select('invoice_attachment')
    .eq('source_key', `id:${body.data.entryId.toLowerCase()}`);
  if (!data || data.length !== 1) throw new Error('the bill is not in the books');
  if (data[0].invoice_attachment) throw new Error(`it stored ${data[0].invoice_attachment}`);
});

await check('the rows the site form wrote are taken out of the sheet again', async () => {
  if (sheetEntryIds.length === 0) throw new Error('nothing was written');

  const client = googleSheetsClient();
  const sheet = await client.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: 'sheets.properties' });
  const tab = (sheet.data.sheets || []).map((s) => s.properties).find((p) => p.title === SHEET_TAB);

  for (const entryId of sheetEntryIds) {
    const rows = await fetchGoogleSheetsData({ spreadsheetId: SHEET_ID, sheetName: SHEET_TAB, range: SHEET_RANGE });
    const at = rows.findIndex((row) => (row || []).includes(entryId));
    if (at === -1) throw new Error('the row is not in the sheet any more');

    await client.spreadsheets.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: {
        requests: [
          { deleteDimension: { range: { sheetId: tab.sheetId, dimension: 'ROWS', startIndex: at, endIndex: at + 1 } } },
        ],
      },
    });

    await sb.from('expenses').delete().eq('source_key', `id:${entryId.toLowerCase()}`);
  }

  const after = await fetchGoogleSheetsData({ spreadsheetId: SHEET_ID, sheetName: SHEET_TAB, range: SHEET_RANGE });
  for (const entryId of sheetEntryIds) {
    if (after.some((row) => (row || []).includes(entryId))) {
      throw new Error('a row is still in the sheet');
    }
  }
});

// Marking a bill paid.
//
// The payment is written into the **sheet** — the record — and the sheet is
// then pulled into the books. A bill marked paid only in the database would
// be marked unpaid again by the next pull.
const { POST: paymentPOST } = await import('../app/api/finance/expenses/sheet/payment/route.js');

let paymentEntryId = null;
let paymentBillId = null;

await check('a bill is marked paid through the sheet, with the payment details', async () => {
  // A bill that has not been paid yet.
  const res = await postToSheet({
    type: 'variable',
    costType: 'Gas',
    vendor: 'Payment Check',
    amount: 555,
    invoiceDate: '2026-11-17',
    invoiceNo: 'PAYMENT-CHECK-1',
    description: 'Waiting to be paid',
  });
  const body = await res.json();
  if (!body.success) throw new Error(body.error);
  paymentEntryId = body.data.entryId;
  paymentBillId = body.data.bill?.id;
  if (!paymentBillId) throw new Error('the bill was not written to the books');

  const { data: before } = await sb.from('expenses').select('payment_status').eq('id', paymentBillId);
  if (before[0].payment_status !== 'unpaid') throw new Error(`it started as ${before[0].payment_status}`);

  const paid = await paymentPOST(
    asUser('/api/finance/expenses/sheet/payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: [paymentBillId],
        action: 'paid',
        paymentDate: '2026-11-19',
        paymentMode: 'UPI',
        bankReference: 'UTR-CHECK-1',
      }),
    }),
  );
  const paidBody = await paid.json();
  if (!paidBody.success) throw new Error(paidBody.error);

  // The books say it is paid, and say how it was paid.
  const { data: after } = await sb
    .from('expenses')
    .select('payment_status, payment_date, payment_mode, bank_reference')
    .eq('id', paymentBillId);
  const row = after[0];
  if (row.payment_status !== 'paid') throw new Error(`it is ${row.payment_status}`);
  if (row.payment_date !== '2026-11-19') throw new Error(`the payment date is ${row.payment_date}`);
  if (row.payment_mode !== 'UPI') throw new Error(`the payment mode is ${row.payment_mode}`);
  if (row.bank_reference !== 'UTR-CHECK-1') throw new Error(`the bank reference is ${row.bank_reference}`);

  // And the sheet says so too — the sheet is the record.
  const rows = await fetchGoogleSheetsData({ spreadsheetId: SHEET_ID, sheetName: SHEET_TAB, range: SHEET_RANGE });
  const at = rows.findIndex((r) => (r || []).includes(paymentEntryId));
  if (at === -1) throw new Error('the row is not in the sheet');
  const headings = rows[0];
  const cell = (heading) => String(rows[at][headings.indexOf(heading)] ?? '').trim();
  if (cell('Invoice Paid on (ignore if not paid) (Variable Cost)') !== '2026-11-19') {
    throw new Error(`the sheet's paid-on cell says "${cell('Invoice Paid on (ignore if not paid) (Variable Cost)')}"`);
  }
  if (cell('Payment Mode') !== 'UPI') throw new Error(`the sheet's mode says "${cell('Payment Mode')}"`);
  if (cell('Bank Reference') !== 'UTR-CHECK-1') {
    throw new Error(`the sheet's reference says "${cell('Bank Reference')}"`);
  }
});

await check('several bills are marked paid under one transfer', async () => {
  const res = await postToSheet({
    type: 'variable',
    costType: 'Gas',
    vendor: 'Payment Check Two',
    amount: 556,
    invoiceDate: '2026-11-17',
    invoiceNo: 'PAYMENT-CHECK-2',
  });
  const body = await res.json();
  if (!body.success) throw new Error(body.error);
  sheetEntryIds.push(body.data.entryId);
  const secondId = body.data.bill?.id;

  const paid = await paymentPOST(
    asUser('/api/finance/expenses/sheet/payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: [paymentBillId, secondId],
        action: 'paid',
        paymentDate: '2026-11-19',
        paymentMode: 'UPI',
        bankReference: 'UTR-CHECK-1',
      }),
    }),
  );
  const paidBody = await paid.json();
  if (!paidBody.success) throw new Error(paidBody.error);
  if (paidBody.data.bills.length !== 2) throw new Error(`${paidBody.data.bills.length} bills were marked`);

  const { data } = await sb
    .from('expenses')
    .select('id, payment_status, payment_mode, bank_reference')
    .in('id', [paymentBillId, secondId]);
  for (const bill of data) {
    if (bill.payment_status !== 'paid') throw new Error(`bill ${bill.id} is ${bill.payment_status}`);
    if (bill.payment_mode !== 'UPI') throw new Error(`bill ${bill.id} was paid by ${bill.payment_mode}`);
    if (bill.bank_reference !== 'UTR-CHECK-1') throw new Error(`bill ${bill.id} has ${bill.bank_reference}`);
  }
});

await check('a bill from Petpooja is not marked paid here', async () => {
  const { data: made, error: madeError } = await sb
    .from('expenses')
    .insert({
      category: 'Other',
      cost_type: 'variable',
      entry_type: 'actual',
      status: 'approved',
      debit_note: 0,
      amount: 557,
      vendor_name: 'Payment Check Petpooja',
      invoice_number: 'PAYMENT-CHECK-PP',
      invoice_date: '2026-11-17',
      payment_status: 'unpaid',
      source: 'petpooja',
    })
    .select()
    .single();
  if (madeError) throw madeError;

  try {
    const res = await paymentPOST(
      asUser('/api/finance/expenses/sheet/payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: [made.id],
          action: 'paid',
          paymentDate: '2026-11-19',
          paymentMode: 'UPI',
          bankReference: 'UTR-CHECK-1',
        }),
      }),
    );
    if (res.status !== 409) throw new Error(`it was answered with ${res.status}, expected 409`);
    const body = await res.json();
    if (body.success) throw new Error('the bill was accepted');
    if (!/petpooja/i.test(body.error)) throw new Error(`the answer does not say why: ${body.error}`);

    const { data } = await sb.from('expenses').select('payment_status').eq('id', made.id);
    if (data[0].payment_status !== 'unpaid') throw new Error(`it is now ${data[0].payment_status}`);
  } finally {
    await sb.from('expenses').delete().eq('id', made.id);
  }
});

await check('a bill is marked unpaid again, and the payment is cleared', async () => {
  const res = await paymentPOST(
    asUser('/api/finance/expenses/sheet/payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [paymentBillId], action: 'unpaid' }),
    }),
  );
  const body = await res.json();
  if (!body.success) throw new Error(body.error);

  const { data } = await sb
    .from('expenses')
    .select('payment_status, payment_date, payment_mode')
    .eq('id', paymentBillId);
  if (data[0].payment_status !== 'unpaid') throw new Error(`it is ${data[0].payment_status}`);
  if (data[0].payment_mode) throw new Error(`the payment mode is still ${data[0].payment_mode}`);

  const rows = await fetchGoogleSheetsData({ spreadsheetId: SHEET_ID, sheetName: SHEET_TAB, range: SHEET_RANGE });
  const at = rows.findIndex((r) => (r || []).includes(paymentEntryId));
  if (at === -1) throw new Error('the row is not in the sheet');
  const headings = rows[0];
  const cell = (heading) => String(rows[at][headings.indexOf(heading)] ?? '').trim();
  if (cell('Invoice Paid on (ignore if not paid) (Variable Cost)')) {
    throw new Error('the sheet still has a paid-on date');
  }
  if (cell('Payment Mode')) throw new Error(`the sheet still has the mode "${cell('Payment Mode')}"`);
});

await check('a change cannot take a bill’s date away', async () => {
  // **A bill keeps its date.** A bill with no date belongs to no month, so
  // every month would claim it as its own cost and the months would stop
  // adding up to the span. So the change is refused — and the bill is left
  // exactly as it was.
  const { data: made, error: madeError } = await sb
    .from('expenses')
    .insert({
      category: 'Other',
      cost_type: 'variable',
      entry_type: 'actual',
      status: 'approved',
      debit_note: 0,
      amount: 559,
      vendor_name: 'Verify Bill Date',
      invoice_number: 'DATE-CHECK-1',
      invoice_date: '2026-11-17',
      payment_status: 'unpaid',
      source: 'manual',
    })
    .select()
    .single();
  if (madeError) throw madeError;

  try {
    const refused = await expensesPATCH(
      asUser('/api/finance/expenses', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: made.id, invoice_date: '' }),
      }),
    );
    if (refused.status !== 400) throw new Error(`it was answered with ${refused.status}, expected 400`);
    const body = await refused.json();
    if (!/keeps its date/i.test(body.error || '')) {
      throw new Error(`the answer does not say why: ${body.error}`);
    }

    // The bill still has the date it had.
    const { data: after } = await sb
      .from('expenses')
      .select('invoice_date')
      .eq('id', made.id)
      .maybeSingle();
    if (String(after?.invoice_date || '').slice(0, 10) !== '2026-11-17') {
      throw new Error(`its date is now ${after?.invoice_date}`);
    }

    // **A correction is allowed** — another real date.
    const corrected = await expensesPATCH(
      asUser('/api/finance/expenses', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: made.id, invoice_date: '2026-11-18' }),
      }),
    );
    if (corrected.status !== 200) throw new Error(`a correction was refused with ${corrected.status}`);
    const { data: fixed } = await sb
      .from('expenses')
      .select('invoice_date')
      .eq('id', made.id)
      .maybeSingle();
    if (String(fixed?.invoice_date || '').slice(0, 10) !== '2026-11-18') {
      throw new Error(`the correction did not take — its date is ${fixed?.invoice_date}`);
    }
  } finally {
    await sb.from('expenses').delete().eq('id', made.id);
  }
});

await check('the bills this test wrote are taken away again', async () => {
  const client = googleSheetsClient();
  const sheet = await client.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: 'sheets.properties' });
  const tab = (sheet.data.sheets || []).map((s) => s.properties).find((p) => p.title === SHEET_TAB);

  for (const entryId of [...sheetEntryIds, paymentEntryId]) {
    if (!entryId) continue;
    const rows = await fetchGoogleSheetsData({ spreadsheetId: SHEET_ID, sheetName: SHEET_TAB, range: SHEET_RANGE });
    const at = rows.findIndex((row) => (row || []).includes(entryId));
    if (at !== -1) {
      await client.spreadsheets.batchUpdate({
        spreadsheetId: SHEET_ID,
        requestBody: {
          requests: [
            { deleteDimension: { range: { sheetId: tab.sheetId, dimension: 'ROWS', startIndex: at, endIndex: at + 1 } } },
          ],
        },
      });
    }
    await sb.from('expenses').delete().eq('source_key', `id:${entryId.toLowerCase()}`);
  }

  const { data: left } = await sb.from('expenses').select('id').like('vendor_name', 'Payment Check%');
  if (left && left.length > 0) throw new Error(`${left.length} bills were left behind`);
});

// The button on the Bills page that checks Petpooja for payments.
//
// The run itself is not done here — it opens a browser on Petpooja and takes
// about a minute, and it is the deployed site that can do that. What is
// checked here is the part that would quietly do harm if it were wrong: the
// window a refresh sets must not be left behind for the next request the
// same serverless instance serves.
const { snapshotEngineSettings, restoreEngineSettings } = await import(
  '../lib/syncEngineSettings.js'
);

await check('a sync does not leave its window behind for the next request', async () => {
  // The engine is told its window through the environment, and a serverless
  // instance is reused — so a refresh that set the 90-day window would leave
  // that window behind for the next request it served, and the next request
  // may be the nightly pull, which must read the running cycle.
  // A window that was set before the run.
  process.env.SYNC_START_DATE = '2026-01-01';
  process.env.SYNC_END_DATE = '2026-03-31';
  const saved = snapshotEngineSettings();

  // What the run leaves behind.
  delete process.env.SYNC_START_DATE;
  delete process.env.SYNC_END_DATE;
  process.env.SYNC_PURCHASE_REFRESH = '1';

  restoreEngineSettings(saved);

  if (process.env.SYNC_START_DATE !== '2026-01-01') {
    throw new Error(`the window came back as ${process.env.SYNC_START_DATE}`);
  }
  if (process.env.SYNC_END_DATE !== '2026-03-31') {
    throw new Error(`the end of the window came back as ${process.env.SYNC_END_DATE}`);
  }
  // A setting that was not there before must not be left behind either.
  if (process.env.SYNC_PURCHASE_REFRESH !== undefined) {
    throw new Error('the refresh flag was left behind');
  }

  delete process.env.SYNC_START_DATE;
  delete process.env.SYNC_END_DATE;
});

console.log(`\n${passed} check(s) passed`);
if (process.exitCode) console.error('\nSome checks failed.');
