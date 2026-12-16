/**
 * lib/nightlyPull.js — the work of a nightly pull, in one place.
 *
 * ## Why this file exists
 *
 * The pull runs in two places now:
 *
 *   - the **office computer**, on a launchd job (`scripts/nightly-sync.mjs`);
 *   - the **Vercel route**, woken by GitHub Actions for the nightly run and
 *     asked directly for the backfills and the 90-day purchase refresh
 *     (`app/api/sync/route.js`).
 *
 * Each of them has its own way of getting a browser and its own way of
 * remembering what it did. None of them has its own way of doing the pull:
 * the reports that are pulled, the order they are pulled in, the sheets that
 * are read back into the books and the mail that says it went wrong are
 * **the same work everywhere**, and they are here so they cannot drift.
 */

import { todayInIST } from './financePeriod.js';

// ---------------------------------------------------------------------------
// The reports
// ---------------------------------------------------------------------------

/**
 * The reports the nightly run pulls.
 *
 * These are the finance ones. The reports that feed variable pay are left
 * alone: variable pay is paused, and the owner asked for it to stay that way
 * until he says otherwise.
 */
export const NIGHTLY_REPORTS = [
  'due_payment',        // who owes the restaurant money
  'executive',          // the revenue split
  'purchase_invoices',  // the vendor bills
  'purchase_returns',   // the debit notes
  'customer_orders',    // the last 90 days of orders
  'customer_ratings',   // the platform reviews
];

/**
 * The older half of the customer history.
 *
 * It reaches back to March 2026 and it does not change with the day, so it
 * is pulled once a week — on Sunday, the same day the hosted run pulled it.
 */
export const WEEKLY_REPORTS = [
  'customer_orders_history',
  'customer_ratings_history',
];

/**
 * The reports for a given day.
 *
 * @param {Date} [date]
 * @returns {string[]}
 */
export function reportsForToday(date = new Date()) {
  const weekday = date.toLocaleDateString('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
  });
  const reports = [...NIGHTLY_REPORTS];
  if (weekday === 'Sun') reports.push(...WEEKLY_REPORTS);
  return reports;
}

/**
 * The two sets of reports, by name.
 *
 * A computer has no time limit, so it pulls the older history in the same
 * session as the night's reports. **The Vercel route does not**: a function is
 * allowed five minutes, and the history pull has been known to take more than
 * five on its own, so it is given a run of its own.
 */
export const REPORT_SETS = {
  nightly: NIGHTLY_REPORTS,
  weekly: WEEKLY_REPORTS,
};

// ---------------------------------------------------------------------------
// The output of the run
// ---------------------------------------------------------------------------

/**
 * Keep what the run said, so the failure mail can quote it.
 *
 * The sync engine says a great deal while it works, and the useful part of it
 * is what went wrong. The lines are kept as they are printed, and the last
 * of them is what the mail quotes.
 *
 * @param {() => Promise<any>} run
 * @returns {Promise<{result: any, lines: string[]}>}
 */
export async function captureOutput(run) {
  const lines = [];
  const originals = {
    log: console.log.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
  };
  const keep = (level) => (...args) => {
    lines.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
    if (lines.length > 200) lines.shift();
    originals[level](...args);
  };
  console.log = keep('log');
  console.warn = keep('warn');
  console.error = keep('error');

  try {
    const result = await run();
    return { result, lines };
  } finally {
    console.log = originals.log;
    console.warn = originals.warn;
    console.error = originals.error;
  }
}

/**
 * The lines worth reading in a failed run — the errors, and what came before
 * them.
 *
 * @param {string[]} [lines]
 * @returns {string}
 */
export function whatWentWrong(lines = []) {
  const errors = lines.filter((line) => /❌|⚠️|Error|error:|failed/i.test(line));
  const picked = (errors.length ? errors : lines).slice(-8);
  return picked.map((line) => line.slice(0, 300)).join('\n');
}

// ---------------------------------------------------------------------------
// The pull
// ---------------------------------------------------------------------------

/**
 * The Petpooja reports.
 *
 * Finance-only, so the variable-pay figures and the pay periods are left
 * alone. The whole set runs in **one** browser session — the hosted run had
 * to split it into six requests because a serverless function may only run
 * for five minutes, and a computer has no such limit.
 *
 * @param {string[]} reportSet
 * @returns {Promise<{ok: boolean, pulled: number, failed: number, lines: string[]}>}
 */
export async function pullPetpoojaReports(reportSet) {
  process.env.SYNC_FINANCE_ONLY = '1';
  process.env.SYNC_REPORTS = reportSet.join(',');

  // Nobody is watching a scheduled run, so the browser does not need a
  // window. A window would also fight with a locked screen.
  if (process.env.PETPOOJA_HEADLESS === undefined) {
    process.env.PETPOOJA_HEADLESS = 'true';
  }

  // This module sends its own mail — one a day, with the whole day's story
  // in it — so the engine's per-run mail would be a second mail for the
  // same thing.
  process.env.SYNC_FAILURE_EMAIL = 'off';

  const { runPetpoojaSync } = await import('../scripts/petpooja-sync.mjs');

  const { result: outcome, lines } = await captureOutput(() => runPetpoojaSync());

  const failed = Number(outcome?.failedReports || 0);
  const pulled = Number(outcome?.successfulReports || 0);
  console.log(`📥 Petpooja: ${pulled} report(s) pulled, ${failed} failed.`);
  return { ok: failed === 0, pulled, failed, lines };
}

/**
 * The accountant's invoice sheet.
 *
 * The sheet is where a bill is *written down*; this is where it is read
 * back into the books.
 *
 * @param {object} supabase a service-role client
 * @returns {Promise<{ok: boolean, skipped?: boolean}>}
 */
export async function pullInvoiceSheet(supabase) {
  const { fetchGoogleSheetsData, googleSheetsConfigured } = await import('./googleSheetsService.js');
  const { parseInvoiceSheet, writeInvoiceSheet } = await import('./invoiceSheet.js');

  if (!googleSheetsConfigured()) {
    console.log('📄 The invoice sheet is not set up on this machine — skipped.');
    return { ok: true, skipped: true };
  }

  const spreadsheetId =
    process.env.INVOICE_SHEET_SPREADSHEET_ID || process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!spreadsheetId) {
    console.log('📄 The invoice sheet has no spreadsheet id — skipped.');
    return { ok: true, skipped: true };
  }

  const rows = await fetchGoogleSheetsData({
    spreadsheetId,
    sheetName: process.env.INVOICE_SHEET_NAME || 'Invoices',
    range: 'A:AZ',
  });

  const parsed = parseInvoiceSheet(rows);
  if (!parsed.ok) throw new Error(`The invoice sheet could not be read: ${parsed.error}`);

  // **A row that was not read is said out loud.**
  //
  // The sheet is the record, so a row the reader could not make sense of — a
  // bill with no date, most of all — is a bill that did not reach the books.
  // Saying nothing about it would make it look as though it had.
  if (parsed.skipped.length) {
    console.log(`📄 ${parsed.skipped.length} row(s) on the sheet were not read:`);
    for (const row of parsed.skipped) {
      console.log(`   line ${row.line}: ${row.reason}`);
    }
  }

  const written = await writeInvoiceSheet(supabase, parsed.entries);
  console.log(
    `📄 Invoice sheet: ${written.expensesWritten} bill(s) and ${written.pettyWritten} petty entr(ies) written, ` +
      `${written.expensesUpdated + written.pettyUpdated} updated, ${written.skippedExisting} already on record.`,
  );
  return { ok: true };
}

/**
 * The customer feedback sheet.
 *
 * The answers the floor wrote down, read back into the books. The sheet is
 * found **by heading**, so a range that stopped short of a column would
 * lose that column quietly — and a lost column is a lost answer.
 *
 * @param {object} supabase a service-role client
 * @returns {Promise<{ok: boolean, skipped?: boolean}>}
 */
export async function pullFeedbackSheet(supabase) {
  const { fetchGoogleSheetsData, googleSheetsConfigured } = await import('./googleSheetsService.js');
  const {
    FEEDBACK_SHEET_ID,
    FEEDBACK_SHEET_NAME,
    FEEDBACK_SHEET_RANGE,
    parseFeedbackSheet,
    syncFeedback,
  } = await import('./feedbackSheet.js');

  if (!googleSheetsConfigured()) {
    console.log('📝 The customer feedback sheet is not set up on this machine — skipped.');
    return { ok: true, skipped: true };
  }

  const rows = await fetchGoogleSheetsData({
    spreadsheetId: FEEDBACK_SHEET_ID,
    sheetName: FEEDBACK_SHEET_NAME,
    range: FEEDBACK_SHEET_RANGE,
  });

  const parsed = parseFeedbackSheet(rows);
  if (!parsed.ok) throw new Error(`The feedback sheet could not be read: ${parsed.error}`);

  const written = await syncFeedback(supabase, parsed.responses);
  console.log(
    `📝 Feedback sheet: ${written.responses} response(s) written — ` +
      `${written.linked} matched to an order, ${written.unlinked} without one.`,
  );
  return { ok: true };
}

/**
 * The Google reviews.
 *
 * The listing is read through the Google Business Profile API, as a manager
 * of it. The token lives in the database, so nothing extra is needed here.
 * A listing that is not connected is **skipped**, not a failure: the nightly
 * run has to keep working whether or not the Business Profile is set up.
 *
 * @param {object} supabase a service-role client
 * @returns {Promise<{ok: boolean, skipped?: boolean}>}
 */
export async function pullGoogleReviews(supabase) {
  const { pullGoogleReviews: pull } = await import('./googleReviews.js');

  try {
    const written = await pull(supabase);
    console.log(
      `⭐ Google: ${written.reviews} review(s) written — Google's own rating ` +
        `${written.averageRating ?? '—'} from ${written.totalReviewCount ?? '—'} ratings ` +
        `on "${written.listing}".`,
    );
    for (const row of written.refused || []) {
      console.log(`↷ One review was not counted — ${row.reason}.`);
    }
    return { ok: true };
  } catch (err) {
    // Not connected is not a failure — it is the same rule as the sheets.
    if (err?.code === 'NOT_CONNECTED' || err?.code === 'NO_BUSINESS_SCOPE') {
      console.log(`↷ The Google reviews were not pulled — ${err.message}`);
      return { ok: true, skipped: true };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// The whole night
// ---------------------------------------------------------------------------

/**
 * The whole night.
 *
 * The Petpooja reports, then the accountant's sheet, the feedback sheet and
 * the Google reviews. A failure in one does not stop the others — the books
 * are better off with the sheet in them and without the reviews than with
 * neither.
 *
 * Every step is timed. There is no way to know which part is the slow one
 * without a clock, and the clock is what says whether the job fits inside
 * the time its host allows.
 *
 * @param {{supabase: object, reportSet: string[]}} input
 * @returns {Promise<{ok: boolean, failed: number, detail: string, timings: Array<[string, number]>}>}
 */
export async function pullEverything({ supabase, reportSet, sheets = true, reviews = true }) {
  let failed = 0;
  const timings = [];
  const lines = [];
  let petpooja = { pulled: 0, failed: 0, lines: [] };

  const timed = async (label, work) => {
    const startedAt = Date.now();
    try {
      return await work();
    } finally {
      const seconds = Math.round((Date.now() - startedAt) / 1000);
      timings.push([label, seconds]);
      console.log(`⏱ ${label}: ${seconds}s`);
    }
  };

  try {
    const result = await timed('Petpooja reports', () => pullPetpoojaReports(reportSet));
    petpooja = result;
    lines.push(...(result.lines || []));
    if (!result.ok) failed += result.failed || 1;
  } catch (err) {
    console.error('❌ The Petpooja pull failed:', err.message);
    failed += 1;
  }

  // The sheets and the reviews are the night's own work. The weekly history
  // run does not need them — they are not part of the history — so it does
  // not repeat them.
  const later = [];
  if (sheets) later.push(pullInvoiceSheet, pullFeedbackSheet);
  if (reviews) later.push(pullGoogleReviews);

  for (const pull of later) {
    try {
      const result = await timed(pull.name.replace('pull', 'Pull '), () => pull(supabase));
      if (!result.ok) failed += 1;
    } catch (err) {
      console.error(`❌ ${pull.name} failed: ${err.message}`);
      failed += 1;
    }
  }

  return {
    ok: failed === 0,
    failed,
    detail: whatWentWrong(lines),
    timings,
    petpooja: { pulled: petpooja.pulled || 0, failed: petpooja.failed || 0 },
  };
}

// ---------------------------------------------------------------------------
// The mail
// ---------------------------------------------------------------------------

/**
 * Which mail, if any, this run sends.
 *
 * The rule is that the mail reports **what actually happened**:
 *
 *   - a pull that did not finish → the mail says the books were not pulled,
 *     and says what failed;
 *   - a pull that finished but had to catch the morning up → the mail says
 *     the books are up to date;
 *   - a pull that finished on time → **no mail at all**.
 *
 * **One mail a day, at the most.** A run that has already told the owner
 * today says nothing more, however it turns out.
 *
 * @param {{ok: boolean, afterNoon: boolean, morningPullMissed: boolean, alreadyTold: boolean}} input
 * @returns {'none' | 'caught-up' | 'failed'}
 */
export function pullMailOutcome({ ok, afterNoon, morningPullMissed, alreadyTold }) {
  if (alreadyTold) return 'none';
  if (!ok) return 'failed';
  if (afterNoon && morningPullMissed) return 'caught-up';
  return 'none';
}

/**
 * The mail that says the books were not pulled.
 *
 * It goes out once a day, at the most, and it says why — a report that did
 * not come through, or a machine that was not switched on.
 *
 * The mail the sync engine sends on a failed report is switched off while a
 * scheduled run is going (`SYNC_FAILURE_EMAIL=off`), because that one would
 * be a second mail for the same thing. What it says is put in this mail
 * instead.
 *
 * @param {string} reason
 * @param {string} [detail]
 * @returns {{subject: string, text: string, html: string}}
 */
export function missedMessage(reason, detail = '') {
  const date = todayInIST();
  const subject = `⚠️ The books were not pulled today (${date})`;
  const text =
    `The nightly pull did not finish today.\n\n` +
    `${reason}\n\n` +
    (detail ? `What the run said:\n${detail}\n\n` : '') +
    `The job runs again at the next time it is scheduled, so the books will catch up ` +
    `on their own — but it is worth a look at why the pull did not finish.\n`;
  const html =
    `<div style="font-family:Arial,sans-serif;color:#333;max-width:600px;margin:0 auto">` +
    `<h2 style="font-size:20px">⚠️ The books were not pulled today</h2>` +
    `<p><b>${date}</b> — ${reason}</p>` +
    (detail
      ? `<pre style="background:#f3f4f6;padding:12px;border-radius:6px;font-size:12px;` +
        `white-space:pre-wrap;overflow-x:auto">${escapeForHtml(detail)}</pre>`
      : '') +
    `<p>The job runs again at the next time it is scheduled, so the books will catch up ` +
    `on their own — but it is worth a look at why the pull did not finish.</p>` +
    `</div>`;
  return { subject, text, html };
}

/**
 * The mail that says the books are up to date.
 *
 * It goes out when a pull had to catch up — the computer was off in the
 * morning, so the noon pull did the morning's work as well — and it says
 * what **actually happened**, which is that the books are up to date now.
 *
 * This is the opposite of the failure mail, and the two are never confused:
 * a run that finished never sends the mail that says the books were missed.
 *
 * @param {string} reason
 * @param {string} [detail]
 * @returns {{subject: string, text: string, html: string}}
 */
export function caughtUpMessage(reason, detail = '') {
  const date = todayInIST();
  const subject = `✅ The books are up to date (${date})`;
  const text =
    `The books are up to date.\n\n` +
    `${reason}\n\n` +
    (detail ? `What the run said:\n${detail}\n\n` : '') +
    `The job runs again at the next time it is scheduled, and it will skip itself for ` +
    `the rest of the day because the books have already been pulled.\n`;
  const html =
    `<div style="font-family:Arial,sans-serif;color:#333;max-width:600px;margin:0 auto">` +
    `<h2 style="font-size:20px">✅ The books are up to date</h2>` +
    `<p><b>${date}</b> — ${reason}</p>` +
    (detail
      ? `<pre style="background:#f3f4f6;padding:12px;border-radius:6px;font-size:12px;` +
        `white-space:pre-wrap;overflow-x:auto">${escapeForHtml(detail)}</pre>`
      : '') +
    `<p>The job runs again at the next time it is scheduled, and it will skip itself for ` +
    `the rest of the day because the books have already been pulled.</p>` +
    `</div>`;
  return { subject, text, html };
}

/** A detail that is put into the mail as it is, without breaking the page. */
function escapeForHtml(text) {
  return String(text).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
}

/**
 * The mail that says the books were not pulled.
 *
 * @param {string} reason
 * @param {string} [detail]
 * @returns {Promise<boolean>} true when the mail went out
 */
export async function sendMissedEmail(reason, detail = '') {
  const { sendMail } = await import('./notificationService.js');
  const message = missedMessage(reason, detail);
  const sent = await sendMail(message);
  console.log(sent ? `📧 Mail sent: ${message.subject}` : `⚠️ The mail could not be sent: ${message.subject}`);
  return sent;
}

/**
 * The mail that says the books are up to date.
 *
 * @param {string} reason
 * @param {string} [detail]
 * @returns {Promise<boolean>} true when the mail went out
 */
export async function sendCaughtUpEmail(reason, detail = '') {
  const { sendMail } = await import('./notificationService.js');
  const message = caughtUpMessage(reason, detail);
  const sent = await sendMail(message);
  console.log(sent ? `📧 Mail sent: ${message.subject}` : `⚠️ The mail could not be sent: ${message.subject}`);
  return sent;
}
