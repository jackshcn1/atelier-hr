/*
 * tests/access-verify.mjs
 *
 * **Who may open what**, and **our own details on the proforma**.
 *
 * Two things are checked here:
 *
 *   1. **The rules of access.** The catalogue in `lib/permissions.js` — who may
 *      open what, what a super admin alone keeps, and what a power carries
 *      with it. Pure, so it is checked without a database.
 *   2. **The quote settings.** The billing address, the bank details, the
 *      default terms and the contact details on the letterhead: they are read
 *      through the real route, changed through the real route, and the change
 *      is seen on the printed sheet — and then put back, so the run leaves the
 *      books as it found them.
 *
 * Run: npm run test:access
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

import { can, MODULES, PERMISSIONS, PRESETS } from '../lib/permissions.js';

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

const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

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

// ---- the rules -------------------------------------------------------------

await check('the catalogue holds every feature of the site', () => {
  // Every module of the navigation has a catalogue entry, and every key in
  // the catalogue is in a module.
  const keys = Object.keys(PERMISSIONS);
  assert.ok(keys.length > 40, `the catalogue holds only ${keys.length} features`);
  for (const module of MODULES) {
    assert.ok(module.items.length > 0, `${module.label} holds nothing`);
    for (const item of module.items) {
      assert.ok(PERMISSIONS[item.key], `${item.key} is not in the catalogue`);
      assert.ok(item.label && item.desc, `${item.key} has nothing to read`);
    }
  }
  return true;
});

await check('a super admin and an admin may open everything', () => {
  const superAdmin = { is_super_admin: true };
  const adminRole = { role: 'admin' };
  for (const key of Object.keys(PERMISSIONS)) {
    assert.equal(can(superAdmin, key), true, `a super admin may not open ${key}`);
    assert.equal(can(adminRole, key), true, `an admin may not open ${key}`);
  }
  return true;
});

await check('a power a super admin keeps is not anybody else’s', () => {
  const someone = { role: 'employee', permissions: {} };
  for (const key of Object.keys(PERMISSIONS)) {
    if (PERMISSIONS[key].adminOnly) {
      assert.equal(can(someone, key), false, `${key} is not a super admin's alone`);
      // Not even when it is written into the row.
      assert.equal(can({ ...someone, permissions: { [key]: true } }, key), false, `${key} was given away`);
    }
  }
  return true;
});

await check('a feature nobody was told about is open or shut by its own default', () => {
  const someone = { role: 'employee', permissions: {} };
  for (const key of Object.keys(PERMISSIONS)) {
    const expected = PERMISSIONS[key].open === true;
    assert.equal(can(someone, key), expected, `${key} did not follow its own default`);
  }
  return true;
});

await check('what somebody was told about them is what they get', () => {
  const someone = { role: 'employee', permissions: { view_finance: true, view_pnl: false } };
  assert.equal(can(someone, 'view_finance'), true, 'a granted feature was refused');
  assert.equal(can(someone, 'view_pnl'), false, 'a refused feature was allowed');
  // The self-service pages are open to everybody, and a refusal still stands.
  assert.equal(can(someone, 'view_own_payslips'), true, 'the own payslips were refused');
  assert.equal(
    can({ role: 'employee', permissions: { view_own_payslips: false } }, 'view_own_payslips'),
    false,
    'a refusal of the own payslips was ignored',
  );
  return true;
});

await check('a power carries what it needs to be used', () => {
  // Somebody who may raise a quote may read the book it goes in.
  const quoter = { role: 'employee', permissions: { manage_quotes: true } };
  assert.equal(can(quoter, 'manage_quotes'), true);
  assert.equal(can(quoter, 'view_quotes'), true, 'the quote book was refused to somebody who may quote');
  // And somebody who may change the quote settings may read them.
  const setter = { role: 'employee', permissions: { manage_quote_settings: true } };
  assert.equal(can(setter, 'view_quotes'), true, 'the quote settings were refused to somebody who may change them');
  return true;
});

await check('the presets give everybody what they could open before', () => {
  // The employee preset must not have lost a page the old employee
  // navigation showed.
  for (const key of [
    'view_checklists', 'view_tasks', 'view_own_payslips', 'view_own_variable_pay',
    'view_documents', 'view_operations', 'view_assets', 'view_maintenance',
    'view_maintenance_pocs', 'view_compliance', 'view_calendar', 'view_sales',
    'view_ceo_dashboard', 'view_marketing', 'view_customers', 'view_customer_history',
    'view_reviews', 'manage_feedback', 'record_feedback', 'view_finance',
  ]) {
    assert.equal(PRESETS.employee.perms[key], true, `the employee preset lost ${key}`);
  }
  // A super admin holds everything.
  for (const key of Object.keys(PERMISSIONS)) {
    assert.equal(PRESETS.super_admin.perms[key], true, `the super admin preset lost ${key}`);
  }
  // The presets hold nothing that is not a feature of the site.
  for (const preset of Object.values(PRESETS)) {
    for (const key of Object.keys(preset.perms)) {
      assert.ok(PERMISSIONS[key], `${key} is not a feature of this site`);
    }
  }
  return true;
});

// ---- the real books ---------------------------------------------------------

const { data: profiles } = await service
  .from('profiles').select('id').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email = (userPage?.users || []).find(u => u.id === profiles?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!email) { console.error('No account to sign in as.'); process.exit(2); }

const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
const host = new URL(APP).hostname;
const cookie = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token=${raw}`;
const authHeaders = { Authorization: `Bearer ${minted.session.access_token}`, Cookie: cookie };

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.addCookies([{
    name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
    value: raw, domain: host, path: '/', httpOnly: false, sameSite: 'Lax',
  }]);
  const page = await ctx.newPage();

  await check('the settings are read through the route', async () => {
    const res = await fetch(`${APP}/api/quote-settings`, { headers: authHeaders });
    assert.equal(res.status, 200, 'the settings could not be read');
    const { settings } = await res.json();
    assert.ok(settings, 'the route answered with nothing');
    assert.ok(settings.sellerName, 'the billing name is not there');
    assert.ok(settings.address?.length, 'the billing address is not there');
    assert.ok(settings.bankName, 'the bank is not there');
    assert.ok(settings.defaultTerms, 'the default terms are not there');
    assert.ok(settings.contactEmail, 'the contact details are not there');
    return true;
  });

  await check('the settings are refused to nobody signed in', async () => {
    // The login gate answers first: a stranger is sent to the sign-in page,
    // so the route is never reached.
    const res = await fetch(`${APP}/api/quote-settings`, { redirect: 'manual' });
    assert.ok(
      res.status === 401 || res.status === 307,
      `the settings were answered to a stranger: ${res.status}`,
    );
    return true;
  });

  await check('a change to the settings reaches the printed sheet, and can be put back', async () => {
    // **What is there now, read from the books.** The route is read too, but
    // the books are the truth — a run that dies half way must still be able
    // to put back what it found.
    const { data: row } = await service.from('quote_settings').select('*').eq('id', 1).maybeSingle();
    assert.ok(row, 'there are no settings to change');
    const original = {
      sellerName: row.seller_name,
      bandName: row.band_name,
      address: row.address,
      gstin: row.gstin,
      bankName: row.bank_name,
      bankAccount: row.bank_account,
      bankIfsc: row.bank_ifsc,
      contactEmail: row.contact_email,
      contactPhone: row.contact_phone,
      contactAddress: row.contact_address,
      defaultTerms: row.default_terms,
    };

    const MARKER = 'ZZ Access test rig';
    const changed = {
      ...original,
      address: [...original.address, `${MARKER} line`],
      contactPhone: '+91-9000000000',
    };

    try {
      const put = await fetch(`${APP}/api/quote-settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ settings: changed }),
      });
      assert.equal(put.status, 200, 'the change was refused');

      // And it is on the sheet.
      const { data: quotes } = await service
        .from('quotes').select('id').eq('quote_number', 'PI/ATL-053/Dec26').limit(1);
      assert.ok(quotes?.length, 'there is no quote to print');

      await page.goto(`${APP}/quotes/${quotes[0].id}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=Proforma Invoice', { timeout: 30000 });
      const body = await page.locator('.quote-page').innerText();
      assert.ok(body.includes(MARKER), 'the change did not reach the sheet');
      assert.ok(body.includes('+91-9000000000'), 'the new contact number did not reach the sheet');
    } finally {
      // Put it back, whatever happened.
      await fetch(`${APP}/api/quote-settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ settings: original }),
      });
    }

    // And the books say it is back — not the route, the books.
    const { data: after } = await service.from('quote_settings').select('*').eq('id', 1).maybeSingle();
    assert.deepEqual(after.address, original.address, 'the address was not put back');
    assert.equal(after.contact_phone, original.contactPhone, 'the contact number was not put back');
    assert.equal(after.bank_account, original.bankAccount, 'the bank details were not put back');
    return true;
  });

  await check('the navigation offers only what the person may open', async () => {
    // A super admin may open everything, so every module's links are there.
    await page.goto(`${APP}/quotes`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    const nav = await page.locator('nav').innerText();
    assert.ok(nav.includes('Quotes'), 'the quote book is not in the menu');
    return true;
  });
} finally {
  await browser.close();
}

console.log(`\n${passed} check(s) passed`);
if (process.exitCode) console.log('\nSome checks failed.');
