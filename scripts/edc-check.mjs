/**
 * scripts/edc-check.mjs — the card machines, read on the office machine.
 *
 * **The machines are only reachable from India.** Their own API does not
 * answer from the region the hosted site runs in — the connection times out —
 * so the reading happens here, on the machine that also runs the nightly pull.
 *
 * The script does two things, in one pass:
 *
 *   answers what was asked   the site leaves a request when somebody presses
 *                            "Check the card machines" and cannot reach the
 *                            machines itself; the request is answered here
 *   fills what is due        a day that has been closed and has no check yet
 *                            is read, so the figures arrive by themselves
 *
 * **The books are written exactly as the site writes them** — the same module
 * (`lib/edcCheck.js`) does the writing, so the two cannot disagree.
 *
 * Run:
 *   node scripts/edc-check.mjs                 the days that are due, and any request
 *   node scripts/edc-check.mjs --date 2026-12-16   one day, whatever else is waiting
 *   node scripts/edc-check.mjs --all           every closed day that has no check
 *
 * The credentials come from `scripts/petpooja-config.json` (git-ignored), and
 * the environment wins over it — so the same script runs on a CI runner.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// The credentials: the local file first, then the environment wins over it.
function loadLocalConfig() {
  const cfg = {};
  const cfgPath = join(__dirname, 'petpooja-config.json');
  if (existsSync(cfgPath)) {
    try {
      Object.assign(cfg, JSON.parse(readFileSync(cfgPath, 'utf8')));
    } catch (e) {
      console.error('❌ Could not parse petpooja-config.json:', e.message);
      process.exit(1);
    }
  }
  for (const [k, v] of Object.entries(cfg)) {
    if (process.env[k] === undefined) process.env[k] = String(v ?? '');
  }
  return cfg;
}

loadLocalConfig();

if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error('❌ The database address and key are not set.');
  process.exit(1);
}

const { createClient } = await import('@supabase/supabase-js');
const { edcCredentials, edcPullDay } = await import('../lib/edcClient.js');
const { readLastEdcCheck, writeEdcCheck } = await import('../lib/edcCheck.js');

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

/** The days this run should read. */
const args = process.argv.slice(2);
const one = (flag) => {
  const at = args.indexOf(flag);
  return at === -1 ? null : args[at + 1];
};
const wantedDate = one('--date');
const readAll = args.includes('--all');

/**
 * The days that are due: the ones that have been closed and have no check.
 *
 * **Only the last few days.** A day closed long ago is left alone — its
 * figures were read when it was closed, or nobody has asked for them.
 */
async function daysDue() {
  const { data, error } = await sb
    .from('day_closings')
    .select('*')
    .order('closing_date', { ascending: false })
    .limit(60);
  if (error) throw error;

  const { data: checks } = await sb.from('day_closing_edc_checks').select('closing_id');
  const done = new Set((checks || []).map((row) => row.closing_id));

  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const threeDaysAgo = new Date(Date.now() + 330 * 60000 - 3 * 86400000).toISOString().slice(0, 10);

  return (data || []).filter((closing) => {
    if (done.has(closing.id)) return false;
    if (readAll) return true;
    return closing.closing_date >= threeDaysAgo && closing.closing_date <= today;
  });
}

/**
 * The requests waiting for an answer.
 *
 * @returns {Promise<Array<object>>}
 */
async function openRequests() {
  const { data, error } = await sb
    .from('day_closing_edc_requests')
    .select('*')
    .is('done_at', null)
    .order('requested_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

/**
 * Read one day and write it into the books.
 *
 * @param {object} closing the day's row
 * @param {object|null} request the request that asked for it, if any
 */
async function checkDay(closing, request) {
  const machines = edcCredentials();
  const missing = machines.filter((machine) => !machine.username || !machine.password);
  if (missing.length) {
    throw new Error(
      `The credentials for ${missing.map((machine) => machine.name).join(' and ')} are not set.`,
    );
  }

  const pulled = await edcPullDay(closing.closing_date, machines);
  const previous = await readLastEdcCheck(sb, closing.id);
  const written = await writeEdcCheck(sb, closing, pulled, previous, {
    id: request?.asked_by || null,
    name: request?.asked_by_name || null,
  });

  const apart = written.check.card_difference;
  console.log(
    `✓ ${closing.closing_date}: card ₹${Number(written.check.card_total).toLocaleString('en-IN')} · UPI ₹${Number(
      written.check.upi_total,
    ).toLocaleString('en-IN')}` +
      (apart !== null && apart !== undefined && Math.abs(Number(apart)) >= 1
        ? ` — the cashier entered ₹${Number(written.check.cashier_card).toLocaleString('en-IN')}, ₹${Number(
            Math.abs(apart),
          ).toLocaleString('en-IN')} apart.`
        : ''),
  );
  return written;
}

async function main() {
  const requests = await openRequests();
  const due = await daysDue();

  /** The days to read, and the request that asked for each. */
  const jobs = new Map();

  for (const request of requests) {
    const { data: closing } = await sb
      .from('day_closings')
      .select('*')
      .eq('id', request.closing_id)
      .maybeSingle();
    if (!closing) {
      await sb
        .from('day_closing_edc_requests')
        .update({ done_at: new Date().toISOString(), error: 'That day is not in the books.' })
        .eq('id', request.id);
      continue;
    }
    jobs.set(closing.id, { closing, request });
  }

  if (wantedDate) {
    const { data: closing } = await sb
      .from('day_closings')
      .select('*')
      .eq('closing_date', wantedDate)
      .order('day_end_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!closing) {
      console.error(`❌ No day was closed on ${wantedDate}.`);
      process.exit(1);
    }
    jobs.set(closing.id, { closing, request: jobs.get(closing.id)?.request || null });
  }

  for (const closing of due) {
    if (jobs.has(closing.id)) continue;
    jobs.set(closing.id, { closing, request: null });
  }

  if (!jobs.size) {
    console.log('Nothing to read — every closed day that is due has been checked.');
    return;
  }

  for (const { closing, request } of jobs.values()) {
    try {
      await checkDay(closing, request);
      if (request?.id) {
        await sb
          .from('day_closing_edc_requests')
          .update({ done_at: new Date().toISOString(), error: null })
          .eq('id', request.id);
      }
    } catch (error) {
      console.error(`✗ ${closing.closing_date}: ${error.message}`);
      if (request?.id) {
        await sb
          .from('day_closing_edc_requests')
          .update({ error: error.message })
          .eq('id', request.id);
      }
    }
  }
}

await main();
