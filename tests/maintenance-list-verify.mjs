/*
 * tests/maintenance-list-verify.mjs
 *
 * The maintenance list: raising a job, and filtering it.
 *
 * Two things are checked:
 *
 *   1. **A job says who raised it.** The server knows who is signed in, so
 *      it writes the person's name — not a phrase about where the job was
 *      raised from, which is what one job said.
 *   2. **The status filter holds more than one answer.** "The open ones" is
 *      two answers, not one, and a person should not have to pick them one
 *      at a time and remember what they had picked.
 *
 * It runs against the real books through the real routes, with a real
 * signed-in session, and it cleans up after itself.
 *
 * Run: npm run test:maintenance-list
 */

import fs from 'node:fs';
import { chromium } from 'playwright';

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

// Sign in as the first super admin — no password, no email, and the session
// is revoked when the run ends.
const { data: profiles } = await admin.from('profiles').select('id, is_super_admin, email, display_name').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email = (userPage?.users || []).find(u => u.id === profiles?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!email) { console.error('No account to sign in as.'); process.exit(2); }

// The name the system itself writes for that person.
const expectedName = profiles?.[0]?.display_name || profiles?.[0]?.email || email;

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

const STAMP = Date.now();
const PREFIX = `MNT-TEST-${STAMP}`;
const JOBS = {
  approved: `${PREFIX}A`,
  inRepair: `${PREFIX}B`,
  completed: `${PREFIX}C`,
};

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

console.log('the maintenance list');

let raisedId = null;

/**
 * Take the books back to how they were.
 *
 * By **pattern**, not only by id: a run that dies halfway leaves rows behind,
 * and the next run has to sweep them up or it trips over them. The job this
 * run raises carries a marker in its comments, so it can be found again.
 */
async function sweep() {
  const { data: strays } = await admin
    .from('maintenance_jobs')
    .select('id')
    .or(`id.like.MNT-TEST-%,comments.eq.Raised by the test run`);
  for (const job of strays || []) {
    await admin.from('maintenance_audit_logs').delete().eq('job_id', job.id);
    await admin.from('maintenance_jobs').delete().eq('id', job.id);
  }
  return (strays || []).length;
}

// Anything a previous run left behind goes first.
const swept = await sweep();
if (swept) console.log(`  (swept up ${swept} row(s) a previous run left behind)`);

try {
  // ---- raising a job says who raised it ------------------------------------
  const raisedRes = await fetch(`${APP}/api/maintenance/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({
      asset_serial: 'KICH00001',
      asset_name: 'Chiller',
      service_type: 'Routine Service',
      priority: 'Normal',
      issues: { 'Not functioning': true },
      comments: 'Raised by the test run',
      status: 'pending_approval',
    }),
  });
  const raisedBody = await raisedRes.json().catch(() => ({}));
  raisedId = raisedBody?.job?.id;

  await check('the job is raised', async () =>
    raisedRes.ok || (() => { throw new Error(raisedBody.error || 'the request was refused'); })());

  await check('the job names the person who raised it', async () =>
    raisedBody?.job?.requested_by === expectedName);

  await check('the job says nothing about where it was raised from', async () =>
    !String(raisedBody?.job?.requested_by || '').includes('asset page'));

  await check('the history names the person who raised it', async () => {
    const { data: rows } = await admin
      .from('maintenance_audit_logs')
      .select('*')
      .eq('job_id', raisedId);
    const row = (rows || []).find(r => r.action === 'created');
    return !!row && row.user_name === expectedName;
  });

  await check('the job page says who raised it', async () => {
    const browser = await chromium.launch();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.addCookies([{
        name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
        value: raw, domain: host, path: '/', httpOnly: false, sameSite: 'Lax',
      }]);
      const page = await ctx.newPage();
      await page.goto(`${APP}/operations/maintenance/${raisedId}`, { waitUntil: 'networkidle' });
      await page.waitForSelector(`text=${raisedId}`, { timeout: 30000 }).catch(() => {});
      const body = await page.content();
      return body.includes(`Raised by: ${expectedName}`)
        && !body.includes('Raised by: Signed in from the asset page');
    } finally {
      await browser.close();
    }
  });

  // ---- the status filter holds more than one answer ------------------------
  await admin.from('maintenance_jobs').insert([
    { id: JOBS.approved, asset_serial: 'KICH00001', asset_name: 'Chiller', service_type: 'Routine Service', priority: 'Normal', status: 'Approved', requested_by: expectedName, requested_at: new Date().toISOString() },
    { id: JOBS.inRepair, asset_serial: 'KICH00001', asset_name: 'Chiller', service_type: 'Routine Service', priority: 'Normal', status: 'In Repair', requested_by: expectedName, requested_at: new Date().toISOString() },
    { id: JOBS.completed, asset_serial: 'KICH00001', asset_name: 'Chiller', service_type: 'Routine Service', priority: 'Normal', status: 'Completed', requested_by: expectedName, requested_at: new Date().toISOString() },
  ]);

  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await ctx.addCookies([{
      name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
      value: raw, domain: host, path: '/', httpOnly: false, sameSite: 'Lax',
    }]);
    const page = await ctx.newPage();
    page.on('pageerror', e => console.log('  PAGE ERROR:', e.message));
    await page.goto(`${APP}/operations/maintenance`, { waitUntil: 'networkidle' });
    await page.waitForSelector(`text=${JOBS.approved}`, { timeout: 30000 }).catch(() => {});

    await check('the list shows the jobs', async () =>
      (await page.locator(`text=${JOBS.approved}`).count()) > 0);

    // Open the status filter and tick two answers.
    await page.locator('button:has-text("Status:")').first().click();
    await page.waitForSelector('input[type=checkbox]', { timeout: 30000 }).catch(() => {});
    await page.locator('label:has-text("Approved") input[type=checkbox]').first().check();
    await page.locator('label:has-text("In Repair") input[type=checkbox]').first().check();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);

    await check('the filter holds more than one status', async () =>
      (await page.locator('button:has-text("2 picked")').count()) > 0);

    await check('the list shows the jobs in the statuses that were ticked', async () => {
      const body = await page.content();
      return body.includes(JOBS.approved) && body.includes(JOBS.inRepair);
    });

    await check('the list leaves out the jobs in the statuses that were not', async () =>
      (await page.locator(`text=${JOBS.completed}`).count()) === 0);
  } finally {
    await browser.close();
  }
} finally {
  // ---- leave the books exactly as they were found --------------------------
  const removed = await sweep();
  console.log(`  (removed ${removed} test job(s))`);
  await admin.auth.admin.signOut(minted.session.access_token);
}

console.log(`\n${passed} check(s) passed`);
if (process.exitCode) console.error('\nSome checks failed.');
