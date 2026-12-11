/*
 * tests/logbook-verify.mjs
 *
 * The logbook: the record of a day.
 *
 * The logbook is **a reading of the day**, not a second place where the day is
 * written down — the books already record most of it. What is new is the
 * **written entry**: what happened, who was involved, a note, a comment, a
 * photograph of the day's paper.
 *
 * So there are two kinds of check:
 *
 *   1. **The rules.** Which day a moment belongs to, the order of the lines,
 *      the figures, and the two times on an entry. Pure, so they can be
 *      checked without a database.
 *   2. **The real books.** An entry written through the real route comes back
 *      on the day, keeps what was written, shows both its times, and only an
 *      administrator can take it away.
 *
 * It raises its own entries and takes them away afterwards, including
 * anything a previous run left behind.
 *
 * Run: npm run test:logbook
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

import {
  ACTIVITY_TYPES,
  LOGBOOK_KINDS,
  clockInIST,
  dayFigures,
  dayLabel,
  dayTimeline,
  istDayWindow,
  onDay,
  rupees,
  whoWasInvolved,
  withinDay,
} from '../lib/logbook.js';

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

/**
 * The client that does the table work.
 *
 * **A client that has signed somebody in stops being the service client.**
 * `auth.verifyOtp()` logs that user in, and every request the client makes
 * afterwards goes out with *their* token — so the row-level rules start
 * applying to it, and a delete the administrator's key should have allowed
 * is quietly refused. So the sign-in has its own client, and the books are
 * read and written with this one.
 */
const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// The marker on everything this run leaves behind. It is in the entry's own
// text, so the next run can find it without remembering an id.
const MARKER = 'ZZ Logbook test entry';

// A day with something on it, so the rules have something to bite on.
const DAY = '2026-12-11';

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

console.log('the logbook’s rules');

await check('the day is the outlet’s day — midnight to midnight in IST', () => {
  const win = istDayWindow(DAY);
  assert.ok(win, 'the day was refused');
  // Midnight in IST is half past six in the evening the day before, UTC.
  assert.equal(win.start.toISOString(), '2026-12-10T18:30:00.000Z');
  assert.equal(win.end.toISOString(), '2026-12-11T18:30:00.000Z');
  return true;
});

await check('a day that is not a day is refused', () => {
  assert.equal(istDayWindow('11/12/2026'), null, 'a date written the local way was accepted');
  assert.equal(istDayWindow('2026-13-01'), null, 'a month that does not exist was accepted');
  assert.equal(istDayWindow('2026-02-31'), null, 'the 31st of February was accepted');
  assert.equal(istDayWindow(''), null, 'nothing at all was accepted');
  assert.equal(istDayWindow('2026-12-11; drop table'), null, 'a fragment of typing was accepted');
  return true;
});

await check('a moment belongs to the day it happened on', () => {
  const win = istDayWindow(DAY);
  assert.equal(withinDay('2026-12-11T06:00:00Z', win), true, 'the morning was left out');
  assert.equal(withinDay('2026-12-11T18:29:59Z', win), true, 'the last minute of the day was left out');
  assert.equal(withinDay('2026-12-11T18:30:00Z', win), false, 'the next day’s midnight was taken');
  assert.equal(withinDay('2026-12-10T18:29:59Z', win), false, 'the previous evening was taken');
  assert.equal(withinDay(null, win), false, 'nothing at all was taken');
  return true;
});

await check('a date with no time is compared as a day', () => {
  assert.equal(onDay('2026-12-11', DAY), true);
  assert.equal(onDay('2026-12-10', DAY), false);
  assert.equal(onDay(null, DAY), false);
  return true;
});

await check('the day reads in the order it happened', () => {
  const lines = dayTimeline(DAY, {
    checklists: [
      { id: 1, title: 'Opening', due_at: '2026-12-11T04:00:00Z', submitted_at: '2026-12-11T04:05:00Z', status: 'completed', submitted_by_name: 'Amol' },
    ],
    tasks: [
      { id: 7, title: 'Call the supplier', completed_at: '2026-12-11T09:00:00Z', status: 'completed', completed_by_name: 'Rishab' },
    ],
    jobs: [
      { id: 'MNT-000001', service_type: 'Repair', requested_at: '2026-12-11T10:00:00Z', asset_serial: 'CH00001', status: 'completed', requested_by: 'Rishab' },
    ],
  });
  assert.equal(lines.length, 3, 'the day did not hold three lines');
  assert.deepEqual(lines.map(l => l.kind), ['checklist', 'task', 'maintenance'], 'the lines are not in order');
  assert.equal(lines[0].who, 'Amol', 'the checklist lost who did it');
  assert.equal(lines[1].who, 'Rishab', 'the task lost who did it');
  return true;
});

await check('a written entry sits at the time of the activity, and carries the time it was typed', () => {
  const [line] = dayTimeline(DAY, {
    entries: [{
      id: 3,
      log_date: DAY,
      activity_at: '2026-12-11T03:00:00Z',
      entered_at: '2026-12-11T14:00:00Z',
      activity_type: 'Incident',
      note: 'The chiller tripped',
      logged_by_name: 'Amol',
    }],
  });
  assert.equal(line.at.toISOString(), '2026-12-11T03:00:00.000Z', 'the entry is not at the time of the activity');
  assert.equal(line.enteredAt.toISOString(), '2026-12-11T14:00:00.000Z', 'the time it was typed is missing');
  assert.equal(line.written, true, 'a written entry is not marked as one');
  assert.equal(line.kind, 'entry', 'the written entry is not its own kind');
  assert.equal(clockInIST(line.at), '08:30', 'the clock is not the outlet’s clock');
  assert.equal(clockInIST(line.enteredAt), '19:30', 'the clock is not the outlet’s clock');
  return true;
});

await check('an answer with a date and no time goes to the end of the day', () => {
  const [line] = dayTimeline(DAY, {
    feedback: [{ id: 1, bill_number: 'B-101', waiter: 'Anoop', comment: 'Cold food', entered_by: 'Anoop', response_date: DAY }],
  });
  const win = istDayWindow(DAY);
  assert.equal(line.at.getTime(), win.end.getTime(), 'the answer was given a time of its own');
  assert.equal(line.detail.includes('Cold food'), true, 'the answer lost its words');
  return true;
});

await check('the day’s figures are counted, and the cash is added up', () => {
  const figures = dayFigures(DAY, {
    checklists: [{ id: 1, title: 'Opening', due_at: '2026-12-11T04:00:00Z', submitted_at: '2026-12-11T04:05:00Z', status: 'completed' }],
    tasks: [{ id: 7, title: 'Call the supplier', completed_at: '2026-12-11T09:00:00Z', status: 'completed' }],
    petty: [{ id: 1, type: 'deposit', amount: 5000, date: DAY }, { id: 2, type: 'expense', amount: 1200, date: DAY }],
    entries: [{ id: 3, log_date: DAY, activity_at: '2026-12-11T03:00:00Z', entered_at: '2026-12-11T14:00:00Z', note: 'x' }],
  }, { count: 214, gross: 421000 });
  assert.equal(figures.orders, 214, 'the day’s orders were lost');
  assert.equal(figures.sales, 421000, 'the day’s sales were lost');
  assert.equal(figures.checksDone, 1, 'the checks done were not counted');
  assert.equal(figures.tasksClosed, 1, 'the tasks closed were not counted');
  assert.equal(figures.entriesWritten, 1, 'the entries written were not counted');
  assert.equal(figures.cashNet, 3800, 'the cash was not added up');
  assert.equal(rupees(421000), '₹4,21,000.00', 'the money is not written the way the app writes it');
  return true;
});

await check('the people who were part of the day are counted, most first', () => {
  const people = whoWasInvolved([
    { who: 'Amol' }, { who: 'Rishab' }, { who: 'Amol' }, { who: '' }, { who: 'Rishab' },
  ]);
  assert.deepEqual(people.map(p => p.name), ['Amol', 'Rishab']);
  assert.equal(people[0].count, 2);
  return true;
});

await check('every kind of line has a name and a face', () => {
  for (const kind of Object.keys(LOGBOOK_KINDS)) {
    assert.ok(LOGBOOK_KINDS[kind].label, `${kind} has no name`);
    assert.ok(LOGBOOK_KINDS[kind].tone, `${kind} has no face`);
  }
  assert.ok(ACTIVITY_TYPES.includes('Incident'), 'the list of kinds has no Incident in it');
  assert.equal(dayLabel(DAY), '11 Dec 2026', 'the day is not said the way a person says it');
  return true;
});

// ---------------------------------------------------------------------------
// The real books
// ---------------------------------------------------------------------------

console.log('\nthe logbook, against the real books');

/** A session for an account, with the cookie as well as the bearer token. */
async function sessionFor(email) {
  const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
  const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
  const cookie = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token=${raw}`;
  return {
    accessToken: minted.session.access_token,
    raw,
    headers: { Authorization: `Bearer ${minted.session.access_token}`, Cookie: cookie },
  };
}

/**
 * The two accounts to sign in as: the administrator, and one of the
 * employees.
 *
 * The **auth admin API** needs the service key, and it is the only thing
 * `admin` is used for. The books are read and written with `service`.
 */
const { data: profiles } = await service
  .from('profiles').select('id, email, role, is_super_admin').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const adminEmail = (userPage?.users || []).find(u => u.id === profiles?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!adminEmail) { console.error('No account to sign in as.'); process.exit(2); }

const { data: employeeProfile } = await service
  .from('profiles').select('id, email, role').eq('role', 'employee').eq('access_status', 'active').limit(1);
const employeeEmail = employeeProfile?.[0]?.email;
if (!employeeEmail) { console.error('No employee account to sign in as.'); process.exit(2); }

const boss = await sessionFor(adminEmail);
const worker = await sessionFor(employeeEmail);

/** Take the entries this run raised away again. */
async function sweep() {
  const { data: strays } = await service
    .from('logbook_entries')
    .select('id')
    .like('note', `%${MARKER}%`);
  for (const entry of strays || []) {
    await service.from('logbook_entries').delete().eq('id', entry.id);
  }
  return (strays || []).length;
}

const swept = await sweep();

/** Write an entry down, through the real route. */
async function writeEntry(headers, extra = {}) {
  const res = await fetch(`${APP}/api/logbook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      log_date: DAY,
      activity_type: 'Incident',
      note: `${MARKER} — the chiller tripped at eleven`,
      comments: `${MARKER} — the freezer was off for forty minutes`,
      poc_name: 'Vinu',
      poc_contact: '9999999999',
      activity_at: '2026-12-11T05:30:00Z',
      ...extra,
    }),
  });
  return { res, body: await res.json().catch(() => ({})) };
}

let entryId = null;

await check('an entry written down comes back on the day', async () => {
  const { res, body } = await writeEntry(boss.headers);
  assert.ok(res.ok, `the entry was refused: ${body.error || res.status}`);
  entryId = body.id;
  assert.ok(entryId, 'the entry was written without an id');

  const read = await fetch(`${APP}/api/logbook?date=${DAY}`, { headers: boss.headers });
  const day = await read.json();
  assert.ok(read.ok, `the day could not be read: ${day.error || read.status}`);

  const entry = (day.entries || []).find(e => e.id === entryId);
  assert.ok(entry, 'the entry is not on the day it was written under');
  assert.equal(entry.activity_type, 'Incident');
  assert.equal(entry.note, `${MARKER} — the chiller tripped at eleven`);
  return true;
});

await check('the entry keeps the POC’s name and number as they were written', async () => {
  const read = await fetch(`${APP}/api/logbook?date=${DAY}`, { headers: boss.headers });
  const day = await read.json();
  const entry = (day.entries || []).find(e => e.id === entryId);
  assert.ok(entry, 'the entry is not on the day');
  assert.equal(entry.poc_name, 'Vinu', 'the name of the POC was not kept');
  assert.equal(entry.poc_contact, '9999999999', 'the number of the POC was not kept');
  return true;
});

await check('the entry says when it happened and when it was written down', async () => {
  const read = await fetch(`${APP}/api/logbook?date=${DAY}`, { headers: boss.headers });
  const day = await read.json();
  const entry = (day.entries || []).find(e => e.id === entryId);
  assert.ok(entry, 'the entry is not on the day');

  // It happened at 11:00 in the morning, and it was written down later.
  assert.equal(entry.activity_at.slice(0, 16), '2026-12-11T05:30', 'the time it happened was not kept');
  assert.ok(entry.entered_at, 'the time it was typed is missing');
  assert.notEqual(entry.entered_at.slice(0, 16), entry.activity_at.slice(0, 16), 'the two times are the same');

  const line = (day.timeline || []).find(l => l.id === `entry:${entryId}`);
  assert.ok(line, 'the entry is not in the day’s lines');
  // The line sits at the time of the activity, and carries the time it was
  // typed down as well. Over the wire a moment is text, so it is read as one.
  assert.equal(new Date(line.at).toISOString(), '2026-12-11T05:30:00.000Z', 'the line is not at the time of the activity');
  assert.ok(line.enteredAt, 'the line does not carry the time it was typed');
  assert.equal(new Date(line.enteredAt).toISOString(), new Date(entry.entered_at).toISOString(), 'the two times are not the same time');
  return true;
});

await check('the day shows what the books already record', async () => {
  const read = await fetch(`${APP}/api/logbook?date=${DAY}`, { headers: boss.headers });
  const day = await read.json();
  assert.ok(read.ok, `the day could not be read: ${day.error || read.status}`);
  assert.ok(Array.isArray(day.timeline), 'the day has no lines');
  assert.ok(day.figures, 'the day has no figures');
  assert.ok(typeof day.figures.orders === 'number', 'the day has no order count');
  assert.ok(typeof day.figures.sales === 'number', 'the day has no sales figure');
  return true;
});

await check('an employee may write an entry down', async () => {
  const { res, body } = await writeEntry(worker.headers);
  assert.ok(res.ok, `the employee was refused: ${body.error || res.status}`);
  if (body.id) await service.from('logbook_entries').delete().eq('id', body.id);
  return true;
});

await check('an employee may not take an entry away', async () => {
  const res = await fetch(`${APP}/api/logbook?id=${entryId}`, { method: 'DELETE', headers: worker.headers });
  assert.ok(!res.ok, 'the employee was allowed to take the entry away');

  const read = await fetch(`${APP}/api/logbook?date=${DAY}`, { headers: boss.headers });
  const day = await read.json();
  assert.ok((day.entries || []).some(e => e.id === entryId), 'the entry was taken away all the same');
  return true;
});

await check('an administrator may take an entry away', async () => {
  const res = await fetch(`${APP}/api/logbook?id=${entryId}`, { method: 'DELETE', headers: boss.headers });
  assert.ok(res.ok, `the administrator was refused: ${res.status}`);
  entryId = null;

  const read = await fetch(`${APP}/api/logbook?date=${DAY}`, { headers: boss.headers });
  const day = await read.json();
  assert.ok(!(day.entries || []).some(e => e.id === entryId), 'the entry is still there');
  return true;
});

await check('the logbook is in the Operations menu and in the toolbox', async () => {
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await ctx.addCookies([{
      name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
      value: boss.raw, domain: new URL(APP).hostname, path: '/', httpOnly: false, sameSite: 'Lax',
    }]);
    const page = await ctx.newPage();

    await page.goto(`${APP}/operations/logbook`, { waitUntil: 'networkidle' });
    const body = await page.locator('body').innerText();
    // The headings are shown in capitals by the style, so the words are
    // looked for whatever way they are written.
    const words = text => text.toLowerCase();
    assert.ok(words(body).includes('logbook'), 'the page is not the logbook');
    assert.ok(words(body).includes('write down an activity'), 'the page has no form to write on');
    assert.ok(body.includes('← Tools'), 'the page does not go back to the toolbox');

    await page.goto(`${APP}/operations`, { waitUntil: 'networkidle' });
    const landing = await page.locator('body').innerText();
    assert.ok(words(landing).includes('logbook'), 'the Operations page does not offer the logbook');

    await page.goto(`${APP}/tools`, { waitUntil: 'networkidle' });
    const toolbox = await page.locator('body').innerText();
    assert.ok(words(toolbox).includes('logbook'), 'the toolbox does not offer the logbook');

    // **A day's logbook can be named in the address**, so it can be sent to
    // somebody or kept as a link — which is what a record is for.
    await page.goto(`${APP}/operations/logbook?date=${DAY}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    const named = await page.locator('body').innerText();
    assert.ok(named.includes('11 Dec 2026'), 'the day named in the address was not the day shown');
    return true;
  } finally {
    await browser.close();
  }
});

// ---------------------------------------------------------------------------
// Clean up
// ---------------------------------------------------------------------------

const removed = await sweep();
console.log(`\n(removed ${removed + swept} test entr${removed + swept === 1 ? 'y' : 'ies'})`);

console.log(`\n${passed} check(s) passed`);
