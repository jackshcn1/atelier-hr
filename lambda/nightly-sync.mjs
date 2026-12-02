/**
 * lambda/nightly-sync.mjs — the nightly pull, run on AWS Lambda.
 *
 * ## Why this exists
 *
 * The pull used to run on Vercel, then on the office computer. The computer
 * has a problem: it has to be switched on, awake, and online, and if it is
 * not, the books are a day behind and nobody is told.
 *
 * **Lambda does not have that problem.** It is always there, it is switched
 * on by AWS, and it costs nothing at this size: the free tier includes a
 * million requests and 400,000 GB-seconds a month, and this job uses about
 * eighteen thousand.
 *
 * It is also **the one host Petpooja is known to answer.** Petpooja's edge
 * turns away the addresses of most datacentres with a bare nginx 403 — a
 * GitHub Actions runner never gets past it — but AWS addresses are allowed,
 * which is why the hosted run on Vercel (also AWS) worked every night for a
 * month.
 *
 * ## What it runs
 *
 * The pull itself is in `lib/nightlyPull.js` — the same code the office
 * computer runs and the same code the Vercel route runs. Only the wrapper is
 * here: the secrets, the record of what has already been pulled, and the
 * mail.
 *
 * ## Two jobs
 *
 *   - **nightly** — every day at 05:00 IST: the night's six reports, the
 *     accountant's sheet, the feedback sheet and the Google reviews.
 *   - **weekly** — Sundays at 05:15 IST: the older half of the customer
 *     history, which does not change with the day.
 *
 * They are separate because a Lambda is allowed to run for fifteen minutes.
 * The night's own work takes about six. The history pull has been known to
 * take more than five on its own, and on the hosted run it was cut off at
 * the five-minute mark and retried — so it gets a run of its own rather than
 * being crowded out of the night's.
 *
 * ## The secrets
 *
 * The four true secrets — the database key, the Petpooja password, the mail
 * password and the Google private key — are **not** in the function's
 * settings. They are SecureStrings in Parameter Store, and the function's
 * role may read those four and nothing else. The other settings are not
 * secret and are ordinary environment variables.
 *
 * ## The record of what has been pulled
 *
 * `/atelier/nightly-sync/state` in Parameter Store says what each job has
 * done today. It is what stops the day's work being done twice — a manual
 * run and the scheduled run, or a failed run and its retry — and it is what
 * makes the failure mail go out **once** a day rather than once per attempt.
 */

import { prepareServerlessBrowser } from '../lib/serverlessBrowser.js';
import { pullEverything, REPORT_SETS, sendMissedEmail } from '../lib/nightlyPull.js';
import { timeInIST, todayInIST } from '../lib/financePeriod.js';

// Where the record of what has been pulled lives.
const STATE_PARAMETER = '/atelier/nightly-sync/state';

// The four secrets, as SecureStrings.
const SECRET_PARAMETERS = {
  SUPABASE_SERVICE_ROLE_KEY: '/atelier/nightly-sync/supabase-service-role-key',
  PETPOOJA_PASSWORD: '/atelier/nightly-sync/petpooja-password',
  SMTP_PASS: '/atelier/nightly-sync/smtp-pass',
  GOOGLE_PRIVATE_KEY: '/atelier/nightly-sync/google-private-key',
};

// ---------------------------------------------------------------------------
// Parameter Store
// ---------------------------------------------------------------------------

let ssm = null;

/**
 * The Parameter Store client.
 *
 * It is imported only when it is first needed, so the job still runs — with
 * a warning — if the client library is not in the image.
 *
 * @returns {Promise<object|null>}
 */
async function parameterStore() {
  if (ssm !== null) return ssm;
  try {
    const { SSMClient } = await import('@aws-sdk/client-ssm');
    ssm = new SSMClient({});
    return ssm;
  } catch (err) {
    console.warn(
      '⚠️ The Parameter Store client is not available — the record of what has been pulled cannot be read or written. ' +
        `(${err.message})`,
    );
    ssm = false;
    return false;
  }
}

/**
 * Put the secrets into the environment.
 *
 * They are read as SecureStrings and put into the environment under the
 * names the rest of the code already uses, so nothing else has to know
 * where they came from.
 */
async function loadSecrets() {
  const store = await parameterStore();
  if (!store) return;

  const names = Object.keys(SECRET_PARAMETERS);
  try {
    const { GetParametersCommand } = await import('@aws-sdk/client-ssm');
    const answer = await store.send(
      new GetParametersCommand({ Names: names.map((name) => SECRET_PARAMETERS[name]), WithDecryption: true }),
    );
    const values = answer.Parameters || [];
    if (values.length !== names.length) {
      const missing = names.filter((name) => !values.some((v) => v.Name === SECRET_PARAMETERS[name]));
      console.warn(`⚠️ ${missing.length} secret(s) are not in Parameter Store: ${missing.join(', ')}`);
    }
    for (const value of values) {
      const name = names.find((key) => SECRET_PARAMETERS[key] === value.Name);
      if (name) process.env[name] = value.Value;
    }
    console.log(`🔑 ${values.length} secret(s) read from Parameter Store.`);
  } catch (err) {
    console.error('❌ The secrets could not be read from Parameter Store:', err.message);
  }
}

/** What each job has done. */
async function readState() {
  const store = await parameterStore();
  if (!store) return {};
  try {
    const { GetParameterCommand } = await import('@aws-sdk/client-ssm');
    const answer = await store.send(new GetParameterCommand({ Name: STATE_PARAMETER, WithDecryption: true }));
    return JSON.parse(answer.Parameter?.Value || '{}');
  } catch (err) {
    // No record yet is not an error — it is the first run.
    if (!/ParameterNotFound/i.test(err?.name || err?.message || '')) {
      console.warn('⚠️ The record of what has been pulled could not be read:', err.message);
    }
    return {};
  }
}

/** Leave the record of what has been pulled. */
async function writeState(state) {
  const store = await parameterStore();
  if (!store) return;
  try {
    const { PutParameterCommand } = await import('@aws-sdk/client-ssm');
    await store.send(
      new PutParameterCommand({
        Name: STATE_PARAMETER,
        Value: JSON.stringify(state),
        Type: 'String',
        Overwrite: true,
      }),
    );
  } catch (err) {
    console.warn('⚠️ The record of what has been pulled could not be written:', err.message);
  }
}

// ---------------------------------------------------------------------------
// The job
// ---------------------------------------------------------------------------

/**
 * Run the pull.
 *
 * @param {object} event
 *   `job` — `nightly` (the default) or `weekly`.
 *   `force` — pull even if this job already succeeded today.
 * @returns {Promise<object>}
 */
export const handler = async (event = {}) => {
  const jobName = event.job === 'weekly' ? 'weekly' : 'nightly';
  const force = event.force === true || event.force === 'true';
  const today = todayInIST();
  const startedAt = Date.now();

  console.log('');
  console.log('=============================================================');
  console.log(`🌙 The Lambda pull — ${today}, ${timeInIST()} IST — the ${jobName} job.`);
  console.log('=============================================================');

  // Nobody is watching, so the browser does not need a window.
  process.env.PETPOOJA_HEADLESS = 'true';

  await loadSecrets();

  const state = await readState();
  const job = state.jobs?.[jobName] || {};

  // Already done today? Then this is a no-op.
  //
  // This is what keeps the day to **one pull and one login**: a manual run
  // and the scheduled run, or a failed run and its retry, do not both reach
  // Petpooja.
  if (!force && job.date === today && job.status === 'success') {
    console.log(`✅ The ${jobName} job already ran today (${job.timestamp || 'earlier'}). Nothing to do.`);
    return { ok: true, skipped: true, job: jobName, date: today };
  }

  const reportSet = REPORT_SETS[jobName];
  const isWeekly = jobName === 'weekly';
  console.log(`📋 Reports: ${reportSet.join(', ')}`);

  // The browser, unpacked and ready.
  await prepareServerlessBrowser({ log: (line) => console.log(line) });

  const { getSupabase } = await import('../lib/supabaseServer.js');
  const supabase = getSupabase();

  const result = await pullEverything({
    supabase,
    reportSet,
    // The weekly job is the older half of the customer history. The sheets
    // and the reviews are the night's own work, and the history run does not
    // repeat them.
    sheets: !isWeekly,
    reviews: !isWeekly,
  });

  const seconds = Math.round((Date.now() - startedAt) / 1000);
  const next = { ...state, jobs: { ...(state.jobs || {}) } };
  next.jobs[jobName] = {
    date: today,
    status: result.ok ? 'success' : 'failed',
    timestamp: timeInIST(),
  };

  console.log('');
  console.log('=============================================================');
  console.log('⏱ The pull took:');
  for (const [label, took] of result.timings) {
    console.log(`     ${String(took).padStart(5)}s  ${label}`);
  }
  console.log(`     ${String(seconds).padStart(5)}s  the whole job`);
  console.log('=============================================================');

  if (!result.ok) {
    // The owner is told, **once** a day.
    //
    // The record holds the day the mail went out, so a retry — which the
    // failed run asks for by throwing — does not send a second one.
    if (next.alertedOn !== today) {
      const reason = result.petpooja?.failed
        ? `${result.petpooja.failed} Petpooja report(s) did not come through.`
        : 'A part of the pull did not finish.';
      await sendMissedEmail(reason, result.detail);
      next.alertedOn = today;
    }
    await writeState(next);

    // Thrown, so Lambda tries again: an async invocation is retried twice
    // when the function reports an error. The record says the job did not
    // succeed, so the retry really does run the pull.
    console.log('❌ The pull did not finish cleanly.');
    throw new Error(`The ${jobName} pull did not finish: ${result.failed} failure(s).`);
  }

  await writeState(next);
  console.log('✅ The books are up to date.');
  return {
    ok: true,
    job: jobName,
    date: today,
    seconds,
    reports: result.petpooja?.pulled || 0,
  };
};

export default handler;
