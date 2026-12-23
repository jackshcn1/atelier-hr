/*
 * tests/recruitment-pipeline-verify.mjs
 *
 * The position a candidate is against, and the shape of every candidate's
 * profile.
 *
 * Two things are checked, because both were broken:
 *
 *   1. **The tick boxes in the candidate form now do something.** They were
 *      read when a candidate was first created and then never read again, so
 *      on an edit they were shown and whatever was ticked was thrown away.
 *      A candidate added without a position could never be put into the
 *      pipeline at all — and the form said otherwise, which is worse than
 *      saying nothing.
 *
 *   2. **Every candidate's profile has the same shape.** A candidate against
 *      no position had a heading with nothing under it, so their profile
 *      looked like a different kind of page from everybody else's. Every
 *      section now says what is true, in the same words as the others.
 *
 * The test round-trips a candidate who is in the book but against no
 * position: it puts them against the position and takes them off again, and
 * the books are left exactly as they were found.
 *
 * Run: npm run test:recruitment-pipeline
 */

import assert from 'node:assert/strict';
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

// The super admin — the session the browser holds.
const { data: admins } = await admin.from('profiles').select('id').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email = (userPage?.users || []).find(u => u.id === admins?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!email) { console.error('No account to sign in as.'); process.exit(2); }

const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
const host = new URL(APP).hostname;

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

/** The positions a candidate is against. */
const mappingsFor = async (id) => {
  const { data } = await admin.from('candidate_job_mapping').select('id, job_listing_id, stage').eq('candidate_id', id);
  return data || [];
};

// A candidate who is in the book but against no position, and the one
// position there is to put them against.
//
// The candidate is found by reading the mappings first — asking for the
// active candidates and picking one of them would pick somebody who *is*
// against a position, which is the other half of this test.
const { data: allActive } = await admin
  .from('candidates')
  .select('id, serial, first_name')
  .eq('status', 'active')
  .limit(100);
const { data: allMappings } = await admin.from('candidate_job_mapping').select('candidate_id, job_listing_id, stage');
const { data: listings } = await admin
  .from('job_listings')
  .select('id, serial, designation, department, status')
  .eq('status', 'open')
  .limit(1);

const mappedIds = new Set((allMappings || []).map(m => m.candidate_id));
const candidate = (allActive || []).find(c => c.first_name && !mappedIds.has(c.id));
const listing = (listings || [])[0];
if (!candidate || !listing) {
  console.error('There is no candidate against no position, or no open position to try.');
  process.exit(2);
}

// And somebody who *is* against a position, for the other half of the test.
const mappedRow = (allMappings || []).find(m => m.job_listing_id === listing.id);
const mappedCandidate = mappedRow
  ? (allActive || []).find(c => c.id === mappedRow.candidate_id)
  : null;

console.log('recruitment pipeline');
console.log(`  (using ${candidate.serial} ${candidate.first_name} and ${listing.serial} ${listing.designation})`);

const before = await mappingsFor(candidate.id);

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  await ctx.addCookies([{
    name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
    value: raw, domain: host, path: '/', httpOnly: false, sameSite: 'Lax',
  }]);
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  // ---- the form's tick boxes ----------------------------------------------
  const openEdit = async () => {
    await page.goto(`${APP}/recruitment`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    const card = page.locator('div.panel', { hasText: candidate.serial })
      .filter({ hasText: 'View Details' }).first();
    await card.getByRole('button', { name: 'Edit' }).first().click();
    await page.waitForTimeout(900);
  };
  // The profile modal has to be shut before the next click — it covers the
  // page. The close button belongs to the modal, so it is found inside it.
  const closeModal = async () => {
    await page.locator('div.fixed.inset-0')
      .getByRole('button', { name: /close/i })
      .first()
      .click({ timeout: 10000 })
      .catch(() => {});
    await page.waitForTimeout(700);
  };
  // The candidate form is a modal too, and it is closed the same way.
  const closeForm = async () => {
    await page.locator('div.fixed.inset-0')
      .getByRole('button', { name: /cancel|✕/i })
      .first()
      .click({ timeout: 10000 })
      .catch(() => {});
    await page.waitForTimeout(700);
  };
  const theBox = () => page
    .locator('label', { hasText: 'Consider for Open Headcount' })
    .locator('xpath=..')
    .locator('label', { hasText: listing.designation })
    .first()
    .locator('input[type=checkbox]');
  const save = async () => {
    await page.getByRole('button', { name: /^save/i }).first().click()
      .catch(() => page.locator('button[type=submit]').first().click());
    await page.waitForTimeout(2200);
  };

  await openEdit();

  await check('the form shows the position it is about to put them against', async () => {
    assert.equal(await theBox().count(), 1, 'the position is not on the form');
    return true;
  });

  await check('a candidate against no position is shown unticked', async () => {
    // A candidate against no position is shown unticked — and says so.
    assert.equal(await theBox().isChecked(), false, 'a candidate against no position was shown as against one');
    return true;
  });

  await check('a candidate against no position can be put against one', async () => {
    await theBox().check();
    await save();
    const after = await mappingsFor(candidate.id);
    const row = after.find(m => m.job_listing_id === listing.id);
    if (!row) throw new Error('the position was ticked and never saved');
    return true;
  });

  await check('the books say so, and the stage is where a new one starts', async () => {
    const after = await mappingsFor(candidate.id);
    const row = after.find(m => m.job_listing_id === listing.id);
    assert.ok(row, 'the position is not on the books');
    assert.equal(row.stage, 'applied', `the stage is ${row.stage}`);
    return true;
  });

  await check('the form now shows the position ticked, because it is ticked', async () => {
    await openEdit();
    assert.equal(await theBox().isChecked(), true, 'the position was not shown as ticked');
    return true;
  });

  await check('a candidate already against a position is shown ticked, and keeps it', async () => {
    if (!mappedCandidate) throw new Error('there is no candidate against a position to look at');
    await page.goto(`${APP}/recruitment`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    const card = page.locator('div.panel', { hasText: mappedCandidate.serial })
      .filter({ hasText: 'View Details' }).first();
    await card.getByRole('button', { name: 'Edit' }).first().click();
    await page.waitForTimeout(900);
    const box = page.locator('label', { hasText: 'Consider for Open Headcount' })
      .locator('xpath=..')
      .locator('label', { hasText: listing.designation })
      .first()
      .locator('input[type=checkbox]');
    assert.equal(await box.isChecked(), true, 'a position they are against was shown unticked');
    // Saving must not take the position off.
    await save();
    const after = await mappingsFor(mappedCandidate.id);
    assert.ok(
      after.find(m => m.job_listing_id === listing.id),
      'saving the form took the position off a candidate who is against it',
    );
    return true;
  });

  await check('and a candidate can be taken off a position again', async () => {
    await openEdit();
    await theBox().uncheck();
    await save();
    const after = await mappingsFor(candidate.id);
    if (after.find(m => m.job_listing_id === listing.id)) {
      throw new Error('the position was unticked and is still on the books');
    }
    return true;
  });

  await check('the books are as they were found', async () => {
    const after = await mappingsFor(candidate.id);
    assert.equal(after.length, before.length, `the candidate is against ${after.length} positions and was against ${before.length}`);
    return true;
  });

  // ---- every profile has the same shape ------------------------------------
  await page.goto(`${APP}/recruitment`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  await check('the card of a candidate against no position says so', async () => {
    const card = page.locator('div.panel', { hasText: candidate.serial })
      .filter({ hasText: 'View Details' }).first();
    const chips = await card.locator('.mt-3.flex.flex-wrap').first().innerText();
    assert.ok(chips.includes('Not against a position'), `the card says "${chips.replace(/\n+/g, ' ')}"`);
    return true;
  });

  await check('the card of a candidate against a position says that too', async () => {
    if (!mappedCandidate) throw new Error('there is no candidate against a position to look at');
    const card = page.locator('div.panel', { hasText: mappedCandidate.serial })
      .filter({ hasText: 'View Details' }).first();
    const chips = await card.locator('.mt-3.flex.flex-wrap').first().innerText();
    assert.ok(!chips.includes('Not against a position'), `the card says "${chips.replace(/\n+/g, ' ')}"`);
    assert.ok(chips.trim().length > 0, 'the card says nothing about the position');
    return true;
  });

  await check('the profile of a candidate against no position says so, and has the same sections', async () => {
    const card = page.locator('div.panel', { hasText: candidate.serial })
      .filter({ hasText: 'View Details' }).first();
    await card.locator('span', { hasText: 'View Details' }).first().click();
    await page.waitForTimeout(900);
    const modal = await page.evaluate(() => {
      const dlg = document.querySelector('div.fixed.inset-0 > div');
      if (!dlg) return null;
      return {
        headings: Array.from(dlg.querySelectorAll('h3')).map(h => h.textContent.trim()),
        text: dlg.innerText,
      };
    });
    assert.ok(modal, 'the profile did not open');
    assert.deepEqual(
      modal.headings,
      ['Mapped Headcount Positions', 'Interview Evaluations', 'Salary Offers & Negotiation Audit Trail'],
      'the profile does not carry the same three sections',
    );
    assert.ok(
      modal.text.includes('Not against any position yet.'),
      'the profile did not say that the candidate is against no position',
    );
    await closeModal();
    await page.waitForTimeout(500);
    return true;
  });

  await check('the profile of a candidate against a position carries the same three sections', async () => {
    if (!mappedCandidate) throw new Error('there is no candidate against a position to look at');
    const card = page.locator('div.panel', { hasText: mappedCandidate.serial })
      .filter({ hasText: 'View Details' }).first();
    await card.locator('span', { hasText: 'View Details' }).first().click();
    await page.waitForTimeout(900);
    const headings = await page.evaluate(() => {
      const dlg = document.querySelector('div.fixed.inset-0 > div');
      return dlg ? Array.from(dlg.querySelectorAll('h3')).map(h => h.textContent.trim()) : null;
    });
    assert.deepEqual(
      headings,
      ['Mapped Headcount Positions', 'Interview Evaluations', 'Salary Offers & Negotiation Audit Trail'],
      'the profile does not carry the same three sections',
    );
    await closeModal();
    return true;
  });

  await check('the page had no errors of its own', async () => {
    assert.deepEqual(pageErrors, [], 'the page threw');
    return true;
  });
} finally {
  // The books are put back whatever happened, so a run that dies halfway
  // does not leave a candidate in a position they were not put in.
  const now = await mappingsFor(candidate.id);
  const wantedIds = new Set(before.map(m => m.job_listing_id));
  const extra = now.filter(m => !wantedIds.has(m.job_listing_id));
  if (extra.length) {
    await admin.from('candidate_job_mapping').delete().in('id', extra.map(m => m.id));
    console.log('  (a position this run put on was taken off again)');
  }
  for (const row of before) {
    if (!now.find(m => m.job_listing_id === row.job_listing_id)) {
      await admin.from('candidate_job_mapping').insert({
        candidate_id: candidate.id,
        job_listing_id: row.job_listing_id,
        stage: row.stage,
      });
      console.log('  (a position this run took off was put back)');
    }
  }
  await browser.close();
}

console.log(`\n${passed} check(s) passed`);
