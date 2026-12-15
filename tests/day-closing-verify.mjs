/**
 * tests/day-closing-verify.mjs
 *
 * The day closing — what the outlet closed, and what was left over.
 *
 * Two things are checked here:
 *
 *   1. **The reading of Petpooja's page.** The listing carries the cash and
 *      the card; the day's own detail carries the UPI, which the closing
 *      screen does not have. Both are read out of the page's own HTML, and
 *      the figures are checked against what Petpooja itself said.
 *
 *   2. **The arithmetic.** The gross gap, the owner's own bills coming off
 *      it, the corrections on the thread, and the flag that is left over.
 *      **The gap is never netted away silently** — so the gross gap and the
 *      gap that is left over are two separate numbers, and both are checked.
 *
 * The checks write rows of their own into the real books and take them away
 * again — and they put back the actual UPI they wrote, because that is the
 * owner's own figure and not the suite's to change.
 *
 * Run: npm run test:day-closing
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

const {
  closingDateLabel,
  closingFigures,
  closingFromListing,
  closingFromPetpooja,
  closingStatusLine,
  dayEndRecordsShown,
  money,
  parseDayEndDetail,
  parseDayEndListing,
  parsePetpoojaDate,
  parsePetpoojaInstant,
  petpoojaDayText,
  shiftDay,
  stillToExplain,
} = await import('../lib/dayClosing.js');
const { dayClosingRefreshLines, dayClosingRefreshUrl } = await import('../lib/dayClosingRefresh.js');
const { createClient } = await import('@supabase/supabase-js');

// ── The page, as Petpooja writes it ────────────────────────────────────────
//
// These are the real shapes, trimmed: one row of the listing, and the
// labelled figures and the denomination table of one day's detail.
const LISTING_ROW = `
  <tr>
    <td class="text-nowrap text-bold" data-title="Day start by">biller (biller)</td>
    <td class="text-nowrap text-bold" data-title="Day start on">13 Dec 2026 22:58:01</td>
    <td class="text-nowrap" data-title="Day start balance">5,000.00</td>
    <td class="text-nowrap text-bold" data-title="Day end by">biller (biller)</td>
    <td class="text-nowrap text-bold" data-title="Day end on">14 Dec 2026 23:38:42</td>
    <td class="text-nowrap" data-title="Invoice Range">27497 - 27604</td>
    <td class="text-nowrap" data-title="Expected Cash">9,590.00</td>
    <td class="text-nowrap" data-title="Actual Cash">8,820.00</td>
    <td class="text-nowrap" data-title="Expected Card">13,525.00</td>
    <td class="text-nowrap" data-title="Actual Card">13,525.00</td>
    <td class="action-btn-flex" data-title="Action">
      <a href="javascript:void(0);" onclick="day_end_detail(&quot;12127624&quot;);">view</a>
    </td>
  </tr>`;

const DETAIL = `
  <h4 class="title-inner-table ml-1 font-weight-600">Day End Details</h4>
  <table>
    <tbody>
      <tr>
        <td><span class="font-weight-600">Invoice Range:</span> 27497 - 27604</td>
        <td><span class="font-weight-600">Previous Day Balance:</span><span class="currency-icon">&#8377;</span>&nbsp;5,000.00</td>
      </tr>
      <tr>
        <td><span class="font-weight-600">Total Cash:</span><span class="currency-icon">&#8377;</span>&nbsp;4,590.00</td>
        <td><span class="font-weight-600">Total Other Cash:</span><span class="currency-icon">&#8377;</span>&nbsp;0.00</td>
      </tr>
      <tr>
        <td><span class="font-weight-600">Petty cash amount Received:</span> -</td>
        <td><span class="font-weight-600">Total Cash Expense:</span><span class="currency-icon">&#8377;</span>&nbsp;0.00</td>
      </tr>
      <tr>
        <td><span class="font-weight-600">Expected Remaining Total:</span><span class="currency-icon">&#8377;</span>&nbsp;9,590.00</td>
        <td><span class="font-weight-600">Final Total:</span><span class="currency-icon">&#8377;</span>&nbsp;8,820.00</td>
      </tr>
      <tr>
        <td><span class="font-weight-600">Final Card Total:</span><span class="currency-icon">&#8377;</span>&nbsp;13,525.00</td>
        <td>&nbsp;</td>
      </tr>
      <tr>
        <td><span class="font-weight-600">Final Upi Total:</span><span class="currency-icon">&#8377;</span>&nbsp;21,459.00</td>
        <td>&nbsp;</td>
      </tr>
    </tbody>
  </table>
  <h4 class="title-inner-table ml-1 font-weight-600">Order Payment Detail</h4>
  <table>
    <tbody>
      <tr><td>Cash</td><td>4,590.00</td></tr>
      <tr><td>Card</td><td>13,525.00</td></tr>
      <tr><td>Zomato - Online</td><td>7,693.00</td></tr>
      <tr><td>UPI</td><td>21,459.00</td></tr>
      <tr><td></td><td>62,063.00</td></tr>
    </tbody>
  </table>
  <h4 class="title-inner-table ml-1 font-weight-600">Complimentary Orders</h4>
  <table>
    <tbody>
      <tr><td>Delivery</td><td>0</td><td>0.00</td></tr>
      <tr><td>Dine In</td><td>2</td><td>1,240.00</td></tr>
      <tr><td></td><td>2</td><td>1,240.00</td></tr>
    </tbody>
  </table>
  <h4 class="title-inner-table ml-1 font-weight-600">Payment Information</h4>
  <table>
    <tbody>
      <tr><td>Sub Total</td><td>62,536.34</td></tr>
      <tr><td>Grand Total</td><td>62,063.00</td></tr>
    </tbody>
  </table>
  <h4 class="title-inner-table ml-1 font-weight-g">Denomination</h4>
  <table>
    <thead><tr><th>Denomination</th><th>Qty</th><th>Total</th></tr></thead>
    <tbody>
      <tr><td>10</td><td>2</td><td>20</td></tr>
      <tr><td>50</td><td>54</td><td>2700</td></tr>
      <tr><td>500</td><td>9</td><td>4500</td></tr>
    </tbody>
  </table>`;

// ── The rules, checked on their own ────────────────────────────────────────

await check('a rupee figure is read out of Petpooja’s own text', () => {
  assert.equal(money('&#8377;&nbsp;12,892.00'), 12892);
  assert.equal(money('9,590.00'), 9590);
  assert.equal(money('0.00'), 0);
});

await check('a dash is no figure, not a zero', () => {
  assert.equal(money('-'), null);
  assert.equal(money('—'), null);
  assert.equal(money(''), null);
  assert.equal(money(null), null);
});

await check('the listing is read, column by column', () => {
  const rows = parseDayEndListing(`<table><tbody>${LISTING_ROW}</tbody></table>`);
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.petpooja_id, '12127624');
  assert.equal(row.openingCash, 5000);
  assert.equal(row.expectedCash, 9590);
  assert.equal(row.actualCash, 8820);
  assert.equal(row.expectedCard, 13525);
  assert.equal(row.actualCard, 13525);
  assert.equal(row.invoiceRange, '27497 - 27604');
});

await check('a day that ends after midnight is the day it ended on', () => {
  assert.equal(parsePetpoojaDate('11 Dec 2026 00:30:15'), '2026-12-11');
  assert.equal(parsePetpoojaDate('9 Dec 2026 23:42:10'), '2026-12-09');
  assert.equal(parsePetpoojaDate('13 Dec 2026 22:58:01'), '2026-12-13');
});

await check('the instant is the outlet’s own time, not Greenwich’s', () => {
  // 22:58 in the outlet is 17:28 UTC.
  assert.equal(parsePetpoojaInstant('13 Dec 2026 22:58:01'), '2026-12-13T17:28:01.000Z');
});

await check('the day’s detail carries the UPI, which the listing does not', () => {
  const detail = parseDayEndDetail(DETAIL);
  assert.equal(detail.figures['Final Upi Total'], '21,459.00');
  assert.equal(detail.figures['Total Cash'], '4,590.00');
  assert.equal(detail.figures['Petty cash amount Received'], '-');
  assert.equal(detail.paymentBreakdown.UPI, 21459);
  assert.equal(detail.grandTotal, 62063);
});

await check('the notes that were counted are read note by note', () => {
  const detail = parseDayEndDetail(DETAIL);
  assert.equal(detail.denominations.length, 3);
  assert.deepEqual(detail.denominations[0], { note: 10, qty: 2, total: 20 });
  assert.deepEqual(detail.denominations[2], { note: 500, qty: 9, total: 4500 });
});

await check('the bills given away are counted once, not twice', () => {
  const detail = parseDayEndDetail(DETAIL);
  // The table ends with its own total row, which has no name in it.
  assert.equal(detail.complimentary.count, 2);
  assert.equal(detail.complimentary.total, 1240);
});

await check('a closing is built from the listing and the day’s detail', () => {
  const listing = parseDayEndListing(`<table><tbody>${LISTING_ROW}</tbody></table>`)[0];
  const closing = closingFromPetpooja(listing, parseDayEndDetail(DETAIL));
  assert.equal(closing.closing_date, '2026-12-14');
  assert.equal(closing.expected_cash, 9590);
  assert.equal(closing.actual_cash, 8820);
  assert.equal(closing.system_upi, 21459);
  assert.equal(closing.cash_sales, 4590);
  assert.equal(closing.card_sales, 13525);
  assert.equal(closing.online_sales, 7693);
  assert.equal(closing.denominations.length, 3);
});

await check('the gross gap is what the system expected less what was counted', () => {
  const closing = { expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13525, system_upi: 21459 };
  const figures = closingFigures(closing);
  assert.equal(figures.cash.gap, 770);
  assert.equal(figures.card.gap, 0);
  assert.equal(figures.upi.gap, null);   // the actual UPI is not known yet
});

await check('the owner’s own bills come off the cash gap — and the gross gap is still shown', () => {
  const closing = { expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13525, system_upi: 21459 };
  const figures = closingFigures(closing, { complimentary: [{ amount: 770 }] });
  assert.equal(figures.cash.gap, 770);            // the gross gap is untouched
  assert.equal(figures.cash.explained, 770);
  assert.equal(figures.cash.unexplained, 0);      // and nothing is left over
  assert.equal(figures.ownerComplimentary.total, 770);
});

await check('a correction on the thread accounts for part of a gap', () => {
  const closing = { expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13525, system_upi: 21459 };
  const figures = closingFigures(closing, {
    notes: [{ kind: 'correction', tender: 'cash', amount: 500 }],
  });
  assert.equal(figures.cash.explained, 500);
  assert.equal(figures.cash.unexplained, 270);
});

await check('a correction is about one tender, so the others are untouched', () => {
  const closing = { expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13000, system_upi: 21459 };
  const figures = closingFigures(closing, {
    notes: [{ kind: 'correction', tender: 'cash', amount: 770 }],
  });
  assert.equal(figures.cash.unexplained, 0);
  assert.equal(figures.card.unexplained, 525);
});

await check('a day with a gap left over is flagged', () => {
  const closing = { expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13525, system_upi: 21459 };
  const figures = closingFigures(closing);
  assert.equal(figures.status, 'flagged');
  assert.match(closingStatusLine(closing, figures), /drawer is short by ₹770/);
});

await check('a day whose actual UPI is not in yet waits rather than lies', () => {
  const closing = { expected_cash: 9590, actual_cash: 9590, expected_card: 13525, actual_card: 13525, system_upi: 21459 };
  const figures = closingFigures(closing);
  assert.equal(figures.status, 'waiting');
  assert.match(closingStatusLine(closing, figures), /actual UPI has not been entered/);
});

await check('a day that is all in is closed', () => {
  const closing = {
    expected_cash: 9590, actual_cash: 9590, expected_card: 13525, actual_card: 13525,
    system_upi: 21459, actual_upi: 21459,
  };
  const figures = closingFigures(closing);
  assert.equal(figures.status, 'closed');
  assert.equal(figures.gaps.length, 0);
});

await check('paise are not a gap', () => {
  const closing = { expected_cash: 100, actual_cash: 99.5, expected_card: 0, actual_card: 0, system_upi: 0, actual_upi: 0 };
  const figures = closingFigures(closing);
  assert.equal(figures.cash.gap, 0.5);
  assert.equal(figures.status, 'closed');   // under a rupee is the counting, not the money
});

await check('the money nobody has accounted for is added up across the tenders', () => {
  const closing = {
    expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13000,
    system_upi: 21459, actual_upi: 21459,
  };
  const figures = closingFigures(closing);
  assert.equal(stillToExplain(figures), 1295);   // 770 of cash and 525 of card
  assert.equal(stillToExplain(closingFigures({
    ...closing, actual_cash: 9590, actual_card: 13525,
  })), 0);
});

await check('the page says how many records it is showing', () => {
  const shown = dayEndRecordsShown('<p>Showing 1 to 6 of 6 records</p>');
  assert.deepEqual(shown, { from: 1, to: 6, total: 6 });
  assert.equal(dayEndRecordsShown('<p>nothing</p>'), null);
});

await check('a week that did not fit on one page is noticed', () => {
  const shown = dayEndRecordsShown('<p>Showing 1 to 10 of 24 records</p>');
  assert.ok(shown.to < shown.total);
});

await check('the days move, and Petpooja is given them its own way', () => {
  assert.equal(shiftDay('2026-12-14', -1), '2026-12-13');
  assert.equal(shiftDay('2026-12-01', -1), '2026-11-30');
  assert.equal(shiftDay('2027-01-01', 1), '2027-01-02');
  assert.equal(petpoojaDayText('2026-12-14'), '14 Dec 2026');
  assert.equal(closingDateLabel('2026-12-14'), '14 Dec 2026');
});

await check('the refresh asks for the Day End Summary and nothing else', () => {
  const url = new URL(dayClosingRefreshUrl('https://atelier.test'));
  assert.equal(url.searchParams.get('group'), '15');
  assert.equal(url.searchParams.get('finance'), '1');
  assert.equal(url.searchParams.has('refresh'), false);
});

await check('the refresh says what the run found, in plain words', () => {
  const lines = dayClosingRefreshLines([
    '📥 Reading the Day End Summary (2026-11-16 → 2026-12-15)...',
    '  📊 Day closing: 6 day(s) written, 0 already in the books, 6 day’s detail read.',
    '  🌐 Launching browser...',
  ]);
  assert.equal(lines.length, 2);
  assert.ok(lines[1].startsWith('Day closing:'));
});

// ── The routes, checked against the live books ─────────────────────────────

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);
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

const { GET: closingGET, POST: closingPOST } = await import('../app/api/finance/day-closing/route.js');
const { POST: notePOST } = await import('../app/api/finance/day-closing/note/route.js');
const {
  GET: complimentaryGET,
  POST: complimentaryPOST,
} = await import('../app/api/finance/day-closing/complimentary/route.js');

const get = (path) => new Request(`https://atelier.test${path}`, { headers: AUTH });
const post = (path, body) =>
  new Request(`https://atelier.test${path}`, {
    method: 'POST',
    headers: { ...AUTH, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const json = async (res) => ({ status: res.status, body: await res.json() });

// The mark this run leaves behind, so a run that is killed before it reaches
// its clean-up can pick its own rows up again.
const MARK = 'Verify day closing';

const { data: closings } = await sb
  .from('day_closings')
  .select('id, closing_date, actual_upi, expected_cash, actual_cash')
  .order('closing_date', { ascending: false })
  .limit(1);
const closing = closings?.[0];
if (!closing) {
  console.error('There is no closed day in the books to check against.');
  process.exit(2);
}

/** What the actual UPI was before this run touched it — put back at the end. */
const actualUpiBefore = closing.actual_upi;

await check('the days are read with their figures', async () => {
  const { status, body } = await json(await closingGET(get('/api/finance/day-closing')));
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.ok(body.data.length > 0, 'no days came back');
  const row = body.data[0];
  assert.ok(row.figures, 'a day came back without its figures');
  assert.ok('cash' in row.figures && 'card' in row.figures && 'upi' in row.figures);
  assert.ok(typeof row.statusLine === 'string' && row.statusLine.length > 0);
});

await check('one day is read on its own', async () => {
  const { status, body } = await json(await closingGET(get(`/api/finance/day-closing?date=${closing.closing_date}`)));
  assert.equal(status, 200);
  assert.ok(body.data.length >= 1);
  assert.equal(body.data[0].closing_date, closing.closing_date);
});

await check('the actual UPI is written down, and put back', async () => {
  const { status, body } = await json(
    await closingPOST(post('/api/finance/day-closing', { closing_id: closing.id, actual_upi: 12345.67 })),
  );
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.equal(Number(body.data.actual_upi), 12345.67);

  const { data: read } = await sb.from('day_closings').select('actual_upi').eq('id', closing.id).single();
  assert.equal(Number(read.actual_upi), 12345.67);

  // And it is put back, because it is the owner's own figure.
  await sb.from('day_closings').update({ actual_upi: actualUpiBefore }).eq('id', closing.id);
  const { data: back } = await sb.from('day_closings').select('actual_upi').eq('id', closing.id).single();
  assert.equal(back.actual_upi, actualUpiBefore);
});

await check('an actual UPI that is not a number is refused', async () => {
  const { status } = await json(
    await closingPOST(post('/api/finance/day-closing', { closing_id: closing.id, actual_upi: 'abc' })),
  );
  assert.equal(status, 400);
});

await check('a note is written on the day', async () => {
  const { status, body } = await json(
    await notePOST(post('/api/finance/day-closing/note', {
      closing_id: closing.id,
      kind: 'note',
      body: `${MARK}: the drawer was counted twice`,
    })),
  );
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.equal(body.data.kind, 'note');

  const { data: read } = await sb.from('day_closing_notes').select('*').eq('id', body.data.id).single();
  assert.ok(read, 'the note was not written');
  assert.match(read.body, /Verify day closing/);
});

await check('a correction must say which tender it is about', async () => {
  const { status } = await json(
    await notePOST(post('/api/finance/day-closing/note', {
      closing_id: closing.id,
      kind: 'correction',
      amount: 100,
      body: `${MARK}: a correction with no tender`,
    })),
  );
  assert.equal(status, 400);
});

await check('a correction is written with its tender and its amount', async () => {
  const { status, body } = await json(
    await notePOST(post('/api/finance/day-closing/note', {
      closing_id: closing.id,
      kind: 'correction',
      tender: 'cash',
      amount: 100,
      body: `${MARK}: a correction`,
    })),
  );
  assert.equal(status, 200);
  assert.equal(body.data.tender, 'cash');
  assert.equal(Number(body.data.amount), 100);
});

await check('a note with nothing in it is refused', async () => {
  const { status } = await json(
    await notePOST(post('/api/finance/day-closing/note', { closing_id: closing.id, body: '   ' })),
  );
  assert.equal(status, 400);
});

await check('the owner’s own bills are registered, and the day’s total is their sum', async () => {
  const form = new FormData();
  form.append('bill_no', `${MARK}-001`);
  form.append('bill_date', closing.closing_date);
  form.append('amount', '125.50');
  form.append('note', MARK);
  const { status, body } = await json(
    await complimentaryPOST(
      new Request('https://atelier.test/api/finance/day-closing/complimentary', { method: 'POST', headers: AUTH, body: form }),
    ),
  );
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.equal(Number(body.data.amount), 125.5);
  assert.equal(body.data.bill_date, closing.closing_date);

  const { status: listStatus, body: list } = await json(
    await complimentaryGET(get(`/api/finance/day-closing/complimentary?from=${closing.closing_date}&to=${closing.closing_date}`)),
  );
  assert.equal(listStatus, 200);
  const total = list.data
    .filter((bill) => bill.bill_no.startsWith(MARK))
    .reduce((sum, bill) => sum + Number(bill.amount), 0);
  assert.equal(Math.round(total * 100) / 100, 125.5);
});

await check('the owner’s bills come off the day’s cash gap — and the gross gap is still shown', async () => {
  const { body } = await json(await closingGET(get(`/api/finance/day-closing?date=${closing.closing_date}`)));
  const row = body.data[0];
  const mine = (row.ownerBills || []).filter((bill) => bill.bill_no.startsWith(MARK));
  assert.ok(mine.length > 0, 'the registered bill did not reach the day');
  assert.equal(row.figures.ownerComplimentary.count, mine.length);
  assert.equal(
    Math.round(row.figures.ownerComplimentary.total * 100) / 100,
    Math.round(mine.reduce((sum, bill) => sum + Number(bill.amount), 0) * 100) / 100,
  );
  // The gross gap is the system's own — it is not quietly written off.
  assert.equal(row.figures.cash.gap, Math.round((row.expected_cash - row.actual_cash) * 100) / 100);
});

await check('a bill with no number is refused', async () => {
  const form = new FormData();
  form.append('bill_date', closing.closing_date);
  form.append('amount', '10');
  const { status } = await json(
    await complimentaryPOST(
      new Request('https://atelier.test/api/finance/day-closing/complimentary', { method: 'POST', headers: AUTH, body: form }),
    ),
  );
  assert.equal(status, 400);
});

await check('a bill with no amount is refused', async () => {
  const form = new FormData();
  form.append('bill_no', `${MARK}-002`);
  form.append('bill_date', closing.closing_date);
  const { status } = await json(
    await complimentaryPOST(
      new Request('https://atelier.test/api/finance/day-closing/complimentary', { method: 'POST', headers: AUTH, body: form }),
    ),
  );
  assert.equal(status, 400);
});

await check('somebody who is not signed in is refused', async () => {
  const { status } = await json(
    await closingGET(new Request('https://atelier.test/api/finance/day-closing')),
  );
  assert.equal(status, 401);
});

// ── The clean-up ───────────────────────────────────────────────────────────
//
// **Every row this run wrote carries the mark**, so the clean-up can find
// them all — including a run that was killed before it got here. And the
// actual UPI is put back, because it is the owner's own figure and not the
// suite's to change.
const { error: noteError } = await sb.from('day_closing_notes').delete().like('body', `${MARK}%`);
if (noteError) console.error(`  ⚠️ The notes were not taken away: ${noteError.message}`);
const { error: billError } = await sb.from('owner_complimentary_bills').delete().like('bill_no', `${MARK}%`);
if (billError) console.error(`  ⚠️ The owner bills were not taken away: ${billError.message}`);
await sb.from('day_closings').update({ actual_upi: actualUpiBefore }).eq('id', closing.id);

const { data: leftNotes } = await sb.from('day_closing_notes').select('id').like('body', `${MARK}%`);
const { data: leftBills } = await sb.from('owner_complimentary_bills').select('id').like('bill_no', `${MARK}%`);
if ((leftNotes || []).length || (leftBills || []).length) {
  console.error(`  ✗ the clean-up left ${(leftNotes || []).length} note(s) and ${(leftBills || []).length} bill(s) behind`);
  process.exitCode = 1;
} else {
  console.log('  ✓ the clean-up left nothing behind');
}

console.log(`\n${passed} checks passed.`);
