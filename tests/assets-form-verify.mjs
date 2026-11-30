/*
 * tests/assets-form-verify.mjs
 *
 * The Add Assets form.
 *
 * The owner went through the form and said it was flawed. These are the things
 * that were asked for, and what has to be true of each:
 *
 *   1. **The asset code is pre-defined from the category**, following the
 *      sequence the register already holds — and the person can see the
 *      number *before* saving.
 *   2. **One form can add many** — twelve chairs are twelve codes, not one
 *      row saying twelve.
 *   3. **Condition and status**, and **a holder only when the status says so**,
 *      picked from the people still with us.
 *   4. **The invoice and a photograph of the asset**, both uploaded to the
 *      restaurant's own Google Drive.
 *   5. **The warranty runs from the day it was bought**, and its last day
 *      comes up on the calendar.
 *
 * It runs against the real books through the real routes, with a real
 * signed-in session and a real browser, and it cleans up after itself.
 *
 * Run: npm run test:assets-form
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

import { STATUSES, WITH_EMPLOYEE, holderFor } from '../lib/assets.js';
import { safeFileName, assetFileName } from '../lib/assetFiles.js';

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

// The marker on everything this run leaves behind.
const MARKER = 'ZZ Asset form test';
const PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const INVOICE = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n', 'utf8');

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

console.log('the form’s rules');

await check('there is one status list, and it knows "With Employee"', () => {
  assert.ok(STATUSES.includes(WITH_EMPLOYEE));
  assert.ok(STATUSES.includes('Available'));
  // The name that used to exist on one page only is gone.
  assert.ok(!STATUSES.includes('Employee-assigned'));
});

await check('a thing is held by somebody only when it is "With Employee"', () => {
  assert.equal(holderFor('With Employee', 'EMP001'), 'EMP001');
  assert.equal(holderFor('Available', 'EMP001'), null);
  assert.equal(holderFor('In-use', 'EMP001'), null);
  assert.equal(holderFor('With Employee', null), null);
});

await check('the file name is made safe, and keeps the name the person gave it', () => {
  assert.equal(safeFileName('chair photo.jpg', 'png'), 'chair photo.png');
  assert.equal(safeFileName('../../etc/passwd', 'png'), 'etcpasswd.png');
  assert.equal(safeFileName('', 'pdf', 'invoice'), 'invoice.pdf');
});

await check('one file covering a batch is named after the whole batch', () => {
  assert.equal(assetFileName(['KICH00003'], 'chair.png'), 'KICH00003-chair.png');
  assert.equal(
    assetFileName(['KICH00003', 'KICH00004', 'KICH00005'], 'chair.png'),
    'KICH00003-KICH00005-chair.png',
  );
});

// ---------------------------------------------------------------------------
// The real books
// ---------------------------------------------------------------------------

console.log('\nthe form, against the real books');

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

/** Take the books back to how they were found. */
async function sweep() {
  const { data: strays } = await admin
    .from('assets').select('asset_number').or(`name.eq.${MARKER},notes.eq.${MARKER}`);

  const numbers = (strays || []).map(a => a.asset_number);
  let removed = 0;

  // The files this run put in Drive.
  const { data: files } = await admin
    .from('assets').select('asset_number, photo_url, invoice_url').in('asset_number', numbers);
  const fileIds = [];
  for (const asset of files || []) {
    for (const link of [asset.photo_url, asset.invoice_url]) {
      const match = String(link || '').match(/\/d\/([A-Za-z0-9_-]{10,})/);
      // One file can belong to several assets — the same photograph covers the
      // whole batch — so the same id is only removed once.
      if (match && !fileIds.includes(match[1])) fileIds.push(match[1]);
    }
  }
  if (fileIds.length) {
    try {
      const { userDriveClient } = await import('../lib/googleUserDrive.js');
      const { drive } = await userDriveClient();
      for (const id of fileIds) await drive.files.delete({ fileId: id });
    } catch (error) {
      console.error(`  (the test files could not be removed from Drive: ${error.message})`);
    }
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

let created = [];

try {
  // ---- the form shows the number it is about to hand out --------------------
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
    await ctx.addCookies([{
      name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
      value: raw, domain: host, path: '/', httpOnly: false, sameSite: 'Lax',
    }]);
    const page = await ctx.newPage();
    page.on('pageerror', e => console.log('  PAGE ERROR:', e.message));
    await page.goto(`${APP}/operations/assets`, { waitUntil: 'networkidle' });
    await page.waitForSelector('button:has-text("+ Add assets")', { timeout: 30000 });
    await page.locator('button:has-text("+ Add assets")').first().click();
    await page.waitForSelector('#asset-category', { timeout: 30000 });

    await check('the form asks for the category, the type and how many', async () =>
      (await page.locator('#asset-category').count()) === 1
      && (await page.locator('#asset-type').count()) === 1
      && (await page.locator('#asset-quantity').count()) === 1);

    await check('the type list is empty until a category is chosen', async () => {
      const options = await page.locator('#asset-type option').allTextContents();
      return options.length === 1 && options[0] === 'Choose';
    });

    // Kitchen Equipment → Chiller, three of them.
    await page.selectOption('#asset-category', { label: 'Kitchen Equipment' });
    // Wait for the type list to fill, rather than for the clock.
    await page.waitForFunction(
      () => document.querySelectorAll('#asset-type option').length > 1,
      { timeout: 30000 },
    );
    await page.selectOption('#asset-type', { label: 'Chiller' });
    await page.fill('#asset-quantity', '3');
    await page.waitForTimeout(400);

    await check('the numbers it will carry are shown before saving', async () => {
      const text = await page.locator('form.panel').textContent();
      const match = text.match(/The numbers it will carry:\s*([A-Z]{4}\d{5})\s*–\s*([A-Z]{4}\d{5})/);
      if (!match) throw new Error('the preview did not show two numbers');
      assert.equal(match[1].slice(0, 4), 'KICH');
      assert.equal(match[2].slice(0, 4), 'KICH');
      // Three of them, three apart.
      const first = Number(match[1].slice(4));
      const last = Number(match[2].slice(4));
      assert.equal(last - first, 2, 'three things should be three numbers apart');
      return true;
    });

    await check('the form asks for the condition and the status', async () =>
      (await page.locator('#asset-condition').count()) === 1
      && (await page.locator('#asset-status').count()) === 1);

    await check('the holder is not asked for until the status says so', async () =>
      (await page.locator('#asset-holder').count()) === 0);

    await check('choosing "With Employee" asks who has it', async () => {
      await page.selectOption('#asset-status', { label: WITH_EMPLOYEE });
      await page.waitForSelector('#asset-holder', { timeout: 30000 });
      return true;
    });

    await check('the people offered are the ones still with us', async () => {
      const { data: active } = await admin.from('employees').select('employee_id, name').eq('status', 'active');
      const { data: gone } = await admin.from('employees').select('employee_id, name').eq('status', 'exited');
      const options = await page.locator('#asset-holder option').allTextContents();
      for (const person of active || []) {
        assert.ok(options.includes(person.name), `${person.name} is not on the list`);
      }
      for (const person of gone || []) {
        assert.ok(!options.includes(person.name), `${person.name} has left but is still offered`);
      }
      return true;
    });

    await check('the form has a place for the invoice and for a photograph', async () =>
      (await page.locator('#asset-invoice').count()) === 1
      && (await page.locator('#asset-photo').count()) === 1);

    await check('the warranty runs from the day it was bought', async () => {
      await page.fill('#asset-purchased', '2026-08-01');
      await page.fill('#asset-warranty', '6');
      await page.waitForTimeout(300);
      return (await page.locator('#asset-warranty-until').inputValue()) === '2027-02-01';
    });
  } finally {
    await browser.close();
  }

  // ---- the server refuses a holder with nobody ------------------------------
  const { data: someone } = await admin
    .from('employees').select('employee_id, name').eq('status', 'active').limit(1).maybeSingle();

  await check('a thing marked "With Employee" with nobody holding it is refused', async () => {
    const res = await fetch(`${APP}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ name: MARKER, notes: MARKER, status: WITH_EMPLOYEE }),
    });
    const body = await res.json().catch(() => ({}));
    return res.status === 400 && /Say who holds it/i.test(body.error || '');
  });

  // ---- a batch, with a holder, and the files -------------------------------
  const { data: categories } = await admin.from('asset_categories').select('*').eq('name', 'Kitchen Equipment').limit(1);
  const { data: types } = await admin.from('asset_types').select('*').eq('name', 'Chiller').limit(1);

  const addRes = await fetch(`${APP}/api/assets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({
      name: MARKER,
      notes: MARKER,
      category_id: categories?.[0]?.id,
      type_id: types?.[0]?.id,
      quantity: 3,
      status: WITH_EMPLOYEE,
      assigned_employee_id: someone?.employee_id || null,
      purchase_date: '2026-08-01',
      warranty_months: 6,
    }),
  });
  const addBody = await addRes.json().catch(() => ({}));
  created = (addBody.assets || []).map(a => a.asset_number);

  await check('a stack of three becomes three assets', async () =>
    addRes.ok && created.length === 3 || (() => { throw new Error(addBody.error || 'the assets were refused'); })());

  await check('each one has its own number, in a row', async () => {
    const numbers = created.slice().sort();
    for (let i = 1; i < numbers.length; i += 1) {
      assert.equal(
        Number(numbers[i].slice(4)) - Number(numbers[i - 1].slice(4)),
        1,
        'the numbers are not in a row',
      );
    }
    return true;
  });

  await check('the holder is kept, because the status says so', async () => {
    const { data: row } = await admin.from('assets').select('status, assigned_employee_id').eq('asset_number', created[0]).single();
    return row?.status === WITH_EMPLOYEE && row?.assigned_employee_id === someone?.employee_id;
  });

  await check('the warranty runs from the day it was bought', async () => {
    const { data: row } = await admin.from('assets').select('purchase_date, warranty_till').eq('asset_number', created[0]).single();
    return row?.purchase_date === '2026-08-01' && row?.warranty_till === '2027-02-01';
  });

  await check('the warranty comes up on the calendar', async () => {
    const res = await fetch(`${APP}/api/calendar`, { headers: authHeaders });
    const body = await res.json().catch(() => ({}));
    const entry = (body.entries || []).find(e => e.asset_number === created[0] && e.kind === 'warranty');
    if (!entry) throw new Error('the warranty is not on the calendar');
    return entry.date === '2027-02-01';
  });

  await check('a status that is not "With Employee" takes the holder off', async () => {
    const res = await fetch(`${APP}/api/assets`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ asset_number: created[0], status: 'Available' }),
    });
    if (!res.ok) throw new Error('the change was refused');
    const { data: row } = await admin.from('assets').select('status, assigned_employee_id').eq('asset_number', created[0]).single();
    return row?.status === 'Available' && !row?.assigned_employee_id;
  });

  // ---- the files ----------------------------------------------------------
  const upload = async (kind, file, mimeType) => {
    const body = new FormData();
    body.append('file', new Blob([file], { type: mimeType }), kind === 'photo' ? 'asset.png' : 'invoice.pdf');
    body.append('kind', kind);
    body.append('asset_numbers', created.join(','));
    const res = await fetch(`${APP}/api/assets/files`, {
      method: 'POST',
      headers: authHeaders,
      body,
    });
    return { res, body: await res.json().catch(() => ({})) };
  };

  await check('a photograph is accepted', async () => {
    const { res, body } = await upload('photo', PHOTO, 'image/png');
    return res.ok || (() => { throw new Error(body.error || 'the upload was refused'); })();
  });

  await check('the photograph is on every asset of the batch', async () => {
    const { data: rows } = await admin.from('assets').select('photo_url').in('asset_number', created);
    for (const row of rows || []) {
      assert.ok(String(row.photo_url || '').includes('drive.google.com'), 'the link is missing');
    }
    return (rows || []).length === 3;
  });

  await check('the photograph is in the asset photos folder', async () => {
    const { userDriveClient, ASSET_PHOTO_FOLDER_NAME } = await import('../lib/googleUserDrive.js');
    const { drive } = await userDriveClient();
    const { data: folder } = await drive.files.list({
      q: `name = '${ASSET_PHOTO_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: 'files(id)',
    });
    const folderId = folder?.files?.[0]?.id;
    if (!folderId) throw new Error('the folder was not made');
    const { data: listed } = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'files(id, name)',
    });
    const hit = (listed?.files || []).find(f => f.name.includes(created[0]));
    return !!hit;
  });

  await check('the site serves the photograph back to a signed-in person', async () => {
    const res = await fetch(`${APP}/api/assets/${encodeURIComponent(created[0])}/file?kind=photo`, { headers: authHeaders });
    if (!res.ok) throw new Error('the photograph was not served');
    const type = res.headers.get('content-type') || '';
    const bytes = Buffer.from(await res.arrayBuffer());
    return type.startsWith('image/') && bytes.length > 0;
  });

  await check('an invoice is accepted, and lands in the asset invoices folder', async () => {
    const { res, body } = await upload('invoice', INVOICE, 'application/pdf');
    if (!res.ok) throw new Error(body.error || 'the upload was refused');
    const { userDriveClient, ASSET_INVOICE_FOLDER_NAME } = await import('../lib/googleUserDrive.js');
    const { drive } = await userDriveClient();
    const { data: folder } = await drive.files.list({
      q: `name = '${ASSET_INVOICE_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: 'files(id)',
    });
    const folderId = folder?.files?.[0]?.id;
    if (!folderId) throw new Error('the folder was not made');
    const { data: listed } = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'files(id, name)',
    });
    const hit = (listed?.files || []).find(f => f.name.includes(created[0]));
    if (!hit) throw new Error('the invoice is not in the folder');
    const { data: row } = await admin.from('assets').select('invoice_url').eq('asset_number', created[0]).single();
    return String(row?.invoice_url || '').includes('drive.google.com');
  });

  await check('a file that is not a picture is refused', async () => {
    const { res } = await upload('photo', Buffer.from('not an image', 'utf8'), 'text/plain');
    return res.status === 400;
  });

  await check('a file for an asset that is not on the register is refused', async () => {
    const body = new FormData();
    body.append('file', new Blob([PHOTO], { type: 'image/png' }), 'asset.png');
    body.append('kind', 'photo');
    body.append('asset_numbers', 'ZZNOTTHERE00001');
    const res = await fetch(`${APP}/api/assets/files`, { method: 'POST', headers: authHeaders, body });
    return res.status === 404;
  });
} finally {
  // ---- leave the books exactly as they were found --------------------------
  const removed = await sweep();
  console.log(`  (removed ${removed} test row(s))`);
  await admin.auth.admin.signOut(minted.session.access_token);
}

console.log(`\n${passed} check(s) passed`);
if (process.exitCode) console.error('\nSome checks failed.');
