/*
 * tests/bills-page-verify.mjs
 *
 * The Bills page in a real browser, signed in.
 *
 * It pins down the thing that matters most on a money page: **a figure that
 * is unknown must never look like a figure.**
 *
 * When the bills could not be loaded, the page drew its four cards at ₹0 —
 * a number a reader would believe, and a lie, because nothing had been read
 * at all. The page now says the bills could not be loaded, offers to try
 * again, and shows **no figure at all** until the bills arrive.
 *
 * It also proves the page still works when the bills do arrive — the cards
 * carry real figures, and a card opens the list behind it.
 *
 * Run: npm run test:bills-page
 */

import fs from 'node:fs';
import { chromium } from 'playwright';

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
    .map((l) => {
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
const { data: profiles } = await admin
  .from('profiles')
  .select('id, is_super_admin')
  .eq('is_super_admin', true)
  .limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email =
  (userPage?.users || []).find((u) => u.id === profiles?.[0]?.id)?.email ||
  (userPage?.users || [])[0]?.email;
if (!email) {
  console.error('No account to sign in as.');
  process.exit(2);
}

const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const { data: minted } = await admin.auth.verifyOtp({
  token_hash: link.properties.hashed_token,
  type: 'magiclink',
});
const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
const host = new URL(APP).hostname;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx.addCookies([
  {
    name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
    value: raw,
    domain: host,
    path: '/',
    httpOnly: false,
    sameSite: 'Lax',
  },
]);
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('  PAGE ERROR:', e.message));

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

// The four cards are the only buttons that carry `aria-pressed` — the chips
// below them do not — so they can be picked out without a test hook in the
// page itself.
const card = (label) =>
  page.locator('button[aria-pressed]').filter({ hasText: label }).first();

console.log('bills page');

try {
  // ---- the page as it is ----------------------------------------------------
  await page.goto(`${APP}/finance/bills`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  await check('the page loads signed in', async () => !page.url().includes('/login'));

  await check('the four cards are there', async () =>
    (await page.locator('button[aria-pressed]').count()) === 4);

  await check('the cards carry real figures, not zeros', async () => {
    for (const label of ['Still owed', 'Already paid', 'Debit notes']) {
      const text = await card(label).innerText();
      if (text.includes('₹0')) throw new Error(`the ${label} card reads ₹0`);
    }
    return true;
  });

  await check('the list of bills is there', async () =>
    (await page.locator('text=Not paid yet').count()) > 0);

  // ---- the bills do not arrive ----------------------------------------------
  // The API is broken for a moment. The page must say so, and must not show a
  // figure of any kind.
  await page.route('**/api/finance/expenses', (route) => route.abort());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);

  await check('the page says the bills could not be loaded', async () =>
    (await page.locator('text=The bills could not be loaded').count()) > 0);

  await check('no card is drawn at all', async () =>
    (await page.locator('button[aria-pressed]').count()) === 0);

  await check('no figure is shown anywhere — not even a zero', async () => {
    const body = await page.innerText('body');
    if (body.includes('₹0')) throw new Error('the page is showing ₹0');
    return true;
  });

  await check('the page offers to try again', async () =>
    (await page.locator('button:has-text("Try again")').count()) > 0);

  // ---- and then they do -----------------------------------------------------
  await page.unroute('**/api/finance/expenses');
  // The page may be retrying on its own at this moment, which leaves the
  // button disabled — so wait for one that can be pressed.
  const retry = page.locator('button:has-text("Try again"):not([disabled])').first();
  if (await retry.count()) {
    await retry.click({ timeout: 10000 }).catch(() => {});
  }
  // Either the button brought the bills back, or the page's own retry did.
  await page.waitForSelector('button[aria-pressed]', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(500);

  await check('the cards come back when the bills do', async () =>
    (await page.locator('button[aria-pressed]').count()) === 4);

  await check('the figures are the real ones', async () => {
    const text = await card('Still owed').innerText();
    if (!text.includes('₹')) throw new Error('the still owed card has no figure');
    if (text.includes('₹0')) throw new Error('the still owed card reads ₹0');
    return true;
  });

  await check('a card opens the list behind it', async () => {
    await card('Suppliers owed').click();
    await page.waitForTimeout(1200);
    const body = await page.innerText('body');
    if (!body.includes('the ones with a bill still open')) {
      throw new Error('the list behind the card did not open');
    }
    return true;
  });
} finally {
  await browser.close();
  // Leave nothing behind: the session minted for this run is revoked.
  const { error } = await admin.auth.admin.signOut(minted.session.access_token);
  console.log(`session revoked${error ? ` (${error.message})` : ''}`);
}

console.log(`\n${passed} check(s) passed`);
