/*
 * tests/maintenance-complete-verify.mjs
 *
 * Completing a maintenance job, and the photograph of the finished work.
 *
 * Two things are checked, because both were broken:
 *
 *   1. **A change must hand back the whole job.** The route used to answer a
 *      change with the bare job row — no POC, no estimates, no history — and
 *      the page put that straight on the screen. So completing a job made its
 *      POC, its estimates and its whole audit log vanish, even though every
 *      one of them was still on the books.
 *   2. **The photograph of the finished work.** It goes into the restaurant's
 *      Google Drive, the job keeps the link, the history says who added it,
 *      and the site serves the picture back to whoever is signed in.
 *
 * It runs against the real books through the real routes, with a real
 * signed-in session, and it cleans up after itself — including the picture in
 * Drive.
 *
 * Run: npm run test:maintenance-complete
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

// The helpers read the environment themselves.
Object.assign(process.env, env);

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
// The cookie as well as the bearer token: the browser sends both, and the
// middleware that guards the app reads the cookie. Without it the request is
// redirected to the login page and never reaches the route.
const cookie = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token=${raw}`;
const host = new URL(APP).hostname;
const authHeaders = {
  Authorization: `Bearer ${minted.session.access_token}`,
  Cookie: cookie,
};

const JOB_ID = `MNT-TEST-${Date.now()}`;
const PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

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

console.log('completing a maintenance job');

let driveFileId = null;

// **The asset's own state, remembered.**
//
// Closing a job moves the asset to the status the person chose, so the test
// must put it back to the state it was found in.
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

  // It needs a POC and an estimate, so there is something to lose.
  const assignRes = await fetch(`${APP}/api/maintenance/jobs/${JOB_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ assigned_poc_id: poc.id }),
  });
  const assignBody = await assignRes.json().catch(() => ({}));
  if (!assignRes.ok) throw new Error(assignBody.error || 'the POC could not be assigned');

  const { data: quote } = await admin.from('job_quotes').insert({
    job_id: JOB_ID,
    vendor_name: poc?.name || 'Test vendor',
    quote_type: 'Estimate',
    cost: 1000,
    estimated_delivery: new Date().toISOString(),
    status: 'pending',
    line_items: '[]',
    date: new Date().toISOString(),
    poc_id: poc?.id || null,
  }).select().single();

  // ---- the picker puts the best-rated POC first -----------------------------
  // Three POCs with known ratings, so the order can be judged.
  const stamp = Date.now();
  const POCs = {
    four: `ZZ Test Star Four ${stamp}`,
    two: `ZZ Test Star Two ${stamp}`,
    none: `ZZ Test Star Unrated ${stamp}`,
  };
  await admin.from('maintenance_pocs').insert([
    { name: POCs.four, speciality: 'Electrician', contact_primary: `9900000${stamp}1`, star_rating: 4 },
    { name: POCs.two, speciality: 'Electrician', contact_primary: `9900000${stamp}2`, star_rating: 2 },
    { name: POCs.none, speciality: 'Electrician', contact_primary: `9900000${stamp}3`, star_rating: null },
  ]);

  await check('the picker lists the best-rated POC first', async () => {
    const res = await fetch(`${APP}/api/maintenance/pocs`, { headers: authHeaders });
    const d = await res.json().catch(() => ({}));
    const ratings = (d.pocs || []).map(p => (p.star_rating ?? -1));
    if (ratings.length < 4) return false;
    // Every rating is no smaller than the one after it, and a POC with no
    // rating is an unknown one, so it goes last.
    return ratings.every((r, i) => i === 0 || ratings[i - 1] >= r)
      && ratings[ratings.length - 1] === -1;
  });

  // ---- the completion box asks for the photograph ---------------------------
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1200 } });
  await ctx.addCookies([{
    name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
    value: raw, domain: host, path: '/', httpOnly: false, sameSite: 'Lax',
  }]);
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('  PAGE ERROR:', e.message));
  await page.goto(`${APP}/operations/maintenance/${JOB_ID}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  await check('the job page loads', async () =>
    (await page.locator(`text=${JOB_ID}`).count()) > 0);

  await check('the page shows the POC, the estimates and the history', async () => {
    const body = await page.content();
    return body.includes(poc?.name || 'Vinu')
      && body.includes('Estimate #1')
      && body.includes('Audit Log');
  });

  // The picker itself, as a person sees it.
  await page.locator('button:has-text("Assign / Pick POC"), button:has-text("Add another")').first().click();
  // The list is fetched from the server — wait for it rather than guess how
  // long it takes, or a slow server looks like a wrong order.
  await page.waitForSelector(`text=${POCs.four}`, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(500);
  await check('the picker shows the best-rated POC first', async () => {
    const body = await page.content();
    const four = body.indexOf(POCs.four);
    const two = body.indexOf(POCs.two);
    const none = body.indexOf(POCs.none);
    return four > 0 && two > four && none > two;
  });
  await page.locator('button:has-text("Close")').first().click();
  await page.waitForTimeout(400);

  // Moving the job to Completed opens the final form.
  const stageSelect = page.locator('select:has(option[value="pending_approval"])');
  await stageSelect.selectOption('Completed');
  await page.waitForTimeout(1200);
  // The list of POCs is fetched from the server — wait for it rather than
  // guess, or a slow server looks like a form with nobody in it.
  await page.waitForSelector('input[type=checkbox]', { timeout: 30000 }).catch(() => {});

  await check('the completion box asks for the status of the asset', async () =>
    (await page.locator('text=Asset Status After Completion').count()) > 0);

  await check('the completion box asks who did the work', async () =>
    (await page.locator('text=Who did the work?').count()) > 0
    && (await page.locator('input[type=checkbox]').count()) > 0);

  await check('the completion box asks what the work actually cost', async () =>
    (await page.locator('text=What the work actually cost').count()) > 0);

  await check('the completion box offers the photograph', async () =>
    (await page.locator('text=Photograph of the finished work').count()) > 0
    && (await page.locator('input[type=file]').count()) > 0);

  await page.locator('button:has-text("Cancel")').last().click();
  await page.waitForTimeout(400);
  await browser.close();

  // ---- the change hands back the whole job --------------------------------
  const completeRes = await fetch(`${APP}/api/maintenance/jobs/${JOB_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({
      status: 'Completed',
      asset_status: 'Available',
      completed_poc_ids: [poc.id],
      actual_items: [{ name: 'Heater coil', units: 1, cost: 2500 }],
      actual_cost: 2500,
    }),
  });
  const completeBody = await completeRes.json().catch(() => ({}));
  await check('completing the job is accepted', async () => completeRes.ok);

  await check('the answer carries the POC', async () =>
    completeBody?.job?.maintenance_pocs?.id === poc?.id);

  await check('the answer carries the estimates', async () =>
    (completeBody?.job?.job_quotes || []).length === 1);

  await check('the answer carries the change history', async () =>
    (completeBody?.job?.maintenance_audit_logs || []).length > 0);

  await check('the job is on the books as completed', async () => {
    const { data: job } = await admin.from('maintenance_jobs').select('status').eq('id', JOB_ID).single();
    return job?.status === 'Completed';
  });

  await check('the completion is in the history, naming the person', async () => {
    const { data: rows } = await admin.from('maintenance_audit_logs').select('*').eq('job_id', JOB_ID);
    const row = (rows || []).find(r => r.action === 'completed');
    return !!row && !!row.user_name && row.user_name !== 'Super Admin';
  });

  await check('the job keeps who did the work', async () => {
    const { data: job } = await admin.from('maintenance_jobs').select('completed_poc_ids').eq('id', JOB_ID).single();
    const ids = Array.isArray(job?.completed_poc_ids) ? job.completed_poc_ids : [];
    return ids.includes(poc.id);
  });

  await check('the job keeps what the work actually cost', async () => {
    const { data: job } = await admin.from('maintenance_jobs').select('actual_cost, actual_items').eq('id', JOB_ID).single();
    const items = Array.isArray(job?.actual_items) ? job.actual_items : [];
    return Number(job?.actual_cost) === 2500
      && items.length === 1
      && items[0].name === 'Heater coil';
  });

  await check('the answer names the POCs who did the work', async () =>
    (completeBody?.job?.completed_pocs || []).some(p => p.id === poc.id));

  await check('the history says who completed it and what it cost', async () => {
    const { data: rows } = await admin.from('maintenance_audit_logs').select('*').eq('job_id', JOB_ID);
    const row = (rows || []).find(r => r.action === 'completed');
    if (!row) return false;
    return row.details.includes(poc.name) && String(row.comment || '').includes('2500');
  });

  await check('a completed job can have its record put right afterwards', async () => {
    const res = await fetch(`${APP}/api/maintenance/jobs/${JOB_ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        completed_poc_ids: [poc.id],
        actual_items: [{ name: 'Heater coil', units: 1, cost: 2750 }],
        actual_cost: 2750,
      }),
    });
    if (!res.ok) return false;
    const { data: job } = await admin.from('maintenance_jobs').select('actual_cost').eq('id', JOB_ID).single();
    const { data: rows } = await admin.from('maintenance_audit_logs').select('*').eq('job_id', JOB_ID);
    return Number(job?.actual_cost) === 2750
      && (rows || []).some(r => r.action === 'completion_updated');
  });

  // ---- the photograph ------------------------------------------------------
  const form = new FormData();
  form.append('file', new Blob([PHOTO], { type: 'image/png' }), 'finished-work.png');
  const photoRes = await fetch(`${APP}/api/maintenance/jobs/${JOB_ID}/photo`, {
    method: 'POST',
    headers: { Authorization: authHeaders.Authorization, Cookie: authHeaders.Cookie },
    body: form,
  });
  const photoBody = await photoRes.json().catch(() => ({}));
  await check('the photograph is accepted', async () =>
    photoRes.ok || (() => { throw new Error(photoBody.error || 'the upload was refused'); })());

  await check('the job keeps the link to the picture', async () => {
    const { data: job } = await admin.from('maintenance_jobs').select('completion_image').eq('id', JOB_ID).single();
    return typeof job?.completion_image === 'string' && job.completion_image.includes('drive.google.com');
  });

  await check('the picture is in the restaurant\'s Drive, in the job-photos folder', async () => {
    const { userDriveClient, JOB_PHOTO_FOLDER_NAME } = await import('../lib/googleUserDrive.js');
    const { drive } = await userDriveClient();
    const { data: folder } = await drive.files.list({
      q: `name = '${JOB_PHOTO_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: 'files(id)',
    });
    const folderId = folder?.files?.[0]?.id;
    if (!folderId) return false;
    const { data: listed } = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'files(id, name)',
    });
    const hit = (listed?.files || []).find(f => f.name.includes(JOB_ID));
    if (!hit) return false;
    driveFileId = hit.id;
    return true;
  });

  await check('the history says who added the picture', async () => {
    const { data: rows } = await admin.from('maintenance_audit_logs').select('*').eq('job_id', JOB_ID);
    const row = (rows || []).find(r => r.action === 'photo_added');
    return !!row && !!row.user_name && row.user_name !== 'Super Admin';
  });

  await check('the site serves the picture back to a signed-in person', async () => {
    const res = await fetch(`${APP}/api/maintenance/jobs/${JOB_ID}/photo`, { headers: authHeaders });
    if (!res.ok) return false;
    const type = res.headers.get('content-type') || '';
    const bytes = Buffer.from(await res.arrayBuffer());
    return type.startsWith('image/') && bytes.length > 0;
  });

  await check('a file that is not an image is refused', async () => {
    const bad = new FormData();
    bad.append('file', new Blob(['not an image'], { type: 'text/plain' }), 'notes.txt');
    const res = await fetch(`${APP}/api/maintenance/jobs/${JOB_ID}/photo`, {
      method: 'POST',
      headers: { Authorization: authHeaders.Authorization, Cookie: authHeaders.Cookie },
      body: bad,
    });
    return res.status === 400;
  });
} finally {
  // ---- leave the books exactly as they were found --------------------------
  await admin.from('maintenance_audit_logs').delete().eq('job_id', JOB_ID);
  await admin.from('job_quotes').delete().eq('job_id', JOB_ID);
  await admin.from('maintenance_jobs').delete().eq('id', JOB_ID);
  // The test POCs go by their name, not only by their id, so a run that dies
  // halfway still sweeps up what the last run dropped.
  await admin.from('maintenance_pocs').delete().like('name', 'ZZ Test Star %');

  // And the picture goes out of Drive with it.
  if (driveFileId) {
    try {
      const { userDriveClient } = await import('../lib/googleUserDrive.js');
      const { drive } = await userDriveClient();
      await drive.files.delete({ fileId: driveFileId });
    } catch (error) {
      console.error(`  (the test picture could not be removed from Drive: ${error.message})`);
    }
  }

  // The asset goes back to the state it was found in.
  await admin.from('assets')
    .update({ status: assetWas.status, pre_maintenance_status: assetWas.pre_maintenance_status })
    .eq('asset_number', ASSET);

  console.log('  (removed the test job, put the asset back)');
  await admin.auth.admin.signOut(minted.session.access_token);
}

console.log(`\n${passed} check(s) passed`);
if (process.exitCode) console.error('\nSome checks failed.');
