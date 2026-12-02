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
 * which the AWS Lambda job and this script both use, so the two cannot
 * drift apart. What is left here is the part that is **only true of a
 * computer**: the record of what this machine has done today, and the noon
 * checkpoint that tells the owner when the morning pull never happened.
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

import { pullEverything, reportsForToday, sendMissedEmail } from '../lib/nightlyPull.js';
import { timeInIST, todayInIST } from '../lib/financePeriod.js';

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
    if (state.alertedOn !== today) {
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
