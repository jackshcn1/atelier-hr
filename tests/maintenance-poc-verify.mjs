/*
 * tests/maintenance-poc-verify.mjs
 *
 * The maintenance job's POC and its change history.
 *
 * Two things are checked, because both were broken:
 *
 *   1. **Choosing a POC puts the job in Assigned.** A job that has been
 *      approved but has nobody on it is a job that waits.
 *   2. **The change history records it**, naming the person who did it —
 *      not a hard-coded "Super Admin", and not nothing at all, which is
 *      what assigning a POC used to leave behind.
 *
 * It runs against the real books through the real route, with a real
 * signed-in session, and it cleans up after itself.
 *
 * Run: npm run test:maintenance-poc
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

const { createClient } = await import('@supabase/supabase-js');
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// Sign in as the first super admin — no password, no email, and the session
// is revoked when the run ends.
const { data: profiles } = await admin.from('profiles').select('id, is_super_admin').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email = (userPage?.users || []).find(u => u.id === profiles?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!email) { console.error('No account to sign in as.'); process.exit(2); }

const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
const host = new URL(APP).hostname;
// The cookie as well as the bearer token: the browser sends both, and the
// middleware that guards the app reads the cookie. Without it the request is
// redirected to the login page and never reaches the route.
const cookie = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token=${raw}`;
const authHeaders = {
  Authorization: `Bearer ${minted.session.access_token}`,
  Cookie: cookie,
};

const JOB_ID = `MNT-TEST-${Date.now()}`;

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

console.log('maintenance POC');

// **The asset's own state, remembered.**
//
// Approving a job puts the asset into Maintenance, and taking the POC off
// puts the job back to Approved — which puts the asset into Maintenance too.
// That is the app behaving correctly, but the test must not leave the asset
// sitting in a state the owner never asked for.
const ASSET = 'KICH00001';
const { data: assetBefore } = await admin
  .from('assets').select('status, pre_maintenance_status').eq('asset_number', ASSET).maybeSingle();
const assetWas = {
  status: assetBefore?.status ?? null,
  pre_maintenance_status: assetBefore?.pre_maintenance_status ?? null,
};

try {
  // ---- a job to work with -------------------------------------------------
  const { data: poc } = await admin.from('maintenance_pocs').select('*').limit(1).maybeSingle();
  const { error: jobErr } = await admin.from('maintenance_jobs').insert({
    id: JOB_ID,
    asset_serial: 'KICH00001',
    asset_name: 'Chiller',
    service_type: 'Faulty or defective repair',
    priority: 'Normal',
    status: 'Approved',
    issues: { 'Physical damage': true },
    requested_by: 'Test run',
    requested_at: new Date().toISOString(),
  });
  if (jobErr) throw jobErr;

  // ---- choosing a POC ------------------------------------------------------
  const assignRes = await fetch(`${APP}/api/maintenance/jobs/${JOB_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ assigned_poc_id: poc.id }),
  });
  const assignBody = await assignRes.json().catch(() => ({}));
  await check('the change is accepted', async () =>
    assignRes.ok || (() => { throw new Error(assignBody.error || 'the request was refused'); })());

  await check('choosing a POC moves the job from Approved to Assigned', async () => {
    const { data: job } = await admin.from('maintenance_jobs').select('status').eq('id', JOB_ID).single();
    return job?.status === 'Assigned';
  });

  await check('the change history says who assigned it, and whom', async () => {
    const { data: rows } = await admin
      .from('maintenance_audit_logs').select('*').eq('job_id', JOB_ID);
    const row = (rows || []).find(r => r.action === 'poc_assigned');
    if (!row) return false;
    return row.details.includes(poc.name) && !!row.user_name;
  });

  await check('the history names the person, not a placeholder', async () => {
    const { data: rows } = await admin
      .from('maintenance_audit_logs').select('*').eq('job_id', JOB_ID);
    return (rows || []).every(r => r.user_name !== 'Super Admin' && r.user_name !== 'Current User');
  });

  await check('the stage change is in the history too', async () => {
    const { data: rows } = await admin
      .from('maintenance_audit_logs').select('*').eq('job_id', JOB_ID);
    return (rows || []).some(r => r.action === 'stage_changed');
  });

  // ---- taking the POC off --------------------------------------------------
  const removeRes = await fetch(`${APP}/api/maintenance/jobs/${JOB_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ assigned_poc_id: null }),
  });
  await check('taking the POC off is accepted', async () => removeRes.ok);

  await check('the job goes back to Approved', async () => {
    const { data: job } = await admin.from('maintenance_jobs').select('status').eq('id', JOB_ID).single();
    return job?.status === 'Approved';
  });

  await check('the removal is in the history', async () => {
    const { data: rows } = await admin
      .from('maintenance_audit_logs').select('*').eq('job_id', JOB_ID);
    return (rows || []).some(r => r.action === 'poc_removed');
  });

  // ---- the picker shows the rating -----------------------------------------
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.addCookies([{
    name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
    value: raw, domain: host, path: '/', httpOnly: false, sameSite: 'Lax',
  }]);
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('  PAGE ERROR:', e.message));

  await page.goto(`${APP}/operations/maintenance/${JOB_ID}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  await check('the job page loads', async () =>
    (await page.locator(`text=${JOB_ID}`).count()) > 0);

  await page.click('button:has-text("Assign / Pick POC")');
  await page.waitForTimeout(1500);

  await check('the picker shows the rating', async () => {
    // The stars, not the colour they are painted in. The rating is the thing
    // this checks; a restyle is free to change the colour.
    const stars = await page.locator('span').filter({ hasText: /^[★☆]+$/ }).first().innerText().catch(() => '');
    return /★/.test(stars);
  });

  await browser.close();
} finally {
  // ---- leave the books exactly as they were found --------------------------
  await admin.from('maintenance_audit_logs').delete().eq('job_id', JOB_ID);
  await admin.from('maintenance_jobs').delete().eq('id', JOB_ID);
  // The asset goes back to the state it was found in.
  await admin.from('assets')
    .update({ status: assetWas.status, pre_maintenance_status: assetWas.pre_maintenance_status })
    .eq('asset_number', ASSET);
  console.log('  (removed the test job, put the asset back)');
  await admin.auth.admin.signOut(minted.session.access_token);
}

console.log(`\n${passed} check(s) passed`);
if (process.exitCode) console.error('\nSome checks failed.');
