/**
 * scripts/nightly-sync.mjs — the nightly pull, run on the computer.
 *
 * ## What this is
 *
 * The books come from three places: the Petpooja reports, the accountant's
 * own sheet, and the reviews on our Google listing. Until 1 December 2026
 * that happened on Vercel — a scheduled GitHub job asked a serverless
 * function to do it, and the function ran a real headless Chrome to scrape
 * Petpooja.
 *
 * It worked, but it spent **Vercel's free allowance**. The free tier
 * includes four hours of computing a month, and the scrape alone was using
 * about four and a half. Going over the line on the free plan does not mean
 * a bill: it means Vercel **pauses the whole team**, and the site answers
 * `503 DEPLOYMENT_PAUSED` to everybody — the restaurant's books, payroll
 * and rosters included — until the allowance clears and Vercel is asked to
 * unpause it.
 *
 * So the nightly pull runs here, on the computer in the office. The computer
 * has an ordinary internet address, so Petpooja is happy to talk to it, and
 * the hours Vercel was spending are spent on nothing.
 *
 * ## What it does
 *
 *   1. If the books were already pulled today, it does nothing at all.
 *   2. Otherwise it pulls:
 *        - the Petpooja reports — the finance ones; variable pay is paused
 *          and stays untouched
 *        - the accountant's invoice sheet, into the books
 *        - the customer feedback sheet, into the books
 *        - the Google reviews, into the books
 *   3. It records what happened, so tomorrow knows.
 *
 * ## When it runs
 *
 *   - **when the computer starts** — the morning pull. `launchd` runs the job
 *     at every sign-in, and the job skips itself when the books were
 *     already pulled that day.
 *   - **at noon** — the checkpoint. If the morning pull never happened (the
 *     computer was shut, or the pull failed), this is the last chance
 *     before the owner is told.
 *
 * ## The failure email
 *
 * The sync engine already sends one when a report fails. This script adds
 * the other half: if noon comes and the books were never pulled, the owner
 * is told that too. One mail a day at the most, never two for the same
 * thing.
 *
 * ## Running it by hand
 *
 *   node scripts/nightly-sync.mjs           # the nightly pull
 *   node scripts/nightly-sync.mjs --force   # even if it was already done today
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(__dirname, 'petpooja-config.json');

// This script's own record of what it has done.
//
// It is **not** the engine's `last-successful-sync.json`. The engine writes
// that file after every run, whether or not every report came through — and
// a run of one report would then look like a whole day's pull. This file is
// written only when the whole nightly pull finished with nothing failed.
//
// It lives on the machine, not in the project: it says what **this computer**
// has done today, and a computer that has never run the job has nothing to
// remember.
const STATE_PATH = join(
  homedir(),
  'Library',
  'Application Support',
  'Atelier',
  'nightly-sync-state.json',
);

const SMTP_PASS_PATH = join(homedir(), '.atelier-smtp-pass');

// The reports the nightly run pulls.
//
// These are the finance ones. The reports that feed variable pay are left
// alone: variable pay is paused, and the owner asked for it to stay that way
// until he says otherwise.
const NIGHTLY_REPORTS = [
  'due_payment',        // who owes the restaurant money
  'executive',          // the revenue split
  'purchase_invoices',  // the vendor bills
  'purchase_returns',   // the debit notes
  'customer_orders',    // the last 90 days of orders
  'customer_ratings',   // the platform reviews
];

// The older half of the customer history.
//
// It reaches back to March 2026 and it does not change with the day, so it
// is pulled once a week — on Sunday, the same day the serverless run pulled
// it.
const WEEKLY_REPORTS = [
  'customer_orders_history',
  'customer_ratings_history',
];

// ---------------------------------------------------------------------------
// The small helpers
// ---------------------------------------------------------------------------

/** Today, in the restaurant's own time. The day rolls over at midnight there. */
function todayInIST(date = new Date()) {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/** The time of day, in the restaurant's own time. */
function timeInIST(date = new Date()) {
  return date.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/**
 * Put the local settings into the environment.
 *
 * The file `scripts/petpooja-config.json` holds them on this machine. It is
 * gitignored, so the credentials in it never leave the computer. An
 * environment variable that is already set wins — that is how the GitHub
 * runner and Vercel keep their own.
 */
function loadLocalConfig() {
  if (!existsSync(CONFIG_PATH)) {
    console.error(`❌ There is no ${CONFIG_PATH}.`);
    console.error('   Run:  node scripts/setup-petpooja.mjs   (one-time setup)');
    process.exit(1);
  }

  let config;
  try {
    config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
  } catch (err) {
    console.error('❌ Could not read petpooja-config.json:', err.message);
    process.exit(1);
  }

  for (const [key, value] of Object.entries(config)) {
    if (process.env[key] === undefined) process.env[key] = String(value ?? '');
  }
  return config;
}

/**
 * The mail password, if the machine has it.
 *
 * The failure mail goes through Gmail, and Gmail wants an *app password* —
 * not the account's own password. It is kept in one file, `~/.atelier-smtp-pass`,
 * so it is never written into the project and never committed. Without it
 * the run still works; only the failure mail is skipped, and the run says so
 * out loud.
 */
function loadMailPassword() {
  if (process.env.SMTP_USER && process.env.SMTP_PASS) return true;
  if (!existsSync(SMTP_PASS_PATH)) return false;

  try {
    const pass = readFileSync(SMTP_PASS_PATH, 'utf8').trim();
    if (!pass) return false;
    process.env.SMTP_PASS = pass;
    if (!process.env.SMTP_USER) {
      // The account that sends the mail. The file only holds the password;
      // the address comes from the local settings.
      const config = loadLocalConfig();
      process.env.SMTP_USER = config.SMTP_USER || 'atelier.trivandrum@gmail.com';
    }
    return true;
  } catch {
    return false;
  }
}

/** What the last run left behind. */
function readState() {
  if (!existsSync(STATE_PATH)) return {};
  try {
    return JSON.parse(readFileSync(STATE_PATH, 'utf8')) || {};
  } catch {
    return {};
  }
}

/** Leave a note for the next run. */
function writeState(state) {
  try {
    mkdirSync(dirname(STATE_PATH), { recursive: true });
    writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
  } catch (err) {
    console.error('⚠️ Could not write the sync state:', err.message);
  }
}

/**
 * The reports for today.
 *
 * The older customer history is pulled on Sunday, the same day the
 * serverless run pulled it.
 */
function reportsForToday(date = new Date()) {
  const weekday = date.toLocaleDateString('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
  });
  const reports = [...NIGHTLY_REPORTS];
  if (weekday === 'Sun') reports.push(...WEEKLY_REPORTS);
  return reports;
}

// ---------------------------------------------------------------------------
// The pull
// ---------------------------------------------------------------------------

/**
 * The Petpooja reports.
 *
 * Finance-only, so the variable-pay figures and the pay periods are left
 * alone. The whole set runs in **one** browser session here — the serverless
 * run had to split it into six requests because a function may only run for
 * five minutes, and a computer has no such limit.
 */
async function pullPetpooja() {
  process.env.SYNC_FINANCE_ONLY = '1';
  process.env.SYNC_REPORTS = reportsForToday().join(',');
  // Nobody is watching a scheduled run, so the browser does not need a
  // window. A window would also fight with a locked screen.
  process.env.PETPOOJA_HEADLESS = 'true';
  // This script sends its own mail — one a day, with the whole day's story
  // in it — so the engine's per-run mail would be a second mail for the
  // same thing.
  process.env.SYNC_FAILURE_EMAIL = 'off';

  const { runPetpoojaSync } = await import('./petpooja-sync.mjs');

  // The engine says a great deal while it works, and the useful part of it
  // is what went wrong. It is kept here so the failure mail can quote it.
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

  let outcome;
  try {
    outcome = await runPetpoojaSync();
  } finally {
    console.log = originals.log;
    console.warn = originals.warn;
    console.error = originals.error;
  }

  const failed = Number(outcome?.failedReports || 0);
  const pulled = Number(outcome?.successfulReports || 0);
  console.log(`📥 Petpooja: ${pulled} report(s) pulled, ${failed} failed.`);
  return { ok: failed === 0, pulled, failed, lines };
}

/**
 * The accountant's invoice sheet.
 *
 * The sheet is where a bill is *written down*; this is where it is read
 * back into the books. The same pull the serverless run makes.
 */
async function pullInvoiceSheet(supabase) {
  const { fetchGoogleSheetsData, googleSheetsConfigured } = await import('../lib/googleSheetsService.js');
  const { parseInvoiceSheet, writeInvoiceSheet } = await import('../lib/invoiceSheet.js');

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
 */
async function pullFeedbackSheet(supabase) {
  const { fetchGoogleSheetsData, googleSheetsConfigured } = await import('../lib/googleSheetsService.js');
  const {
    FEEDBACK_SHEET_ID,
    FEEDBACK_SHEET_NAME,
    FEEDBACK_SHEET_RANGE,
    parseFeedbackSheet,
    syncFeedback,
  } = await import('../lib/feedbackSheet.js');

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
 */
async function pullGoogleReviews(supabase) {
  const { pullGoogleReviews: pull } = await import('../lib/googleReviews.js');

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
// The mail
// ---------------------------------------------------------------------------

/**
 * The mail.
 *
 * It says one thing: **the books were not pulled today**. It goes out once a
 * day, at the most, and it says why — a report that did not come through,
 * or a computer that was not switched on.
 *
 * The mail the sync engine sends on a failed report is switched off while
 * this script runs (`SYNC_FAILURE_EMAIL=off`), because that one would be a
 * second mail for the same thing. What it says is put in this mail instead.
 */
async function sendMissedEmail(reason, detail = '') {
  const { sendMail } = await import('../lib/notificationService.js');
  const subject = `⚠️ The books were not pulled today (${todayInIST()})`;
  const text =
    `The nightly pull did not finish today.\n\n` +
    `${reason}\n\n` +
    (detail ? `What the run said:\n${detail}\n\n` : '') +
    `The job runs again the next time the computer is switched on, and again at ` +
    `noon each day. So the books will catch up on their own — but it is worth ` +
    `a look at why the pull did not finish.\n`;
  const html =
    `<div style="font-family:Arial,sans-serif;color:#333;max-width:600px;margin:0 auto">` +
    `<h2 style="font-size:20px">⚠️ The books were not pulled today</h2>` +
    `<p><b>${todayInIST()}</b> — ${reason}</p>` +
    (detail
      ? `<pre style="background:#f3f4f6;padding:12px;border-radius:6px;font-size:12px;` +
        `white-space:pre-wrap;overflow-x:auto">${detail.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</pre>`
      : '') +
    `<p>The job runs again the next time the computer is switched on, and again at noon ` +
    `each day. So the books will catch up on their own — but it is worth a look at why ` +
    `the pull did not finish.</p>` +
    `</div>`;

  const sent = await sendMail({ subject, text, html });
  console.log(sent ? `📧 Mail sent: ${subject}` : `⚠️ The mail could not be sent: ${subject}`);
  return sent;
}

/** The lines worth reading in a failed run — the errors, and what came before them. */
function whatWentWrong(lines = []) {
  const errors = lines.filter((line) => /❌|⚠️|Error|error:|failed/i.test(line));
  const picked = (errors.length ? errors : lines).slice(-8);
  return picked.map((line) => line.slice(0, 300)).join('\n');
}

/**
 * How long a step took.
 *
 * The whole pull used to take a few minutes on Vercel and takes longer here,
 * and there is no way to know which part is the slow one without a clock.
 * Every step is timed and the times are written to the log.
 */
const timings = [];

async function timed(label, work) {
  const startedAt = Date.now();
  try {
    return await work();
  } finally {
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    timings.push([label, seconds]);
    console.log(`⏱ ${label}: ${seconds}s`);
  }
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

async function main() {
  const force = process.argv.includes('--force');
  const now = new Date();
  const today = todayInIST(now);
  const state = readState();

  console.log('');
  console.log('=============================================================');
  console.log(`🌙 The nightly pull — ${today}, ${timeInIST(now)} IST`);
  console.log('=============================================================');

  // Already done today? Then this is a no-op.
  if (!force && state.lastDate === today && state.status === 'success') {
    console.log(`✅ The books were already pulled today (${state.timestamp || 'earlier'}). Nothing to do.`);
    return 0;
  }

  // The noon checkpoint.
  //
  // If noon has come and the books were never pulled, the owner is told.
  // The mail goes out **once** a day, so a day that goes wrong does not turn
  // into a day of mail.
  const afterNoon = Number(timeInIST(now).split(':')[0]) >= 12;
  const neverPulled = state.lastDate !== today;
  if (afterNoon && neverPulled && state.alertedOn !== today) {
    const reason = state.lastAttemptDate === today
      ? 'The pull was tried today and did not finish.'
      : 'The computer was not switched on this morning, so the morning pull never happened.';
    await sendMissedEmail(reason, state.lastDetail || '');
    state.alertedOn = today;
    writeState(state);
  }

  // Remember the attempt, so an interrupted run is tried again next time.
  state.lastAttemptDate = today;
  writeState(state);

  if (!loadMailPassword()) {
    console.warn(
      '⚠️  No mail password on this machine (~/.atelier-smtp-pass is missing), so a failure would not be reported by email.',
    );
  }
  loadLocalConfig();

  const { getSupabase } = await import('../lib/supabaseServer.js');
  const supabase = getSupabase();

  const results = [];
  let failed = false;

  try {
    results.push(await timed('Petpooja reports', pullPetpooja));
  } catch (err) {
    console.error('❌ The Petpooja pull failed:', err.message);
    results.push({ ok: false, failed: 1 });
  }
  if (!results[0].ok) failed = true;

  // The sheets and the reviews.
  //
  // They are pulled one after the other, and a failure in one does not stop
  // the others — the books are better off with the sheet in them and without
  // the reviews than with neither.
  for (const pull of [pullInvoiceSheet, pullFeedbackSheet, pullGoogleReviews]) {
    try {
      const result = await timed(pull.name.replace('pull', 'Pull '), pull.bind(null, supabase));
      results.push(result);
      if (!result.ok) failed = true;
    } catch (err) {
      console.error(`❌ ${pull.name} failed:`, err.message);
      results.push({ ok: false });
      failed = true;
    }
  }

  console.log('');
  console.log('=============================================================');
  console.log('⏱ The pull took:');
  for (const [label, seconds] of timings) {
    console.log(`     ${String(seconds).padStart(5)}s  ${label}`);
  }
  console.log('=============================================================');

  console.log('');
  console.log('=============================================================');
  if (failed) {
    console.log('❌ The pull did not finish cleanly.');
    console.log('=============================================================');

    const petpooja = results[0] || {};
    const detail = whatWentWrong(petpooja.lines || []);

    state.status = 'failed';
    state.lastError = new Date().toISOString();
    state.lastDetail = detail;
    writeState(state);

    // The owner is told, once a day.
    //
    // A pull that fails at 9am and is retried at noon has already been
    // reported by the first attempt, so the second one does not send a
    // second mail.
    if (state.alertedOn !== today) {
      const reason = petpooja.failed
        ? `${petpooja.failed} Petpooja report(s) did not come through.`
        : 'A part of the pull did not finish.';
      await sendMissedEmail(reason, detail);
      state.alertedOn = today;
      writeState(state);
    }

    return 1;
  }

  console.log('✅ The books are up to date.');
  console.log('=============================================================');
  writeState({
    ...state,
    lastDate: today,
    status: 'success',
    timestamp: timeInIST(now),
    lastAttemptDate: today,
    lastDetail: '',
  });
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error('❌ The nightly pull stopped:', err.message);
    process.exit(1);
  });
