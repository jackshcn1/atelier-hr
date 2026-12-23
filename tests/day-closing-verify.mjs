/**
 * tests/day-closing-verify.mjs
 *
 * The day closing — what the outlet closed, and what was left over.
 *
 * Three things are checked here:
 *
 *   1. **The reading of Petpooja's page.** The listing carries the cash and
 *      the card; the day's own detail carries the UPI, which the closing
 *      screen does not have. Both are read out of the page's own HTML, and
 *      the figures are checked against what Petpooja itself said — including
 *      the "Extra Cash" row, which is cash counted beyond the notes.
 *
 *   2. **The arithmetic.** The gross variance, the owner's own bills coming
 *      off a short, the corrections on the thread, the administrator's own
 *      hand, and the variance left over. **The variance is never netted away
 *      silently** — so the gross variance and the variance that is left over
 *      are two separate numbers, and both are checked.
 *
 *   3. **Who may do what.** The actual UPI may be written once by anybody who
 *      may open a day, and changed afterwards by an administrator alone; the
 *      variance may be reduced by hand by an administrator alone; the flag
 *      may be lifted by a super administrator alone.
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
  closingDayLabel,
  closingFigures,
  closingFromListing,
  closingFromPetpooja,
  closingStatusLine,
  closingWeekday,
  dayEndRecordsShown,
  denominationTotal,
  money,
  parseDayEndDetail,
  parseDayEndListing,
  parsePetpoojaDate,
  parsePetpoojaInstant,
  petpoojaDayText,
  round2,
  shiftDay,
  stillToExplain,
  TRADING_DAY_CUTOFF_HOUR,
  tradingDayFor,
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

const DETAIL_HEAD = `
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
  </table>`;

/** The notes that were counted, on a day with no extra cash. */
const DENOMINATION_PLAIN = `
  <h4 class="title-inner-table ml-1 font-weight-g">Denomination</h4>
  <table>
    <thead><tr><th>Denomination</th><th>Qty</th><th>Total</th></tr></thead>
    <tbody>
      <tr><td>10</td><td>2</td><td>20</td></tr>
      <tr><td>50</td><td>54</td><td>2700</td></tr>
      <tr><td>500</td><td>9</td><td>4500</td></tr>
    </tbody>
  </table>`;

/**
 * The same day with **"Extra Cash"** on it — the row Petpooja's own table
 * carries on some days: cash counted beyond the notes, with no denomination
 * and no quantity of its own, just the amount.
 */
const DENOMINATION_EXTRA = `
  <h4 class="title-inner-table ml-1 font-weight-g">Denomination</h4>
  <table>
    <thead><tr><th>Denomination</th><th>Qty</th><th>Total</th></tr></thead>
    <tbody>
      <tr><td>50</td><td>61</td><td>3050</td></tr>
      <tr><td>500</td><td>19</td><td>9500</td></tr>
      <tr><td>Extra Cash</td><td></td><td>342</td></tr>
    </tbody>
  </table>`;

const DETAIL = DETAIL_HEAD + DENOMINATION_PLAIN;
const DETAIL_WITH_EXTRA = DETAIL_HEAD + DENOMINATION_EXTRA;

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

await check('the outlet’s own date is read as it is written', () => {
  assert.equal(parsePetpoojaDate('11 Dec 2026 00:30:15'), '2026-12-11');
  assert.equal(parsePetpoojaDate('9 Dec 2026 23:42:10'), '2026-12-09');
  assert.equal(parsePetpoojaDate('13 Dec 2026 22:58:01'), '2026-12-13');
});

await check('a close after midnight is still the previous day’s trading', () => {
  // **The trading day runs to four in the morning.** The till is closed
  // between ten at night and two in the morning, so a night that ends after
  // midnight belongs to the day before — and the bills in it are dated the
  // day before.
  assert.equal(tradingDayFor('11 Dec 2026 00:30:15'), '2026-12-10');
  assert.equal(tradingDayFor('11 Dec 2026 03:59:00'), '2026-12-10');
  assert.equal(tradingDayFor('11 Dec 2026 04:00:00'), '2026-12-11');
  // A close in the evening is its own day.
  assert.equal(tradingDayFor('11 Dec 2026 23:06:45'), '2026-12-11');
  assert.equal(tradingDayFor('9 Dec 2026 23:42:10'), '2026-12-09');
  // The first of the month rolls back into the month before.
  assert.equal(tradingDayFor('1 Jan 2027 00:30:00'), '2026-12-31');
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

await check('extra cash is counted with the notes', () => {
  // **Petpooja's own table carries an "Extra Cash" row** on some days — cash
  // counted beyond the notes. It is part of what was counted, so it is kept.
  const detail = parseDayEndDetail(DETAIL_WITH_EXTRA);
  assert.equal(detail.denominations.length, 3);
  assert.deepEqual(detail.denominations[2], { note: null, qty: null, total: 342, extra: true });
  // And the notes now come to what was counted.
  assert.equal(denominationTotal(detail.denominations), 12892);
});

await check('a total row is not counted twice', () => {
  const detail = parseDayEndDetail(DETAIL_HEAD.replace(
    '<tr><td>Grand Total</td><td>62,063.00</td></tr>',
    '<tr><td>Grand Total</td><td>62,063.00</td></tr>',
  ) + `
    <h4 class="title-inner-table ml-1 font-weight-g">Denomination</h4>
    <table>
      <tbody>
        <tr><td>50</td><td>61</td><td>3050</td></tr>
        <tr><td>Total</td><td></td><td>3050</td></tr>
      </tbody>
    </table>`);
  assert.equal(detail.denominations.length, 1);
  assert.equal(denominationTotal(detail.denominations), 3050);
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

await check('a closing is filed under its trading day, not the day the clock said', () => {
  // The same row, with the close at half past midnight instead.
  const night = LISTING_ROW.replace('14 Dec 2026 23:38:42', '11 Dec 2026 00:30:15');
  const listing = parseDayEndListing(`<table><tbody>${night}</tbody></table>`)[0];
  const closing = closingFromListing(listing);
  assert.equal(closing.closing_date, '2026-12-10');
  // **The cut-off is past the latest the outlet closes** — the owner puts it
  // at two in the morning.
  assert.ok(TRADING_DAY_CUTOFF_HOUR > 2, 'the cut-off must be past the latest a night can end');
});

await check('the variance is what was counted less what the system expected', () => {
  const closing = { expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13525, system_upi: 21459 };
  const figures = closingFigures(closing);
  // **A short is a negative number** — that is what the owner asked for.
  assert.equal(figures.cash.variance, -770);
  assert.equal(figures.card.variance, 0);
  assert.equal(figures.upi.variance, null);   // the actual UPI is not known yet
});

await check('the owner’s own bills come off a short — and the gross variance is still shown', () => {
  const closing = { expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13525, system_upi: 21459 };
  const figures = closingFigures(closing, { complimentary: [{ amount: 770 }] });
  assert.equal(figures.cash.variance, -770);      // the gross variance is untouched
  assert.equal(figures.cash.explained, 770);
  assert.equal(figures.cash.remaining, 0);        // and nothing is left over
  assert.equal(figures.ownerComplimentary.total, 770);
});

await check('the owner’s own bills explain only a short', () => {
  // **A bill the owner gave away closes under Cash**, so it explains a drawer
  // that came up short — never one that was over.
  const closing = { expected_cash: 8820, actual_cash: 9590, expected_card: 13525, actual_card: 13525, system_upi: 21459 };
  const figures = closingFigures(closing, { complimentary: [{ amount: 770 }] });
  assert.equal(figures.cash.variance, 770);       // over, not short
  assert.equal(figures.cash.explained, 0);        // so the bills explain nothing
  assert.equal(figures.cash.remaining, 770);
});

await check('a correction on the thread accounts for part of a variance', () => {
  const closing = { expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13525, system_upi: 21459 };
  const figures = closingFigures(closing, {
    notes: [{ kind: 'correction', tender: 'cash', amount: 500 }],
  });
  assert.equal(figures.cash.explained, 500);
  assert.equal(figures.cash.remaining, -270);
});

await check('an explanation never turns a short into an over', () => {
  const closing = { expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13525, system_upi: 21459 };
  const figures = closingFigures(closing, {
    notes: [{ kind: 'correction', tender: 'cash', amount: 5000 }],
  });
  // More explained than there was to explain — the day is settled, and it is
  // not turned into a day that was over.
  assert.equal(figures.cash.remaining, 0);
  assert.equal(figures.cash.variance, -770);
});

await check('a correction is about one tender, so the others are untouched', () => {
  const closing = { expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13000, system_upi: 21459 };
  const figures = closingFigures(closing, {
    notes: [{ kind: 'correction', tender: 'cash', amount: 770 }],
  });
  assert.equal(figures.cash.remaining, 0);
  assert.equal(figures.card.remaining, -525);
});

await check('an administrator can reduce a variance by hand', () => {
  const closing = { expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13525, system_upi: 21459 };
  const figures = closingFigures(closing, {
    adjustments: [{ tender: 'cash', amount: 500, note: 'a bill entered in error' }],
  });
  assert.equal(figures.cash.explained, 500);
  assert.equal(figures.cash.remaining, -270);
  assert.equal(figures.adjustments.length, 1);
  assert.equal(figures.adjustments[0].note, 'a bill entered in error');
});

await check('a day with a variance left over is flagged', () => {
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

await check('a day an administrator has looked at is not flagged any more', () => {
  const closing = {
    expected_cash: 9590, actual_cash: 8820, expected_card: 13525, actual_card: 13525,
    system_upi: 21459, verified_at: '2026-12-15T10:00:00.000Z',
  };
  const figures = closingFigures(closing);
  assert.equal(figures.status, 'verified');
  assert.equal(figures.verified, true);
  // **The numbers are untouched by the mark.**
  assert.equal(figures.cash.variance, -770);
  assert.equal(figures.cash.remaining, -770);
  assert.match(closingStatusLine(closing, figures), /lifted the flag/);
});

await check('paise are not a variance', () => {
  const closing = { expected_cash: 100, actual_cash: 99.5, expected_card: 0, actual_card: 0, system_upi: 0, actual_upi: 0 };
  const figures = closingFigures(closing);
  assert.equal(figures.cash.variance, -0.5);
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

await check('a day is read with its weekday', () => {
  // 14 December 2026 was a Monday; 13 December a Sunday.
  assert.equal(closingWeekday('2026-12-14'), 'Mon');
  assert.equal(closingWeekday('2026-12-13'), 'Sun');
  assert.equal(closingDayLabel('2026-12-14'), 'Mon 14 Dec 2026');
  assert.equal(closingWeekday('not a date'), '');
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
const { POST: adjustPOST } = await import('../app/api/finance/day-closing/adjust/route.js');
const { POST: verifyPOST } = await import('../app/api/finance/day-closing/verify/route.js');
const {
  GET: complimentaryGET,
  POST: complimentaryPOST,
} = await import('../app/api/finance/day-closing/complimentary/route.js');

const get = (path) => new Request(`https://atelier.test${path}`, { headers: AUTH });
const postAs = (path, body, headers = AUTH) =>
  new Request(`https://atelier.test${path}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const post = (path, body) => postAs(path, body);
const json = async (res) => ({ status: res.status, body: await res.json() });

// The mark this run leaves behind, so a run that is killed before it reaches
// its clean-up can pick its own rows up again.
const MARK = 'Verify day closing';

/**
 * The day this run checks against — **a day of its own.**
 *
 * **The suite must never touch the owner's own figures.** The owner writes the
 * actual UPI himself, and the rule being checked is that *only an
 * administrator may change it*. A suite that borrowed the newest day in the
 * books and wrote over its UPI would be fighting the very rule it is checking
 * — the owner's own number came back 403, exactly as it should — and it would
 * put that number at risk if the run were killed halfway through.
 *
 * So the suite writes a day of its own: **a short one** (the drawer came up
 * ₹770 light), with the UPI still empty, and takes it away again at the end.
 */
const FIXTURE_PETPOOJA_ID = 'verify-day-closing-fixture';
const FIXTURE_DATE = '2020-01-01';

// A run that was killed before its clean-up leaves its day behind — so it is
// taken away first, and the day's own notes and adjustments go with it.
await sb.from('day_closings').delete().eq('petpooja_id', FIXTURE_PETPOOJA_ID);

const { data: fixtureRows, error: fixtureError } = await sb
  .from('day_closings')
  .insert({
    petpooja_id: FIXTURE_PETPOOJA_ID,
    closing_date: FIXTURE_DATE,
    day_start_at: '2020-01-01T14:00:00.000Z',
    day_end_at: '2020-01-01T18:00:00.000Z',
    opened_by: 'biller (biller)',
    closed_by: 'biller (biller)',
    opening_cash: 5000,
    expected_cash: 9590,
    actual_cash: 8820,
    expected_card: 13525,
    actual_card: 13525,
    system_upi: 21459,
    cash_sales: 4590,
    card_sales: 13525,
    online_sales: 7693,
    grand_total: 62063,
    invoice_range: '27497 - 27604',
  })
  .select()
  .single();
if (fixtureError) {
  console.error(`The day's own row could not be written: ${fixtureError.message}`);
  process.exit(2);
}
const closing = fixtureRows;

/** What the actual UPI was before this run touched it — put back at the end. */
const actualUpiBefore = closing.actual_upi;

/** The day, as the route reads it. */
const readDay = async () => {
  const { body } = await json(await closingGET(get(`/api/finance/day-closing?date=${closing.closing_date}`)));
  return body.data.find((row) => row.id === closing.id) || body.data[0];
};

await check('the days are read with their figures', async () => {
  const { status, body } = await json(await closingGET(get('/api/finance/day-closing')));
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.ok(body.data.length > 0, 'no days came back');
  const row = body.data[0];
  assert.ok(row.figures, 'a day came back without its figures');
  assert.ok('cash' in row.figures && 'card' in row.figures && 'upi' in row.figures);
  assert.ok(typeof row.statusLine === 'string' && row.statusLine.length > 0);
  // **The page is told what this person may do**, so it can draw the
  // controls it is allowed to draw.
  assert.ok(row.canEditUpi !== undefined);
  assert.ok(body.powers && body.powers.verify !== undefined);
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

await check('an administrator can reduce a variance by hand, and it is kept', async () => {
  const before = await readDay();
  const variance = Number(before.figures.cash.variance);
  assert.ok(variance < 0, 'the day chosen for this check is not a short');

  const { status, body } = await json(await adjustPOST(post('/api/finance/day-closing/adjust', {
    closing_id: closing.id,
    adjustments: [{ tender: 'cash', amount: 500, note: `${MARK}: a bill entered in error` }],
  })));
  assert.equal(status, 200);
  assert.equal(body.success, true);

  const { data: stored } = await sb
    .from('day_closing_adjustments')
    .select('*')
    .eq('closing_id', closing.id)
    .eq('tender', 'cash')
    .maybeSingle();
  assert.ok(stored, 'the adjustment was not written');
  assert.equal(Number(stored.amount), 500);
  assert.match(stored.note, /Verify day closing/);
  // **The adjustment says who made it.** A record that says nothing about who
  // did it is not a record — the name is on the row, or the email if the app
  // knows no name (the rule in `lib/actor.js`).
  assert.ok(stored.created_by, 'the adjustment does not say who made it');
  assert.ok(stored.created_by_name, 'the adjustment does not say by name who made it');

  const after = await readDay();
  assert.equal(after.figures.cash.explained, Number(before.figures.cash.explained) + 500);
  assert.equal(after.figures.cash.remaining, Math.abs(variance) > 500 ? round2(variance + 500) : 0);
  // **The gross variance is untouched.**
  assert.equal(after.figures.cash.variance, variance);

  // And an empty figure takes it away again.
  const { status: cleared } = await json(await adjustPOST(post('/api/finance/day-closing/adjust', {
    closing_id: closing.id,
    adjustments: [{ tender: 'cash', amount: 0 }],
  })));
  assert.equal(cleared, 200);
  const { data: gone } = await sb
    .from('day_closing_adjustments')
    .select('id')
    .eq('closing_id', closing.id)
    .eq('tender', 'cash');
  assert.equal((gone || []).length, 0, 'the adjustment was not taken away');
});

await check('a super administrator can lift the flag, and it changes no number', async () => {
  const before = await readDay();

  const { status, body } = await json(await verifyPOST(post('/api/finance/day-closing/verify', {
    closing_id: closing.id,
    verified: true,
    note: `${MARK}: checked`,
  })));
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.ok(body.data.verified_at, 'the mark was not written');

  const after = await readDay();
  assert.equal(after.status, 'verified');
  assert.equal(after.figures.cash.variance, before.figures.cash.variance);
  assert.equal(after.figures.cash.remaining, before.figures.cash.remaining);

  // And the mark can be taken away again.
  const { status: off } = await json(await verifyPOST(post('/api/finance/day-closing/verify', {
    closing_id: closing.id,
    verified: false,
  })));
  assert.equal(off, 200);
  const { data: cleared } = await sb.from('day_closings').select('verified_at').eq('id', closing.id).single();
  assert.equal(cleared.verified_at, null);
});

// ── A second person, for the rules about who may do what ───────────────────
//
// **The actual UPI may be written once by anybody who may open a day, and
// changed afterwards by an administrator alone.** So a session is minted for
// an employee, that employee's own access is lent for the length of these
// checks and put back straight afterwards, and the two are asked the same
// question.
const { data: staffRows } = await sb.from('profiles').select('*');
const employee = (staffRows || []).find(
  (row) => !row.is_super_admin
    && row.role !== 'admin'
    && row.role !== 'super_admin'
    && (!row.access_status || row.access_status === 'active'),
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
const employeePermissionsBefore = employee.permissions || {};
await sb.from('profiles').update({
  permissions: { ...employeePermissionsBefore, view_day_closing: true, record_day_closing: true },
}).eq('id', employee.id);

try {
  await check('the actual UPI may be written once, and changed only by an administrator', async () => {
    // **The first figure is the person's own to write.**
    const { status, body } = await json(
      await closingPOST(postAs('/api/finance/day-closing', { closing_id: closing.id, actual_upi: 999.99 }, STAFF_AUTH)),
    );
    assert.equal(status, 200);
    assert.equal(Number(body.data.actual_upi), 999.99);

    // **The second one is not.** The owner's rule: *"Once entered, only give
    // admin the right to edit or change."*
    const { status: second } = await json(
      await closingPOST(postAs('/api/finance/day-closing', { closing_id: closing.id, actual_upi: 111.11 }, STAFF_AUTH)),
    );
    assert.equal(second, 403);

    // **And an administrator may change it.**
    const { status: third } = await json(
      await closingPOST(post('/api/finance/day-closing', { closing_id: closing.id, actual_upi: 111.11 })),
    );
    assert.equal(third, 200);
  });

  await check('an employee cannot reduce a variance by hand', async () => {
    const { status } = await json(await adjustPOST(postAs('/api/finance/day-closing/adjust', {
      closing_id: closing.id,
      adjustments: [{ tender: 'cash', amount: 100, note: 'not allowed' }],
    }, STAFF_AUTH)));
    assert.equal(status, 403);
    const { data: stored } = await sb
      .from('day_closing_adjustments')
      .select('id')
      .eq('closing_id', closing.id);
    assert.equal((stored || []).length, 0, 'the adjustment was written anyway');
  });

  await check('an employee cannot lift the flag', async () => {
    const { status } = await json(await verifyPOST(postAs('/api/finance/day-closing/verify', {
      closing_id: closing.id,
      verified: true,
    }, STAFF_AUTH)));
    assert.equal(status, 403);
    const { data: read } = await sb.from('day_closings').select('verified_at').eq('id', closing.id).single();
    assert.equal(read.verified_at, null, 'the day was marked anyway');
  });

  await check('an employee may write the actual UPI, but not the administrator’s mark', async () => {
    // **The books are locked down as well as the routes.** The employee's own
    // session may change the actual UPI — and nothing else on the row.
    const asEmployee = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${employeeMinted.session.access_token}` } } },
    );
    const { error: upiError } = await asEmployee
      .from('day_closings')
      .update({ actual_upi: 444.44 })
      .eq('id', closing.id);
    assert.equal(upiError, null, `the actual UPI could not be written: ${upiError?.message}`);

    const { error: markError } = await asEmployee
      .from('day_closings')
      .update({ verified_at: new Date().toISOString() })
      .eq('id', closing.id);
    assert.ok(markError, 'the administrator’s mark was written by an employee');
  });
} finally {
  // The employee's own access goes back exactly as it was found.
  await sb.from('profiles').update({ permissions: employeePermissionsBefore }).eq('id', employee.id);
  await sb.from('day_closings').update({ actual_upi: actualUpiBefore }).eq('id', closing.id);
}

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

await check('the owner’s bills come off a short — and the gross variance is still shown', async () => {
  const { body } = await json(await closingGET(get(`/api/finance/day-closing?date=${closing.closing_date}`)));
  const row = body.data[0];
  const mine = (row.ownerBills || []).filter((bill) => bill.bill_no.startsWith(MARK));
  assert.ok(mine.length > 0, 'the registered bill did not reach the day');
  assert.equal(row.figures.ownerComplimentary.count, mine.length);
  assert.equal(
    Math.round(row.figures.ownerComplimentary.total * 100) / 100,
    Math.round(mine.reduce((sum, bill) => sum + Number(bill.amount), 0) * 100) / 100,
  );
  // The gross variance is the system's own — it is not quietly written off.
  assert.equal(row.figures.cash.variance, Math.round((Number(row.actual_cash) - Number(row.expected_cash)) * 100) / 100);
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
// them all — including a run that was killed before it got here. **The day
// the suite wrote is taken away with them** — the notes and the adjustments
// go with it — and the owner's own days are never touched, so the actual UPI
// the owner wrote is still exactly as he wrote it.
const { error: noteError } = await sb.from('day_closing_notes').delete().like('body', `${MARK}%`);
if (noteError) console.error(`  ⚠️ The notes were not taken away: ${noteError.message}`);
const { error: billError } = await sb.from('owner_complimentary_bills').delete().like('bill_no', `${MARK}%`);
if (billError) console.error(`  ⚠️ The owner bills were not taken away: ${billError.message}`);
const { error: adjustmentError } = await sb.from('day_closing_adjustments').delete().like('note', `${MARK}%`);
if (adjustmentError) console.error(`  ⚠️ The adjustments were not taken away: ${adjustmentError.message}`);
const { error: fixtureDeleteError } = await sb.from('day_closings').delete().eq('petpooja_id', FIXTURE_PETPOOJA_ID);
if (fixtureDeleteError) console.error(`  ⚠️ The day's own row was not taken away: ${fixtureDeleteError.message}`);

const { data: leftNotes } = await sb.from('day_closing_notes').select('id').like('body', `${MARK}%`);
const { data: leftBills } = await sb.from('owner_complimentary_bills').select('id').like('bill_no', `${MARK}%`);
const { data: leftAdjustments } = await sb.from('day_closing_adjustments').select('id').like('note', `${MARK}%`);
const { data: leftDays } = await sb.from('day_closings').select('id').eq('petpooja_id', FIXTURE_PETPOOJA_ID);
if ((leftNotes || []).length || (leftBills || []).length || (leftAdjustments || []).length || (leftDays || []).length) {
  console.error(`  ✗ the clean-up left ${(leftNotes || []).length} note(s), ${(leftBills || []).length} bill(s), ${(leftAdjustments || []).length} adjustment(s) and ${(leftDays || []).length} day(s) behind`);
  process.exitCode = 1;
} else {
  console.log('  ✓ the clean-up left nothing behind');
}

console.log(`\n${passed} checks passed.`);
