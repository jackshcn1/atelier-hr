/**
 * tests/edc-verify.mjs — the two card machines, and what they say about a day.
 *
 * The counter has two EDC machines, and each of them keeps its own list of the
 * payments it took. That list is the only place the money that really came in
 * by card or UPI is written down — Petpooja has no UPI column at all, and the
 * card total in Petpooja is what the cashier typed at day end.
 *
 * These checks cover:
 *
 *   - the rules — what counts as card, what counts as UPI, what counts as
 *     money at all, and which day a payment belongs to;
 *   - the writing — the machines' card and UPI become the day's actual card
 *     and actual UPI, the cashier's own figure is kept and compared, and a
 *     difference is written down rather than swallowed.
 *
 * **The checks write to the real books and put back what they found** — the
 * day's own card and UPI figures, the notes they wrote, and the check rows
 * they left.
 *
 * Run: npm run test:edc
 */

import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// The handlers read the database address and the service key from the
// environment, so they are loaded the way the server loads them.
for (const file of ['../.env.local', '../.env.development.local']) {
  try {
    for (const line of readFileSync(new URL(file, import.meta.url), 'utf8').split('\n')) {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (match && process.env[match[1]] === undefined) {
        process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
      }
    }
  } catch { /* not there */ }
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

const { classifyEdcMethod, edcCardCheck, edcRowsForTradingDay, edcTotals, edcWindow } =
  await import('../lib/edcMachines.js');
const { edcCheckFor, edcNotesFor } = await import('../lib/edcCheck.js');
const { POST: edcPOST } = await import('../app/api/finance/day-closing/edc/route.js');
const { createClient } = await import('@supabase/supabase-js');

// ── The rules ───────────────────────────────────────────────────────────────

/** A payment, as the machines give it. */
const payment = (over = {}) => ({
  amount: 100,
  paymentTypeName: 'UPI QR',
  paymentStatusValue: 'COMPLETED',
  voided: 0,
  refund: false,
  paymentDate: Date.UTC(2026, 11, 16, 12, 0, 0),
  ...over,
});

await check('a card is a debit or a credit card, and a UPI is a UPI', () => {
  assert.equal(classifyEdcMethod('Debit Card'), 'card');
  assert.equal(classifyEdcMethod('Credit Card'), 'card');
  assert.equal(classifyEdcMethod('Debit'), 'card');
  assert.equal(classifyEdcMethod('Credit'), 'card');
  assert.equal(classifyEdcMethod('UPI'), 'upi');
  assert.equal(classifyEdcMethod('UPI QR'), 'upi');
  assert.equal(classifyEdcMethod('UPI CC'), 'upi');
  assert.equal(classifyEdcMethod('UPIPrepaid QR'), 'upi');
  assert.equal(classifyEdcMethod('PPI WALLET'), 'other', 'a prepaid wallet is neither');
});

await check('only a payment that went through is money', () => {
  const totals = edcTotals([
    payment({ amount: 500 }),
    payment({ amount: 460, paymentStatusValue: 'DECLINED' }),
    payment({ amount: 300, paymentStatusValue: 'FAILED' }),
    payment({ amount: 200, voided: 1 }),
    payment({ amount: 100, refund: true }),
  ]);
  assert.equal(totals.upi, 500, 'the one that went through');
  assert.equal(totals.counts.declined, 4, 'the other four are not money');
});

await check('the card, the UPI and the rest are counted apart', () => {
  const totals = edcTotals([
    payment({ amount: 1000, paymentTypeName: 'Debit Card' }),
    payment({ amount: 850, paymentTypeName: 'Credit Card' }),
    payment({ amount: 43548, paymentTypeName: 'UPI QR' }),
    payment({ amount: 750, paymentTypeName: 'UPI CC' }),
    payment({ amount: 480, paymentTypeName: 'PPI WALLET' }),
  ]);
  assert.equal(totals.card, 1850, 'the card');
  assert.equal(totals.upi, 44298, 'the UPI');
  assert.equal(totals.other, 480, 'the rest');
  assert.equal(totals.others.length, 1, 'the rest is named, not dropped');
  assert.equal(totals.others[0].method, 'PPI WALLET');
});

await check('a payment after midnight belongs to the trading of the day before', () => {
  const rows = [
    payment({ paymentDate: Date.UTC(2026, 11, 16, 10, 0, 0) }),  // 16 Dec, 15:30 IST
    payment({ paymentDate: Date.UTC(2026, 11, 16, 18, 45, 0) }), // 17 Dec, 00:15 IST
    payment({ paymentDate: Date.UTC(2026, 11, 15, 21, 0, 0) }),  // 16 Dec, 02:30 IST — before four
    payment({ paymentDate: Date.UTC(2026, 11, 16, 23, 30, 0) }), // 17 Dec, 05:00 IST — after four
  ];
  const kept = edcRowsForTradingDay(rows, '2026-12-16');
  assert.equal(kept.length, 2, 'the evening of the 16th and the small hours of the 17th');
  assert.equal(kept[0].paymentDate, Date.UTC(2026, 11, 16, 10, 0, 0));
  assert.equal(kept[1].paymentDate, Date.UTC(2026, 11, 16, 18, 45, 0));
});

await check('the day asked for is the whole of it, and the small hours of the next', () => {
  const window = edcWindow('2026-12-16');
  assert.equal(new Date(window.fromMs).toISOString(), '2026-12-15T18:30:00.000Z', 'midnight in India');
  assert.equal(new Date(window.toMs).toISOString(), '2026-12-17T18:29:59.000Z', 'the end of the next day in India');
});

await check('the cashier and the machines are compared, not assumed', () => {
  assert.deepEqual(edcCardCheck(24920, 24920), { matches: true, difference: 0 });
  assert.deepEqual(edcCardCheck(13705, 12225), { matches: false, difference: 1480 });
  assert.deepEqual(edcCardCheck(13705, null), { matches: null, difference: null });
});

// ── The writing ─────────────────────────────────────────────────────────────

await check("the cashier's figure is the one that was on the day, not the machines' last one", () => {
  const pulled = { card: 13705, upi: 38130, other: 0, machines: [] };

  const first = edcCheckFor(pulled, { id: 'a', actual_card: 12225, actual_upi: null }, null);
  assert.equal(first.cashierCard, 12225, 'the figure that was on the day');
  assert.equal(first.cardDifference, 1480, 'and the difference');

  // **The second time round, the figure that was on the day is still the one
  // from the first check** — not the machines' own number, which by then is
  // what the day carries.
  const second = edcCheckFor(pulled, { id: 'a', actual_card: 13705, actual_upi: 38130 }, first);
  assert.equal(second.cashierCard, 12225, 'the first check keeps it');
  assert.equal(second.cardDifference, 1480);
});

await check('a difference is written down, and an agreement is not', () => {
  const apart = edcCheckFor(
    { card: 13705, upi: 38130, other: 0, machines: [] },
    { id: 'a', actual_card: 12225, actual_upi: null },
    null,
  );
  const notes = edcNotesFor(apart, { actual_card: 12225, actual_upi: null });
  assert.equal(notes.length, 1, 'the difference is written into the day');
  assert.match(notes[0], /card machines/);

  const same = edcCheckFor(
    { card: 24920, upi: 44298, other: 0, machines: [] },
    { id: 'a', actual_card: 24920, actual_upi: 44298 },
    null,
  );
  assert.equal(edcNotesFor(same, { actual_card: 24920, actual_upi: 44298 }).length, 0, 'nothing to write');
});

await check('money taken some other way is counted, and said so', () => {
  const check = edcCheckFor(
    {
      card: 100,
      upi: 200,
      other: 480,
      machines: [{ name: 'Machine 1', card: 100, upi: 200, other: 480, others: [{ method: 'PPI WALLET', amount: 480, at: '2026-12-16 13:44' }] }],
    },
    { id: 'a', actual_card: null, actual_upi: null },
    null,
  );
  assert.equal(check.otherTotal, 480);
  const notes = edcNotesFor(check, { actual_card: null, actual_upi: null });
  assert.equal(notes.length, 1, 'the wallet payment is said so');
  assert.match(notes[0], /PPI WALLET/);
});

// ── The books ───────────────────────────────────────────────────────────────

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

// The route asks who is asking before it answers, so a session is minted with
// the service key — no password, no email, no new account.
const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);
const { data: profiles } = await sb.from('profiles').select('id').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email =
  (userPage?.users || []).find((u) => u.id === profiles?.[0]?.id)?.email || (userPage?.users || [])[0]?.email;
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
  new Request('https://atelier.test/api/finance/day-closing/edc', {
    method: 'POST',
    headers: { ...AUTH, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

await check('a request with nobody signed in is refused', async () => {
  const res = await edcPOST(
    new Request('https://atelier.test/api/finance/day-closing/edc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ closing_id: 'x' }),
    }),
  );
  assert.equal(res.status, 401, 'the gate answers before the route does');
});

// The last day the outlet closed — the one a check would be run on.
const { data: closings } = await sb
  .from('day_closings')
  .select('*')
  .order('closing_date', { ascending: false })
  .order('day_end_at', { ascending: false })
  .limit(1);
const closing = closings?.[0];

if (!closing) {
  console.log('\n  (no closed day to check — the book part is skipped)');
} else {
  const before = {
    actual_card: closing.actual_card,
    actual_upi: closing.actual_upi,
    notes: (await sb.from('day_closing_notes').select('id').eq('closing_id', closing.id)).data?.map((n) => n.id) || [],
  };

  const first = await edcPOST(post({ closing_id: closing.id }));
  const firstBody = await first.json();
  const second = await edcPOST(post({ closing_id: closing.id }));
  const secondBody = await second.json();

  // Whatever happened, the books are put back the way they were found.
  const cleanup = async () => {
    const { data: checks } = await sb
      .from('day_closing_edc_checks')
      .select('id')
      .eq('closing_id', closing.id);
    if (checks?.length) {
      await sb.from('day_closing_edc_checks').delete().in('id', checks.map((row) => row.id));
    }
    // **The notes that were not there before are taken away** — worked out
    // here, because a filter that says "not in" a list that may be empty is
    // the kind of thing that quietly keeps everything.
    const { data: notes } = await sb.from('day_closing_notes').select('id').eq('closing_id', closing.id);
    const fresh = (notes || []).map((row) => row.id).filter((id) => !before.notes.includes(id));
    if (fresh.length) {
      await sb.from('day_closing_notes').delete().in('id', fresh);
    }
    await sb
      .from('day_closings')
      .update({ actual_card: before.actual_card, actual_upi: before.actual_upi })
      .eq('id', closing.id);
  };

  await check('the machines are read and the day is written', async () => {
    assert.equal(first.status, 200, `the check failed: ${firstBody?.error}`);
    assert.equal(firstBody.success, true);
    assert.ok(firstBody.data.check, 'a check is written');
    assert.ok(Number(firstBody.data.check.card_total) >= 0, 'the card total');
    assert.ok(Number(firstBody.data.check.upi_total) >= 0, 'the UPI total');
  });

  await check("the machines' card and UPI are the day's actual card and actual UPI", async () => {
    const { data: after } = await sb
      .from('day_closings')
      .select('actual_card, actual_upi')
      .eq('id', closing.id)
      .maybeSingle();
    assert.equal(Number(after.actual_card), Number(firstBody.data.check.card_total), 'the actual card');
    assert.equal(Number(after.actual_upi), Number(firstBody.data.check.upi_total), 'the actual UPI');
  });

  await check("the cashier's own figure is kept, and pressing the button again does not lose it", async () => {
    assert.equal(second.status, 200, `the second check failed: ${secondBody?.error}`);
    const expected = before.actual_card === null || before.actual_card === undefined ? null : Number(before.actual_card);
    const cashier = secondBody.data.check.cashier_card;
    assert.equal(
      cashier === null ? null : Number(cashier),
      expected,
      'the figure that was on the day when the first check was made',
    );
  });

  await check('a difference between the cashier and the machines is written down', async () => {
    const difference = firstBody.data.check.card_difference;
    if (difference === null || difference === undefined || Math.abs(Number(difference)) < 1) {
      // They agree, so there is nothing to write about — and nothing may be
      // written about it.
      const { data: notes } = await sb
        .from('day_closing_notes')
        .select('body')
        .eq('closing_id', closing.id)
        .like('body', '%card machines%');
      assert.equal(notes?.length || 0, 0, 'a note was written about a difference that is not there');
      return;
    }
    const { data: notes } = await sb
      .from('day_closing_notes')
      .select('body')
      .eq('closing_id', closing.id)
      .like('body', '%card machines%');
    assert.ok((notes?.length || 0) > 0, 'the difference is written into the day');
  });

  await cleanup();
}

console.log(`\n${passed} checks passed.`);
