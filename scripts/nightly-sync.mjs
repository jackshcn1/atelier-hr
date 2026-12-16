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
 * **The pull itself is not written here.** It is in `lib/nightlyPull.js`,
 * which the Vercel route uses as well, so the two cannot drift apart. What is
 * left here is the part that is **only true of a computer**: the record of
 * what this machine has done today, and the noon checkpoint that tells the
 * owner when the morning pull never happened.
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
 * ## The email
 *
 * One mail a day at the most, and it reports **what actually happened**:
 *
 *   - the pull finished → the books are up to date, and that is what the
 *     mail says. It used to say the books were missed, which was wrong: the
 *     mail went out *before* the pull, so it could only ever describe the
 *     moment before it;
 *   - the pull did not finish → the mail says that, and says what failed.
 *
 * The rule is in `lib/nightlyPull.js` (`pullMailOutcome`), so the decision is
 * made in one place.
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

import {
  pullEverything,
  reportsForToday,
  pullMailOutcome,
  sendMissedEmail,
  sendCaughtUpEmail,
} from '../lib/nightlyPull.js';
import { timeInIST, todayInIST } from '../lib/financePeriod.js';
import { appPasswordFrom, DEFAULT_SMTP_USER } from '../lib/notificationService.js';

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

// How long a Gmail app password is. Anything else is refused by the mail
// server, and the message it gives says nothing about the real cause.
const APP_PASSWORD_LENGTH = 16;

// ---------------------------------------------------------------------------
// The small helpers
// ---------------------------------------------------------------------------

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
 *
 * A Gmail app password is **16 characters**. Anything else is refused by the
 * mail server with a message about a login, which says nothing about the
 * real cause — so the length is checked here, where the owner can see it.
 */
function loadMailPassword() {
  if (process.env.SMTP_USER && process.env.SMTP_PASS) return true;
  if (!existsSync(SMTP_PASS_PATH)) return false;

  try {
    // Google shows an app password as four groups of four — "abcd efgh ijkl
    // mnop" — and the spaces are pasted along with it. They are not part of
    // the password, so they are stripped with the line endings, the way
    // `scripts/setup-smtp-alerts.sh` strips them for the server. Without
    // this, the password is 19 characters long and the mail server refuses
    // it with a message about a login that says nothing about the real
    // cause.
    const pass = appPasswordFrom(readFileSync(SMTP_PASS_PATH, 'utf8'));
    if (!pass) return false;
    if (pass.length !== APP_PASSWORD_LENGTH) {
      console.warn(
        `⚠️  The mail password in ~/.atelier-smtp-pass is ${pass.length} characters long. ` +
          `A Gmail app password is ${APP_PASSWORD_LENGTH}, so this one will be refused and no ` +
          'mail will go out. Create a new one at https://myaccount.google.com/apppasswords.',
      );
    }
    process.env.SMTP_PASS = pass;
    if (!process.env.SMTP_USER) {
      // The account that sends the mail. The file only holds the password;
      // the address comes from the local settings.
      const config = loadLocalConfig();
      process.env.SMTP_USER = config.SMTP_USER || DEFAULT_SMTP_USER;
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

  // Was the morning pull missed?
  //
  // The computer may have been off, or the job may not have run. If it was,
  // this run is doing the morning's work as well — and the owner is told
  // **after** the pull, so that the mail says what actually happened rather
  // than what was true a moment before the pull.
  const afterNoon = Number(timeInIST(now).split(':')[0]) >= 12;
  const morningPullMissed = state.lastAttemptDate !== today;

  // Remember the attempt, so an interrupted run is tried again next time.
  state.lastAttemptDate = today;
  writeState(state);

  // The machine's own settings first, and then the mail password: a password
  // in the settings counts, and the warning below should only be printed when
  // there is really no way to send a mail.
  loadLocalConfig();
  if (!loadMailPassword()) {
    console.warn(
      '⚠️  No mail password on this machine (~/.atelier-smtp-pass is missing), so a failure would not be reported by email.',
    );
  }

  const { getSupabase } = await import('../lib/supabaseServer.js');
  const supabase = getSupabase();

  const reportSet = reportsForToday(now);
  console.log(`📋 Tonight's reports: ${reportSet.join(', ')}`);

  let result;
  try {
    result = await pullEverything({ supabase, reportSet });
  } catch (err) {
    console.error('❌ The pull stopped:', err.message);
    result = { ok: false, failed: 1, detail: err.message, timings: [], petpooja: { pulled: 0, failed: 1 } };
  }

  console.log('');
  console.log('=============================================================');
  console.log('⏱ The pull took:');
  for (const [label, seconds] of result.timings) {
    console.log(`     ${String(seconds).padStart(5)}s  ${label}`);
  }
  console.log('=============================================================');

  console.log('');
  console.log('=============================================================');

  // The mail.
  //
  // It reports **what actually happened**. A pull that finished says the
  // books are up to date; a pull that did not says so, and says what failed.
  // It goes out **once** a day, at the most, so a day that goes wrong does
  // not turn into a day of mail.
  const outcome = pullMailOutcome({
    ok: result.ok,
    afterNoon,
    morningPullMissed,
    alreadyTold: state.alertedOn === today,
  });

  if (!result.ok) {
    console.log('❌ The pull did not finish cleanly.');
    console.log('=============================================================');

    const detail = result.detail || '';

    state.status = 'failed';
    state.lastError = new Date().toISOString();
    state.lastDetail = detail;
    writeState(state);

    // The owner is told, once a day.
    //
    // A pull that fails at 9am and is retried at noon has already been
    // reported by the first attempt, so the second one does not send a
    // second mail.
    if (outcome === 'failed') {
      const reason = result.petpooja?.failed
        ? `${result.petpooja.failed} Petpooja report(s) did not come through.`
        : 'A part of the pull did not finish.';
      await sendMissedEmail(reason, detail);
      state.alertedOn = today;
      writeState(state);
    }

    return 1;
  }

  console.log('✅ The books are up to date.');
  console.log('=============================================================');

  // The mail, when this run had to catch the morning up.
  //
  // It says what actually happened: the books are up to date. The mail that
  // says the books were missed is the one for a pull that did not finish —
  // the two are never confused, and a run that finishes never sends the
  // wrong one.
  if (outcome === 'caught-up') {
    await sendCaughtUpEmail(
      'The computer was not switched on this morning, so the morning pull never happened. ' +
        'This run has caught it up.',
    );
    state.alertedOn = today;
  }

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
