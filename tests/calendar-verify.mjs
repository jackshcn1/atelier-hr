/*
 * tests/calendar-verify.mjs
 *
 * The calendar: what is coming up, and the job that comes out of it.
 *
 * The calendar draws from three sets of dates that are already on the books —
 * the service schedules on the assets, the compliance register's renewals and
 * the warranties — and it never makes anything up. So there are two things to
 * check:
 *
 *   1. **The rules.** Which dates come up, and when. Pure, so they can be
 *      checked without a database.
 *   2. **The real books.** A schedule set on an asset really does come up on
 *      the calendar, the job really is raised from there, and a job that is
 *      finished really does move the asset's cycle on.
 *
 * It runs against the real books through the real routes, with a real
 * signed-in session, and it cleans up after itself — including anything a
 * previous run left behind.
 *
 * Run: npm run test:calendar
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

import {
  CADENCES,
  CALENDAR_WINDOW_DAYS,
  cadenceLabel,
  nextServiceDue,
  routineEntries,
  complianceEntries,
  warrantyEntries,
  calendarEntries,
  calendarFigures,
  monthGrid,
  markOpenJobs,
} from '../lib/calendar.js';

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter(l => l.trim() && !l.trim().startsWith('#'))
    .map(l => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
    })
);
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const APP = process.env.VERIFY_APP_URL || 'http://localhost:3000';

Object.assign(process.env, env);

const { createClient } = await import('@supabase/supabase-js');
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// The marker on everything this run leaves behind. It is in the row's own
// text, so the next run can find it without remembering an id.
const MARKER = 'ZZ Calendar test rig';

let passed = 0;
async function check(name, fn) {
  try {
    const ok = await fn();
    if (ok === false) throw new Error('the check did not hold');
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${error.message}`);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

console.log('the calendar’s rules');

const TODAY = new Date('2026-11-30T00:00:00Z');

await check('an asset with no schedule never comes up', () => {
  assert.equal(nextServiceDue({ asset_number: 'TBL00001', name: 'Table' }), null);
  assert.equal(routineEntries([{ asset_number: 'TBL00001', name: 'Table' }], TODAY).length, 0);
});

await check('a schedule set today is due a cadence from today — not overdue', () => {
  const due = nextServiceDue({ maintenance_cadence: 'half_yearly' }, TODAY);
  assert.equal(due, '2027-05-30');
});

await check('the cycle runs from the day the thing was last serviced', () => {
  const due = nextServiceDue({
    maintenance_cadence: 'monthly',
    maintenance_since: '2026-05-01',
  }, TODAY);
  assert.equal(due, '2026-06-01');
});

await check('a schedule says what is done and how often', () => {
  const [entry] = routineEntries([
    { asset_number: 'AC00001', name: 'Split AC', maintenance_cadence: 'quarterly', maintenance_task: 'Filter change' },
  ], TODAY);
  assert.equal(entry.title, 'Split AC — Filter change');
  assert.equal(entry.kind, 'routine');
  assert.equal(entry.action, 'schedule');
  assert.equal(entry.detail, 'Every 3 months · AC00001');
});

await check('a licence coming up comes on the calendar', () => {
  const [entry] = complianceEntries([
    { id: 1, kind: 'licence', name: 'FSSAI Licence', category: 'Licence', expires_on: '2027-01-31' },
  ], TODAY);
  assert.equal(entry.date, '2027-01-31');
  assert.equal(entry.kind, 'compliance');
  assert.equal(entry.action, 'open');
});

await check('a duty that comes round again comes on the calendar', () => {
  const [entry] = complianceEntries([
    { id: 2, kind: 'recurring', name: 'Pest control', cadence: 'quarterly', last_done_on: '2026-10-01' },
  ], TODAY);
  assert.equal(entry.date, '2027-01-01');
});

await check('a warranty’s last day comes on the calendar', () => {
  const [entry] = warrantyEntries([
    { asset_number: 'CH00001', name: 'Chiller', purchase_date: '2026-11-30', warranty_months: 12 },
  ], TODAY);
  assert.equal(entry.date, '2027-11-30');
  assert.equal(entry.kind, 'warranty');
});

await check('the three kinds are told apart, and nothing is made up', () => {
  const entries = calendarEntries({
    assets: [
      { asset_number: 'AC00001', name: 'Split AC', maintenance_cadence: 'monthly' },
      { asset_number: 'CH00001', name: 'Chiller', purchase_date: '2026-11-30', warranty_months: 12 },
    ],
    complianceItems: [
      { id: 1, kind: 'licence', name: 'FSSAI Licence', expires_on: '2027-01-31' },
    ],
  }, TODAY);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries.map(e => e.kind).sort(), ['compliance', 'routine', 'warranty']);
  // Soonest first.
  for (let i = 1; i < entries.length; i++) {
    assert.ok(entries[i - 1].date <= entries[i].date, 'the entries are not in date order');
  }
});

await check('the figures say what they count', () => {
  const figures = calendarFigures([
    { days: -5, kind: 'routine' },
    { days: 0, kind: 'routine' },
    { days: 20, kind: 'compliance' },
    { days: 80, kind: 'warranty' },
    { days: 200, kind: 'warranty' },
  ], TODAY);
  assert.equal(figures.overdue, 1);
  assert.equal(figures.dueIn30, 2);   // today and in 20 days — the overdue one is not in this count
  assert.equal(figures.dueIn90, 3);   // and the one in 80 days
  assert.equal(figures.routines, 2);
});

await check('the calendar looks 90 days ahead — the same window the reminders use', () => {
  assert.equal(CALENDAR_WINDOW_DAYS, 90);
});

await check('the cadence names are the ones a person would say', () => {
  assert.equal(cadenceLabel('half_yearly'), 'Every 6 months');
  assert.equal(cadenceLabel('annual'), 'Every 12 months');
  assert.equal(cadenceLabel(''), '');
  assert.deepEqual(CADENCES.map(c => c.value), ['monthly', 'quarterly', 'half_yearly', 'annual']);
});

await check('the month runs from Monday, and holds every day of it', () => {
  // November 2026 starts on a Sunday, so the grid is padded with six blanks.
  const cells = monthGrid(2026, 11);
  assert.equal(cells.length % 7, 0);
  assert.equal(cells.filter(Boolean).length, 30);
  assert.equal(cells[0], null);
  assert.equal(cells[6], '2026-11-01');
  assert.equal(cells.filter(Boolean).at(-1), '2026-11-30');
});

await check('a routine with a job already open is marked, so it is not raised twice', () => {
  const entries = markOpenJobs(
    routineEntries([{ asset_number: 'AC00001', name: 'Split AC', maintenance_cadence: 'monthly' }], TODAY),
    [{ id: 'MNT-000009', asset_serial: 'AC00001', status: 'pending_approval' }]
  );
  assert.equal(entries[0].open_job?.id, 'MNT-000009');
});

await check('a job that is finished is not an open job', () => {
  const entries = markOpenJobs(
    routineEntries([{ asset_number: 'AC00001', name: 'Split AC', maintenance_cadence: 'monthly' }], TODAY),
    [{ id: 'MNT-000009', asset_serial: 'AC00001', status: 'Completed' }]
  );
  assert.equal(entries[0].open_job, undefined);
});

// ---------------------------------------------------------------------------
// The real books
// ---------------------------------------------------------------------------

console.log('\nthe calendar, against the real books');

// Sign in as the first super admin — no password, no email, and the session
// is revoked when the run ends.
const { data: profiles } = await admin
  .from('profiles').select('id, is_super_admin, email, display_name').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email = (userPage?.users || []).find(u => u.id === profiles?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!email) { console.error('No account to sign in as.'); process.exit(2); }

const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
const host = new URL(APP).hostname;
// The cookie as well as the bearer token: the browser sends both, and the
// middleware that guards the app reads the cookie.
const cookie = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token=${raw}`;
const authHeaders = {
  Authorization: `Bearer ${minted.session.access_token}`,
  Cookie: cookie,
};

/**
 * Take the books back to how they were found.
 *
 * By **pattern**, not only by id: a run that dies halfway leaves rows behind,
 * and the next run has to sweep them up or it trips over them.
 */
async function sweep() {
  const { data: strays } = await admin
    .from('assets')
    .select('asset_number')
    .or(`name.eq.${MARKER},notes.eq.Raised by the calendar test run`);

  const numbers = (strays || []).map(a => a.asset_number);
  let removed = 0;

  // The jobs raised against the test asset, and any left by a crashed run.
  const { data: strayJobs } = await admin
    .from('maintenance_jobs')
    .select('id')
    .ilike('comments', `%${MARKER}%`);
  for (const job of strayJobs || []) {
    await admin.from('maintenance_audit_logs').delete().eq('job_id', job.id);
    await admin.from('maintenance_jobs').delete().eq('id', job.id);
    removed += 1;
  }

  for (const number of numbers) {
    await admin.from('asset_audit_log').delete().eq('asset_id', number);
    await admin.from('assets').delete().eq('asset_number', number);
    removed += 1;
  }
  return removed;
}

// Anything a previous run left behind goes first.
const swept = await sweep();
if (swept) console.log(`  (swept up ${swept} row(s) a previous run left behind)`);

let testAssetNumber = null;
let testJobId = null;

try {
  // ---- an asset with a schedule comes up on the calendar --------------------
  const { data: categories } = await admin.from('asset_categories').select('*').limit(1);
  const { data: types } = await admin.from('asset_types').select('*').limit(1);
  const { data: locations } = await admin.from('asset_locations').select('*').limit(1);

  const addedRes = await fetch(`${APP}/api/assets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({
      name: MARKER,
      category_id: categories?.[0]?.id,
      type_id: types?.[0]?.id,
      location_id: locations?.[0]?.id,
      notes: 'Raised by the calendar test run',
      // Monthly, so the service comes due inside the 90-day window and shows
      // on the page's "Coming up" list.
      maintenance_cadence: 'monthly',
      maintenance_task: 'Test service',
    }),
  });
  const addedBody = await addedRes.json().catch(() => ({}));
  testAssetNumber = addedBody?.assets?.[0]?.asset_number;

  await check('an asset with a schedule is added', async () =>
    addedRes.ok || (() => { throw new Error(addedBody.error || 'the asset was refused'); })());

  await check('the schedule is kept on the asset', async () => {
    const { data: row } = await admin.from('assets').select('*').eq('asset_number', testAssetNumber).single();
    return row?.maintenance_cadence === 'monthly'
      && row?.maintenance_task === 'Test service'
      && !!row?.maintenance_since;
  });

  const calendarRes = await fetch(`${APP}/api/calendar`, { headers: authHeaders });
  const calendarBody = await calendarRes.json().catch(() => ({}));

  await check('the calendar reads', async () =>
    calendarRes.ok || (() => { throw new Error(calendarBody.error || 'the calendar was refused'); })());

  await check('the asset comes up on the calendar, with the date it is due', async () => {
    const entry = (calendarBody.entries || []).find(e => e.asset_number === testAssetNumber);
    if (!entry) throw new Error('the asset is not on the calendar');
    assert.equal(entry.kind, 'routine');
    assert.equal(entry.action, 'schedule');
    assert.ok(entry.days > 0 && entry.days <= CALENDAR_WINDOW_DAYS,
      `the service is ${entry.days} days away — it should be inside the window`);
  });

  await check('the asset’s own page carries the schedule', async () => {
    const browser = await chromium.launch();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
      await ctx.addCookies([{
        name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
        value: raw, domain: host, path: '/', httpOnly: false, sameSite: 'Lax',
      }]);
      const page = await ctx.newPage();
      await page.goto(`${APP}/operations/assets/${encodeURIComponent(testAssetNumber)}`, { waitUntil: 'networkidle' });
      // Wait for the field the assertion is about, not for a fixed delay.
      await page.waitForSelector('select[name="maintenance_cadence"]', { timeout: 30000 });
      const chosen = await page.locator('select[name="maintenance_cadence"]').inputValue();
      return chosen === 'monthly';
    } finally {
      await browser.close();
    }
  });

  // ---- the job is raised from the calendar ---------------------------------
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await ctx.addCookies([{
      name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
      value: raw, domain: host, path: '/', httpOnly: false, sameSite: 'Lax',
    }]);
    const page = await ctx.newPage();
    page.on('pageerror', e => console.log('  PAGE ERROR:', e.message));
    await page.goto(`${APP}/calendar`, { waitUntil: 'networkidle' });
    await page.waitForSelector(`text=${MARKER}`, { timeout: 30000 });

    await check('the calendar page shows the routine', async () =>
      (await page.locator(`text=${MARKER}`).count()) > 0);

    await check('the page offers to schedule the job', async () =>
      (await page.locator('button:has-text("Schedule the job")').count()) > 0);

    // Click it and wait for the page to say so.
    await page.locator('button:has-text("Schedule the job")').first().click();
    await page.waitForSelector('text=is open for approval', { timeout: 30000 }).catch(() => {});

    await check('the job is raised from the calendar', async () => {
      const { data: jobs } = await admin
        .from('maintenance_jobs').select('*').eq('asset_serial', testAssetNumber);
      const job = (jobs || []).find(j => j.status === 'pending_approval');
      if (!job) throw new Error('no job was raised against the test asset');
      testJobId = job.id;
      return true;
    });

    await check('the job says who raised it', async () => {
      const { data: jobs } = await admin
        .from('maintenance_jobs').select('requested_by').eq('id', testJobId).single();
      const expected = profiles?.[0]?.display_name || profiles?.[0]?.email || email;
      return jobs?.requested_by === expected;
    });

    await check('the page then says a job is already open, so it is not raised twice', async () => {
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector(`text=${MARKER}`, { timeout: 30000 });
      return (await page.locator('text=is already open for this').count()) > 0
        && (await page.locator('button:has-text("Schedule the job")').count()) === 0;
    });

    await check('the job is on the maintenance list', async () => {
      const res = await fetch(`${APP}/api/maintenance/jobs?asset_serial=${encodeURIComponent(testAssetNumber)}`, { headers: authHeaders });
      const body = await res.json().catch(() => ({}));
      return (body.jobs || []).some(j => j.id === testJobId);
    });

    // ---- a finished routine job moves the cycle on -------------------------
    await check('a finished routine job moves the asset’s cycle on', async () => {
      const res = await fetch(`${APP}/api/maintenance/jobs/${encodeURIComponent(testJobId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ status: 'Completed' }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'the job could not be completed');

      const { data: row } = await admin.from('assets').select('*').eq('asset_number', testAssetNumber).single();
      const today = new Date().toISOString().slice(0, 10);
      assert.equal(row?.maintenance_since, today, 'the cycle did not move on');
      assert.equal(row?.last_maintenance_date, today, 'the service was not recorded');
      return true;
    });

    await check('the calendar then shows the next service, a cadence later', async () => {
      const res = await fetch(`${APP}/api/calendar`, { headers: authHeaders });
      const body = await res.json().catch(() => ({}));
      const entry = (body.entries || []).find(e => e.asset_number === testAssetNumber);
      if (!entry) throw new Error('the asset is not on the calendar');
      const due = new Date(`${entry.date}T00:00:00Z`);
      const now = new Date();
      const months = (due.getUTCFullYear() - now.getUTCFullYear()) * 12 + (due.getUTCMonth() - now.getUTCMonth());
      assert.ok(months >= 1 && months <= 2, `the next service is ${entry.date} — that is not a month away`);
      return true;
    });
  } finally {
    await browser.close();
  }
} finally {
  // ---- leave the books exactly as they were found --------------------------
  const removed = await sweep();
  console.log(`  (removed ${removed} test row(s))`);
  await admin.auth.admin.signOut(minted.session.access_token);
}

console.log(`\n${passed} check(s) passed`);
if (process.exitCode) console.error('\nSome checks failed.');
