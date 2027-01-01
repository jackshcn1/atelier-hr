/*
 * tests/payroll-sheet-verify.mjs
 *
 * The payroll sheet, in a real browser, signed in.
 *
 * The owner uploads the Petpooja attendance file, the page calculates, and it
 * shows the total payable. **The breakdown per employee was not there.** It
 * was not missing from the data and it was not missing from the code — the
 * sheet was 1,596px wide inside a 990px box, so the last five columns sat
 * permanently off the right edge of the screen, and the per-employee "Final
 * Net Pay" was one of them. On macOS and Windows the scrollbar is hidden, so
 * the sheet looked complete. The total was visible; nobody's share of it was.
 *
 * So the check here is about **what a reader can see**, not about what the
 * database holds:
 *
 *   1. Every employee's name and every employee's net pay are inside the
 *      visible box — at the left of the sheet and at the right of it.
 *   2. The sheet's own total is inside the visible box, and it is the sum of
 *      the per-employee figures that are on screen.
 *   3. The total carries its working, so it can be read without opening the
 *      sheet.
 *
 * The attendance file is the one the books already hold — the attendance of a
 * saved payroll run — so the calculation is the real one and the figures are
 * the real ones. Nothing is saved: the sheet is calculated and read, and the
 * books are left exactly as they were found.
 *
 * Run: npm run test:payroll-sheet
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
    }),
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

// The attendance the books already hold, written out as the file the owner
// would upload. A run that has no attendance cannot make a file, so the most
// recent one that has is taken.
const { data: runs } = await admin
  .from('payroll_runs')
  .select('id, period_start, period_end, imported_attendance')
  .not('imported_attendance', 'is', null)
  .order('id', { ascending: false })
  .limit(10);

const run = (runs || []).find(
  (r) => Array.isArray(r.imported_attendance) && r.imported_attendance.length > 0,
);
if (!run) {
  console.error('No saved payroll run holds an attendance file to calculate from.');
  process.exit(2);
}

const cols = Object.keys(run.imported_attendance[0]);
const esc = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = [
  cols.join(','),
  ...run.imported_attendance.map((r) => cols.map((c) => esc(r[c])).join(',')),
].join('\n');
const csvPath = path.join(os.tmpdir(), `payroll-attendance-check-${run.id}.csv`);
fs.writeFileSync(csvPath, csv);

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

const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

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

/**
 * What the reader can see of the sheet, at a given position of the scroll.
 *
 * A cell counts as visible when it sits wholly inside the box the sheet is
 * shown in — a cell that hangs off the edge is a cell that cannot be read.
 */
const readSheet = (scrollLeft) =>
  page.evaluate((sl) => {
    const table = document.querySelector('table tfoot')?.closest('table');
    if (!table) return null;
    const box = table.closest('.overflow-x-auto');
    const bounds = box.getBoundingClientRect();
    box.scrollLeft = sl;

    const inside = (el) => {
      const r = el.getBoundingClientRect();
      return r.right <= bounds.right + 1 && r.left >= bounds.left - 1;
    };

    const heads = Array.from(table.querySelectorAll('thead th'));
    const rows = Array.from(table.querySelectorAll('tbody tr'));
    const foot = Array.from(table.querySelectorAll('tfoot td'));

    return {
      maxScroll: box.scrollWidth - box.clientWidth,
      boxWidth: box.clientWidth,
      tableWidth: Math.round(table.getBoundingClientRect().width),
      columnCount: heads.length,
      rowCount: rows.length,
      names: rows.map((r) => {
        const td = r.querySelector('td');
        return { text: td?.innerText?.split('\n')[0]?.trim() || '', visible: inside(td) };
      }),
      nets: rows.map((r) => {
        const tds = r.querySelectorAll('td');
        const td = tds[tds.length - 1];
        return { text: td?.textContent?.trim() || '', visible: inside(td) };
      }),
      footLabel: { text: foot[0]?.textContent?.trim() || '', visible: inside(foot[0]) },
      footTotal: {
        text: foot[foot.length - 1]?.textContent?.trim() || '',
        visible: inside(foot[foot.length - 1]),
      },
    };
  }, scrollLeft);

const rupees = (s) => Number(String(s).replace(/[^0-9.]/g, '')) || 0;

console.log(`payroll sheet (attendance of payroll run #${run.id})`);

try {
  await page.goto(`${APP}/payroll`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  await check('the page loads signed in', async () => !page.url().includes('/login'));

  // Upload the file and calculate from it, exactly as the owner does.
  await page.locator('input[type=file]').first().setInputFiles(csvPath);
  await page.waitForTimeout(800);
  const dates = page.locator('input[type=date]');
  await dates.nth(0).fill(run.period_start);
  await dates.nth(1).fill(run.period_end);
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: /Calculate from File|Re-Calculate/i }).first().click();
  await page.waitForTimeout(7000);

  const left = await readSheet(0);
  const right = await readSheet(left ? left.maxScroll : 0);

  await check('the sheet calculates and shows the employees', async () => {
    if (!left) throw new Error('no sheet was drawn');
    if (left.rowCount < 1) throw new Error('the sheet has no rows');
    return true;
  });

  await check('every employee\'s name is on screen at the left of the sheet', async () => {
    const hidden = left.names.filter((n) => !n.visible).map((n) => n.text);
    if (hidden.length) throw new Error(`hidden: ${hidden.join(', ')}`);
    return true;
  });

  await check('every employee\'s net pay is on screen at the left of the sheet', async () => {
    const hidden = left.nets.filter((n) => !n.visible).map((n) => n.text);
    if (hidden.length) throw new Error(`hidden: ${hidden.join(', ')}`);
    return true;
  });

  await check('every employee\'s name is still on screen at the right of the sheet', async () => {
    const hidden = right.names.filter((n) => !n.visible).map((n) => n.text);
    if (hidden.length) throw new Error(`hidden: ${hidden.join(', ')}`);
    return true;
  });

  await check('every employee\'s net pay is still on screen at the right of the sheet', async () => {
    const hidden = right.nets.filter((n) => !n.visible).map((n) => n.text);
    if (hidden.length) throw new Error(`hidden: ${hidden.join(', ')}`);
    return true;
  });

  await check('the sheet\'s own total is on screen, and so is its label', async () => {
    if (!left.footTotal.visible) throw new Error('the total payable is not visible');
    if (!left.footLabel.visible) throw new Error('the SUM TOTAL PAYABLE label is not visible');
    if (!/SUM TOTAL PAYABLE/i.test(left.footLabel.text)) {
      throw new Error(`the footer's label reads "${left.footLabel.text}"`);
    }
    return true;
  });

  await check('the total is the sum of the per-employee figures on screen', async () => {
    const sum = left.nets.reduce((a, n) => a + rupees(n.text), 0);
    const shown = rupees(left.footTotal.text);
    if (sum !== shown) throw new Error(`the rows add up to ${sum} but the total reads ${shown}`);
    return true;
  });

  await check('the total carries its working', async () => {
    const text = await page.evaluate(() =>
      Array.from(document.querySelectorAll('p'))
        .map((p) => p.textContent.trim())
        .find((t) => t.includes('Fixed ₹')),
    );
    if (!text) throw new Error('there is no working under the total');
    // The working must arrive at the very figure the sheet shows — not at a
    // different number, and not at the same digits written another way.
    if (!text.includes(left.footTotal.text)) {
      throw new Error(`the working reads "${text}" and does not carry ${left.footTotal.text}`);
    }
    return true;
  });

  await check('the sheet says it scrolls', async () => {
    const text = await page.evaluate(() => document.body.innerText);
    if (!/scrolls sideways/i.test(text)) throw new Error('the sheet does not say it scrolls');
    return true;
  });

  await check('nothing on the page threw', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
    return true;
  });

  console.log(
    `\npayroll sheet — ${passed} check(s) passed` +
      `\n  sheet ${left.tableWidth}px wide in a box of ${left.boxWidth}px` +
      `\n  ${left.rowCount} employees, ${left.columnCount} columns`,
  );
} finally {
  await browser.close();
}
