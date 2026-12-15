/**
 * lib/dayClosing.js — the rules of the day closing.
 *
 * **The employee closes the day in Petpooja, and we read the closing back.**
 *
 * Petpooja's Day End Summary is the screen the outlet already closes on. The
 * cashier day-starts with the opening float in the till, and day-ends by
 * counting the notes and typing the card total; Petpooja then says what the
 * system expected against what was counted, and names the difference. **That
 * page is the record** — so this module reads it rather than re-closing the
 * day a second time in the ERP and hoping the two agree.
 *
 * What comes back is three tenders:
 *
 *   cash   the opening float, the cash the system says came in, and the
 *          notes that were counted
 *   card   what the system took on card, and what was counted
 *   upi    what the system took by UPI — Petpooja's closing screen does not
 *          show this, but the day's own detail does, so it is read from there
 *
 * **The actual UPI is the one figure the system cannot give.** It is the money
 * that came in by UPI on the day, and only the owner knows it — so he writes
 * it down, and until he does, the day's UPI variance is unknown and the day
 * waits.
 *
 * ## The variance, and what explains it
 *
 * The variance is **counted minus expected**. **A negative number is a
 * short** — the drawer held less than it should have — and a positive one
 * means there was more than there should have been. The owner asked for it
 * this way: *"if it's a cash short (when actual cash is less than expected,
 * show it with a negative)"*.
 *
 * Three things explain a variance, and all three are recorded here:
 *
 *   the owner's complimentary bills   a bill the owner gives away is closed
 *                                     under Cash in Petpooja, so the system
 *                                     says cash came in and the drawer never
 *                                     had it. The bill is registered, and the
 *                                     short it explains comes off the short —
 *                                     **and only a short**: a bill given away
 *                                     can never explain money that was over.
 *   a correction note                a note from a biller that says how much
 *                                     of the variance it accounts for, and
 *                                     for which tender.
 *   an administrator's adjustment    a figure an administrator writes down by
 *                                     hand, with a reason, and only after
 *                                     pressing Save — *"if an employee
 *                                     provides a good reason (a bill entered
 *                                     in error or something) and I want to
 *                                     manually adjust so the variance can be
 *                                     reduced"*.
 *
 * **The variance is never netted away silently.** The gross variance, what
 * explains it and the variance that is left over are three separate numbers,
 * and all three are shown — because a day that looks tidy only because the
 * money was quietly written off is not a tidy day, it is an unexplained one.
 *
 * ## A day that still wants an answer
 *
 * The owner's rule: *"The day in Petpooja will close. For our app, let's also
 * close, but keep them flagged — the ones that still require notes or
 * reasons."* So a day is closed the moment Petpooja closes it, and it stays
 * **flagged** while a variance nobody has accounted for is left on it.
 *
 * **A super administrator can lift the flag** — the owner's own words:
 * *"give the super admin the option to lift the flag. We can mark that status
 * as Admin verified."* Lifting the flag says the day has been looked at and
 * accepted. **It does not change any number** — the variance, what explains it
 * and what is left over are all still shown, because a day that is verified
 * and still says the drawer is short is a day somebody should be able to read
 * the reason for.
 *
 * The rules live here, away from the pages and the routes, so that the page,
 * the route and the checks cannot disagree about what a day is saying.
 */

/** The three tenders a closing is about. */
export const DAY_CLOSING_TENDERS = ['cash', 'card', 'upi'];

/** What a note on a day can be. */
export const DAY_CLOSING_NOTE_KINDS = ['note', 'correction'];

/** How a day stands. */
export const DAY_CLOSING_STATUS = {
  closed: 'closed',     // everything is in, and every variance is accounted for
  flagged: 'flagged',   // a variance is left over that nobody has said why
  waiting: 'waiting',   // a figure is still to come — the actual UPI
  verified: 'verified', // a super administrator has looked at it and lifted the flag
};

/**
 * Petpooja's times are the outlet's own wall clock — India, five and a half
 * hours ahead of UTC.
 *
 * **A day is named by the trading it belongs to, not by the clock.** The till
 * is closed somewhere between ten at night and two in the morning, so a night
 * that ends after midnight is still the previous day's trading — and the
 * bills say so: the night that ended at 00:30 on 11 December holds
 * ninety-eight bills, every one of them dated the 10th. So
 * **the trading day runs to four in the morning**, and a close before that
 * belongs to the day before. Only the instant is converted; the date is read
 * off the wall clock as it is written.
 */
const IST_OFFSET_MINUTES = 330;

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** Two places, in rupees. */
export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/**
 * A figure in rupees, with the sign in front of the money.
 *
 * **A short is a negative number, and it reads that way** — `−₹770.00`, not
 * `₹-770.00`. The sign belongs in front of the money, and it is written the
 * same way on every page.
 *
 * @param {number|null} value
 * @returns {string}
 */
export function signedRupees(value) {
  if (value === null || value === undefined) return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const amount = Math.abs(number).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return number < 0 ? `−₹${amount}` : `₹${amount}`;
}

/**
 * A number out of Petpooja's text.
 *
 * The figures come as `&#8377;&nbsp;12,892.00`, or as `-` when there was
 * nothing to say. A dash is **no figure**, not a zero — the two mean different
 * things, and the pages show them differently.
 *
 * @param {string|number|null} text
 * @returns {number|null}
 */
export function money(text) {
  if (text === null || text === undefined) return null;
  if (typeof text === 'number') return Number.isFinite(text) ? round2(text) : null;
  const cleaned = String(text)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#8377;|&#x20b9;|&rupee;/gi, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/[₹,]/g, '')
    .replace(/\s+/g, '')
    .trim();
  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned === '--') return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? round2(value) : null;
}

/**
 * The outlet's wall clock, read out of Petpooja's own text.
 *
 * `13 Dec 2026 22:58:01` is the moment the till was opened, in the outlet's
 * own time.
 *
 * @param {string} text
 * @returns {string|null} an ISO instant
 */
export function parsePetpoojaInstant(text) {
  const m = String(text || '').match(
    /(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/,
  );
  if (!m) return null;
  const month = MONTHS[m[2].slice(0, 3).toLowerCase()];
  if (!month) return null;
  const [, day, , year, hh, mm, ss] = m;
  const utc = Date.UTC(
    Number(year), month - 1, Number(day),
    hh ? Number(hh) : 0, mm ? Number(mm) : 0, ss ? Number(ss) : 0,
  ) - IST_OFFSET_MINUTES * 60000;
  const date = new Date(utc);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * The outlet's own date — the day the till was closed, as the outlet would
 * write it.
 *
 * `11 Dec 2026 00:30:15` is the **11th** of December to the outlet, even
 * though Greenwich is still on the tenth.
 *
 * @param {string} text
 * @returns {string|null} `YYYY-MM-DD`
 */
export function parsePetpoojaDate(text) {
  const m = String(text || '').match(/(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})/);
  if (!m) return null;
  const month = MONTHS[m[2].slice(0, 3).toLowerCase()];
  if (!month) return null;
  return `${m[3]}-${String(month).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`;
}

/** `2026-12-14` → `14 Dec 2026`. */
export function closingDateLabel(date) {
  const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return date || '';
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(m[3])} ${names[Number(m[2]) - 1]} ${m[1]}`;
}

/**
 * The weekday of a closed day — `Mon`, `Sun`.
 *
 * **The date is the outlet's own calendar day**, so it is read as a calendar
 * date and not moved by any time zone: a day that closed at half past
 * midnight is the day the outlet closed it on, and that is the day whose
 * weekday the owner wants to read.
 *
 * @param {string} date `YYYY-MM-DD`
 * @returns {string}
 */
export function closingWeekday(date) {
  const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(day.getTime())) return '';
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day.getUTCDay()];
}

/**
 * A closed day as the owner reads it in the summary — `Mon 14 Dec 2026`.
 *
 * @param {string} date `YYYY-MM-DD`
 * @returns {string}
 */
export function closingDayLabel(date) {
  const weekday = closingWeekday(date);
  return weekday ? `${weekday} ${closingDateLabel(date)}` : closingDateLabel(date);
}

/**
 * The Day End Summary listing, read out of the page's own HTML.
 *
 * The listing is a table whose cells carry the column they belong to in a
 * `data-title` attribute — so the reader asks for the column it wants rather
 * than counting columns from the left.
 *
 * Each row is one closing. **Two closings can fall on the same date** — the
 * outlet was closing twice a day for a few days — so the row is keyed by
 * Petpooja's own number for the day, and the date is only a label.
 *
 * @param {string} html
 * @returns {Array<object>}
 */
export function parseDayEndListing(html) {
  const rows = [];
  for (const m of String(html || '').matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const tr = m[1];
    const cells = {};
    for (const c of tr.matchAll(/<td[^>]*data-title="([^"]*)"[^>]*>([\s\S]*?)<\/td>/g)) {
      cells[c[1]] = c[2].replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    }
    if (!cells['Day end on'] && !cells['Day start on']) continue;
    const id = (tr.match(/day_end_detail\(&quot;(\d+)&quot;\)/) || [])[1]
      || (tr.match(/download_day_end_detail\/(\d+)\//) || [])[1];
    if (!id) continue;
    rows.push({
      petpooja_id: id,
      dayStartOn: cells['Day start on'] || null,
      dayEndOn: cells['Day end on'] || null,
      openedBy: cells['Day start by'] || null,
      closedBy: cells['Day end by'] || null,
      openingCash: money(cells['Day start balance']),
      expectedCash: money(cells['Expected Cash']),
      actualCash: money(cells['Actual Cash']),
      expectedCard: money(cells['Expected Card']),
      actualCard: money(cells['Actual Card']),
      invoiceRange: cells['Invoice Range'] || null,
    });
  }
  return rows;
}

/** The text of a cell, without the tags in it. */
function plain(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#8377;|&#x20b9;|&rupee;/gi, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The table under a heading, as rows of cells.
 *
 * @param {string} html
 * @param {string} heading
 * @returns {Array<Array<string>>|null}
 */
function sectionTable(html, heading) {
  const at = html.indexOf(`>${heading}<`);
  if (at === -1) return null;
  const rest = html.slice(at);
  const table = (rest.match(/<table[\s\S]*?<\/table>/) || [null])[0];
  if (!table) return null;
  const rows = [];
  for (const t of table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const cells = [...t[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) => plain(c[1]));
    if (cells.length) rows.push(cells);
  }
  return rows;
}

/**
 * How many records the listing says it is showing.
 *
 * Petpooja's list is paginated, and the page says so in one line: *"Showing 1
 * to 6 of 6 records"*. **When the two numbers at the ends differ, the week
 * did not fit on one page** — and the pull asks for that week a day at a time
 * instead of guessing how the pagination works.
 *
 * @param {string} html
 * @returns {{from: number, to: number, total: number}|null}
 */
export function dayEndRecordsShown(html) {
  const m = String(html || '').match(/Showing\s+(\d+)\s+to\s+(\d+)\s+of\s+(\d+)\s+records/i);
  if (!m) return null;
  return { from: Number(m[1]), to: Number(m[2]), total: Number(m[3]) };
}

/**
 * One day's own detail — the figures the listing does not carry.
 *
 * The listing says what the drawer should hold and what was counted. The
 * detail says what the day took — the cash, the card and **the UPI** — and it
 * carries the denominations that were counted.
 *
 * @param {string} html
 * @returns {{figures: object, denominations: Array<object>, paymentBreakdown: object, complimentary: object, grandTotal: number|null}}
 */
export function parseDayEndDetail(html) {
  const text = String(html || '');

  // The labelled figures.
  const figures = {};
  const labelled = /font-weight-600">\s*([^<]{2,60}?):\s*<\/span>([\s\S]{0,240}?)(?=<span class="font-weight-600">|<\/td>)/g;
  for (const m of text.matchAll(labelled)) {
    const label = plain(m[1]);
    if (!(label in figures)) figures[label] = plain(m[2]);
  }

  // The notes that were counted.
  //
  // **"Extra Cash" is counted too.** Petpooja's own table carries a row by
  // that name on some days — cash the cashier counted beyond the notes, with
  // no denomination of its own, just the amount. It is part of what was
  // counted, so it is kept; a row the reader does not recognise is left out,
  // because a total row counted twice is worse than a row not counted at all.
  const denominations = [];
  const denomRows = sectionTable(text, 'Denomination') || [];
  for (const cells of denomRows) {
    if (cells.length < 3) continue;
    const label = cells[0].trim();
    const total = money(cells[2]);
    if (total === null) continue;
    if (/^extra\s+cash$/i.test(label)) {
      denominations.push({ note: null, qty: null, total, extra: true });
      continue;
    }
    const note = Number(label);
    const qty = Number(cells[1]);
    if (!Number.isFinite(note) || !Number.isFinite(qty)) continue;
    denominations.push({ note, qty, total });
  }

  // What the day took, by tender.
  const paymentBreakdown = {};
  const paymentRows = sectionTable(text, 'Order Payment Detail') || [];
  for (const cells of paymentRows) {
    if (cells.length < 2) continue;
    const name = cells[0].trim();
    const value = money(cells[1]);
    if (!name || value === null) continue;
    if (name in paymentBreakdown) continue;
    paymentBreakdown[name] = value;
  }

  // The bills the owner gave away, as Petpooja sees them.
  //
  // The table ends with a row that holds the day's own total, and that row
  // has no name in its first cell — so the rows without a name are the total
  // and are not added in, or everything is counted twice.
  const complimentary = { count: 0, total: 0 };
  const compRows = sectionTable(text, 'Complimentary Orders') || [];
  for (const cells of compRows) {
    if (cells.length < 3) continue;
    if (!cells[0].trim()) continue;
    const count = Number(cells[1]);
    const total = money(cells[2]);
    if (!Number.isFinite(count)) continue;
    complimentary.count += count;
    complimentary.total = round2(complimentary.total + (total || 0));
  }

  // The day's whole.
  //
  // The grand total is a row of the payment table, not one of the labelled
  // figures — so it is read out of that table.
  let grandTotal = null;
  const paymentInfo = sectionTable(text, 'Payment Information') || [];
  for (const cells of paymentInfo) {
    if (cells.length < 2) continue;
    if (cells[0].trim() !== 'Grand Total') continue;
    grandTotal = money(cells[1]);
  }

  return { figures, denominations, paymentBreakdown, complimentary, grandTotal };
}

/**
 * A closing built from the listing and the day's detail.
 *
 * The listing is the authority for the cash and the card — it is the screen
 * the outlet closed on. The detail is the authority for the UPI, because the
 * listing does not carry it.
 *
 * @param {object} listing a row of `parseDayEndListing`
 * @param {object} detail the result of `parseDayEndDetail`
 * @returns {object} the row to write into the books
 */
export function closingFromPetpooja(listing, detail) {
  const figures = (detail && detail.figures) || {};
  const breakdown = (detail && detail.paymentBreakdown) || {};
  const cardSales = money(figures['Final Card Total']);
  const systemUpi = money(figures['Final Upi Total']);
  return {
    ...closingFromListing(listing),
    system_upi: systemUpi !== null ? systemUpi : (breakdown.UPI ?? null),
    cash_sales: money(figures['Total Cash']),
    other_cash: money(figures['Total Other Cash']),
    card_sales: cardSales !== null ? cardSales : (breakdown.Card ?? null),
    online_sales: onlineTotal(breakdown),
    grand_total: (detail && detail.grandTotal) ?? null,
    invoice_range: listing.invoiceRange || null,
    denominations: (detail && detail.denominations) || [],
    petpooja_complimentary: (detail && detail.complimentary) || { count: 0, total: 0 },
  };
}

/**
 * The hour before which a close still belongs to the previous day's trading.
 *
 * **The outlet's trading day runs to four in the morning.** The till is
 * closed somewhere between ten at night and two in the morning — the owner's
 * own words — so four in the morning is safely past the latest a night can
 * end, and every close before it is the previous day's trading.
 */
export const TRADING_DAY_CUTOFF_HOUR = 4;

/**
 * The trading day a closing belongs to.
 *
 * **A close that lands after midnight is still the previous day's trading.**
 *
 * The owner: *"an outlet is closed anytime between 10pm and 2am depending on
 * how late the operations for the day go. But the issue is if a day end is
 * completed post 12am, it will show up as day end on the next day."*
 *
 * And the bills settle it. The closing that ended at 00:30 on 11 December
 * covers bills 27039–27136 — **all ninety-eight of them are dated the 10th**,
 * and the closing that ended at 23:06 that same evening covers a hundred and
 * fourteen bills all dated the 11th. So a night that ends after midnight is
 * the trading of the day before, and **the row must carry that date** — or
 * the day's cash is filed under a day whose sales it is not, and the owner's
 * own bills, which are dated by the bill, never come off it.
 *
 * @param {string} text Petpooja's "Day end on", e.g. `11 Dec 2026 00:30:15`
 * @returns {string|null} `YYYY-MM-DD`
 */
export function tradingDayFor(text) {
  const date = parsePetpoojaDate(text);
  if (!date) return null;
  const hour = Number((String(text).match(/(\d{1,2}):(\d{2})/) || [])[1] || 0);
  if (hour >= TRADING_DAY_CUTOFF_HOUR) return date;
  return shiftDay(date, -1);
}

/**
 * A closing built from the listing alone.
 *
 * These are the figures the listing carries: the cash and the card, and when
 * the day was opened and closed.
 *
 * @param {object} listing a row of `parseDayEndListing`
 * @returns {object} the row to write into the books
 */
export function closingFromListing(listing) {
  return {
    petpooja_id: listing.petpooja_id,
    closing_date: tradingDayFor(listing.dayEndOn),
    day_start_at: parsePetpoojaInstant(listing.dayStartOn),
    day_end_at: parsePetpoojaInstant(listing.dayEndOn),
    opened_by: listing.openedBy || null,
    closed_by: listing.closedBy || null,
    opening_cash: listing.openingCash,
    expected_cash: listing.expectedCash,
    actual_cash: listing.actualCash,
    expected_card: listing.expectedCard,
    actual_card: listing.actualCard,
    invoice_range: listing.invoiceRange || null,
  };
}

/**
 * A day, moved by a number of days — in the outlet's own calendar.
 *
 * @param {string} isoDay `YYYY-MM-DD`
 * @param {number} days
 * @returns {string} `YYYY-MM-DD`
 */
export function shiftDay(isoDay, days) {
  const [y, m, d] = String(isoDay).split('-').map(Number);
  const moved = new Date(Date.UTC(y, m - 1, d) + days * 86400000);
  return `${moved.getUTCFullYear()}-${String(moved.getUTCMonth() + 1).padStart(2, '0')}-${String(moved.getUTCDate()).padStart(2, '0')}`;
}

/**
 * The date the way Petpooja's own form wants it: `15 Nov 2026`.
 *
 * @param {string} isoDay `YYYY-MM-DD`
 * @returns {string}
 */
export function petpoojaDayText(isoDay) {
  const [y, m, d] = String(isoDay).split('-').map(Number);
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d} ${names[m - 1]} ${y}`;
}

/** What the day's online orders came to. */
function onlineTotal(breakdown) {
  let total = 0;
  let found = false;
  for (const [name, value] of Object.entries(breakdown || {})) {
    if (!/swiggy|zomato|eazydiner|online|website|toing/i.test(name)) continue;
    total = round2(total + value);
    found = true;
  }
  return found ? total : null;
}

/**
 * The owner's complimentary bills, as one figure.
 *
 * @param {Array<object>} bills
 * @returns {{total: number, count: number}}
 */
export function complimentaryTotal(bills) {
  const rows = bills || [];
  return {
    total: round2(rows.reduce((sum, bill) => sum + (Number(bill.amount) || 0), 0)),
    count: rows.length,
  };
}

/**
 * What a day is saying.
 *
 * The gross variance, what explains it, and what is left over — three numbers
 * for each tender, and never one number where there should be three.
 *
 * **The variance is counted minus expected, so a short is a negative number.**
 *
 * Three things explain a variance:
 *
 *   the owner's own bills   they close under Cash in Petpooja, so they can
 *                           only ever explain a **short** — a bill given away
 *                           is never the reason a drawer was over
 *   a correction note       what a biller says accounts for it
 *   an administrator's      what an administrator wrote down by hand, with a
 *   adjustment             reason, and only after pressing Save
 *
 * **An explanation reduces the variance; it never turns it round.** A day that
 * was short by ₹770 with ₹500 explained is still short by ₹270 — it does not
 * become a day that was over by ₹270.
 *
 * @param {object} closing the row from the books
 * @param {{notes?: Array<object>, complimentary?: Array<object>, adjustments?: Array<object>}} context
 * @returns {object}
 */
export function closingFigures(closing, context = {}) {
  const notes = context.notes || [];
  const bills = context.complimentary || [];
  const adjustments = context.adjustments || [];

  const corrections = { cash: 0, card: 0, upi: 0 };
  for (const note of notes) {
    if (note.kind !== 'correction') continue;
    const tender = note.tender;
    if (!tender || !(tender in corrections)) continue;
    corrections[tender] = round2(corrections[tender] + (Number(note.amount) || 0));
  }

  // What an administrator wrote down by hand, tender by tender.
  const byHand = { cash: 0, card: 0, upi: 0 };
  const adjusted = [];
  for (const row of adjustments) {
    const tender = row.tender;
    if (!tender || !(tender in byHand)) continue;
    const amount = round2(Number(row.amount) || 0);
    byHand[tender] = round2(byHand[tender] + amount);
    adjusted.push({ tender, amount, note: row.note || null });
  }

  const owner = complimentaryTotal(bills);

  /**
   * One tender's three numbers.
   *
   * @param {number|null} expected what the system says
   * @param {number|null} actual what was counted
   * @param {number} explainedBy what accounts for it
   */
  const tender = (expected, actual, explainedBy) => {
    const hasExpected = expected !== null && expected !== undefined;
    const hasActual = actual !== null && actual !== undefined;
    const variance = hasExpected && hasActual
      ? round2(Number(actual) - Number(expected))
      : null;
    const explained = round2(explainedBy || 0);

    // **An explanation reduces the variance; it never turns it round.**
    let remaining = null;
    if (variance !== null) {
      const left = Math.abs(variance) - explained;
      remaining = left > 0 ? round2(variance < 0 ? -left : left) : 0;
    }

    return {
      expected: hasExpected ? Number(expected) : null,
      actual: hasActual ? Number(actual) : null,
      variance,
      explained,
      remaining,
    };
  };

  // The cash variance, read on its own — because **the owner's own bills can
  // only explain a short**, and whether the day is short is what decides it.
  const cashVariance = tender(closing.expected_cash, closing.actual_cash, 0).variance;
  const ownerExplains = cashVariance !== null && cashVariance < 0 ? owner.total : 0;

  const cash = tender(
    closing.expected_cash,
    closing.actual_cash,
    round2(ownerExplains + corrections.cash + byHand.cash),
  );
  const card = tender(
    closing.expected_card,
    closing.actual_card,
    round2(corrections.card + byHand.card),
  );
  const upi = tender(
    closing.system_upi,
    closing.actual_upi,
    round2(corrections.upi + byHand.upi),
  );

  // **A variance of more than a rupee is a variance.** The figures are rupees
  // and paise, and anything under a rupee is the counting, not the money.
  const isGap = (value) => value !== null && Math.abs(value) >= 1;

  const gaps = [];
  if (isGap(cash.remaining)) gaps.push({ tender: 'cash', amount: cash.remaining });
  if (isGap(card.remaining)) gaps.push({ tender: 'card', amount: card.remaining });
  if (isGap(upi.remaining)) gaps.push({ tender: 'upi', amount: upi.remaining });

  const waiting = [];
  // The UPI is waiting on two things: the system's own figure, which is read
  // from the day's detail, and the owner's figure, which only he knows.
  if (closing.system_upi === null || closing.system_upi === undefined) waiting.push('upi');
  if (closing.actual_upi === null || closing.actual_upi === undefined) waiting.push('upi');

  // **A day an administrator has looked at is not flagged any more.** The
  // numbers stay exactly as they are — the flag is lifted, not the money.
  const verified = Boolean(closing.verified_at);

  const status = verified
    ? DAY_CLOSING_STATUS.verified
    : gaps.length > 0
      ? DAY_CLOSING_STATUS.flagged
      : waiting.length > 0
        ? DAY_CLOSING_STATUS.waiting
        : DAY_CLOSING_STATUS.closed;

  return {
    cash,
    card,
    upi,
    ownerComplimentary: owner,
    corrections,
    adjustments: adjusted,
    notes: notes.length,
    gaps,
    waiting,
    verified,
    status,
  };
}

/**
 * The money nobody has accounted for — the three tenders' own variances, added
 * up.
 *
 * **It is the amount that still wants an answer**, and it is shown beside the
 * gross variance, so nothing is quietly written off. A variance of less than a
 * rupee is the counting, not the money, and is not counted.
 *
 * The figures are added up by their **size**, not by their sign: a drawer
 * that is short and a card box that is over are both money that does not add
 * up, and one does not cancel the other out.
 *
 * @param {object} figures the result of `closingFigures`
 * @returns {number}
 */
export function stillToExplain(figures) {
  const total = DAY_CLOSING_TENDERS.reduce((sum, tender) => {
    const value = figures?.[tender]?.remaining;
    if (value === null || value === undefined) return sum;
    if (Math.abs(value) < 1) return sum;
    return sum + Math.abs(value);
  }, 0);
  return round2(total);
}

/**
 * The day in a sentence — why it is flagged, or that it is not.
 *
 * @param {object} closing
 * @param {object} figures the result of `closingFigures`
 * @returns {string}
 */
export function closingStatusLine(closing, figures) {
  // **A day an administrator has looked at says so.** The numbers underneath
  // are untouched — the flag is lifted, not the money.
  if (figures.verified) {
    return 'An administrator has looked at this day and lifted the flag. The figures are unchanged.';
  }
  if (figures.gaps.length === 0 && figures.waiting.length === 0) {
    return 'Every tender is in, and every difference is accounted for.';
  }
  const parts = [];
  for (const gap of figures.gaps) {
    // **A short is negative**, so the sign says which way it went.
    const word = gap.amount < 0 ? 'short by' : 'over by';
    const what = { cash: 'the drawer', card: 'the card', upi: 'the UPI' }[gap.tender];
    parts.push(`${what} is ${word} ₹${Math.abs(gap.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`);
  }
  if (figures.waiting.length > 0) {
    const upiUnknown = closing.actual_upi === null || closing.actual_upi === undefined;
    parts.push(
      upiUnknown
        ? 'the actual UPI has not been entered yet'
        : "the UPI the system took was not read",
    );
  }
  const line = parts.join('; ');
  return line.charAt(0).toUpperCase() + line.slice(1) + '.';
}

/**
 * The money in words, for the day — what the drawer should have held.
 *
 * **The owner's own bills come off it only when the drawer came up short.**
 * A bill the owner gave away closes under Cash, so it explains a drawer that
 * was short; it never explains money that was over.
 *
 * @param {object} closing
 * @param {object} figures
 * @returns {number} the drawer money that was expected, less the owner's bills
 */
export function expectedDrawer(closing, figures) {
  const expected = Number(closing.expected_cash || 0);
  const owner = figures?.ownerComplimentary?.total || 0;
  const variance = figures?.cash?.variance;
  const short = variance !== null && variance !== undefined && variance < 0;
  return round2(expected - (short ? owner : 0));
}

/**
 * The notes that were counted, added up.
 *
 * It should come to what was counted in the drawer — the denominations and
 * the extra cash are the same money — so the page can say so when they do.
 *
 * @param {Array<object>} denominations
 * @returns {number}
 */
export function denominationTotal(denominations) {
  return round2((denominations || []).reduce((sum, row) => sum + (Number(row.total) || 0), 0));
}
