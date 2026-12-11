/*
 * tests/logbook-verify.mjs
 *
 * The logbook: the record of the things that are **not** part of the daily
 * routine.
 *
 * The owner narrowed it on 11 Dec 2026: the checklists and the tasks are
 * repetitive and are tracked separately, so they are **not** in the logbook —
 * and neither are the feedback, the float or the day's trade. What is left is
 * the **written entry**, the **asset that came in**, and the **maintenance
 * that was completed** — and only the completion, not the job that was raised
 * or the estimate that was approved.
 *
 * So there are two kinds of check:
 *
 *   1. **The rules.** Which day a moment belongs to, the order of the lines,
 *      the figures, and the two times on an entry. Pure, so they can be
 *      checked without a database.
 *   2. **The real books.** An entry written through the real route comes back
 *      on the day, keeps what was written, shows both its times, and only an
 *      administrator can take it away. And the days the books are busy — a
 *      day of checklists, a day of maintenance moves — show **only** what the
 *      logbook is for.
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

/** The IST window of a day, in the words the database understands. */
function windowOf(day) {
  const win = istDayWindow(day);
  return { from: win.start.toISOString(), to: win.end.toISOString() };
}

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
    assets: [
      { id: 'KICH00001', name: 'Chiller', asset_number: 'KICH00001', brand: 'Voltas', created_at: '2026-12-11T04:00:00Z' },
    ],
    completions: [
      { id: 'log-1', job_id: 'MNT-000001', asset_name: 'Chiller', asset_serial: 'KICH00001', service_type: 'Repair', user_name: 'Rishab', timestamp: '2026-12-11T09:00:00Z' },
    ],
  });
  assert.equal(lines.length, 2, 'the day did not hold two lines');
  assert.deepEqual(lines.map(l => l.kind), ['asset', 'maintenance'], 'the lines are not in order');
  assert.equal(lines[0].title, 'Chiller', 'the asset lost its name');
  assert.equal(lines[0].detail.includes('Voltas'), true, 'the asset lost its details');
  assert.equal(lines[1].title, 'Maintenance completed — Chiller', 'the completion does not say what it was');
  assert.equal(lines[1].who, 'Rishab', 'the completion lost who did it');
  assert.equal(lines[1].href, '/operations/maintenance/MNT-000001', 'the completion does not lead to the job');
  return true;
});

await check('the recurring work is not in the logbook', () => {
  // **The owner's instruction (11 Dec 2026):** the checklists and the tasks are
  // repetitive and are tracked separately — so they are not read into the
  // logbook, and neither is anything else that happens every day.
  const lines = dayTimeline(DAY, {
    checklists: [{ id: 1, title: 'Opening', due_at: '2026-12-11T04:00:00Z', submitted_at: '2026-12-11T04:05:00Z', status: 'completed' }],
    tasks: [{ id: 7, title: 'Call the supplier', completed_at: '2026-12-11T09:00:00Z', status: 'completed' }],
    taskLogs: [{ id: 2, action: 'reopened', created_at: '2026-12-11T10:00:00Z' }],
    jobLogs: [{ id: 3, action: 'approved', timestamp: '2026-12-11T11:00:00Z' }],
    jobs: [{ id: 'MNT-000002', service_type: 'Repair', requested_at: '2026-12-11T12:30:00Z' }],
    feedback: [{ id: 4, bill_number: 'B-101', response_date: DAY }],
    petty: [{ id: 5, type: 'deposit', amount: 5000, date: DAY }],
    assetLogs: [{ id: 6, action: 'moved', created_at: '2026-12-11T12:00:00Z' }],
  });
  assert.equal(lines.length, 0, 'the recurring work came back into the logbook');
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

await check('the day’s figures are the logbook’s own counts', () => {
  const figures = dayFigures(DAY, {
    assets: [{ id: 'KICH00001', name: 'Chiller', created_at: '2026-12-11T04:00:00Z' }],
    completions: [
      { id: 'log-1', job_id: 'MNT-000001', asset_name: 'Chiller', timestamp: '2026-12-11T09:00:00Z' },
    ],
    entries: [{ id: 3, log_date: DAY, activity_at: '2026-12-11T03:00:00Z', entered_at: '2026-12-11T14:00:00Z', note: 'x' }],
  });
  assert.equal(figures.entriesWritten, 1, 'the entries written were not counted');
  assert.equal(figures.assetsIn, 1, 'the assets that came in were not counted');
  assert.equal(figures.maintenancesDone, 1, 'the maintenances done were not counted');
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
  assert.ok(ACTIVITY_TYPES.includes('Deep clean'), 'the list of kinds has no Deep clean in it');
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

await check('the day holds what the logbook is for', async () => {
  const read = await fetch(`${APP}/api/logbook?date=${DAY}`, { headers: boss.headers });
  const day = await read.json();
  assert.ok(read.ok, `the day could not be read: ${day.error || read.status}`);
  assert.ok(Array.isArray(day.timeline), 'the day has no lines');
  assert.ok(day.figures, 'the day has no figures');
  assert.ok(typeof day.figures.entriesWritten === 'number', 'the day has no count of the entries');
  assert.ok(typeof day.figures.assetsIn === 'number', 'the day has no count of the assets');
  assert.ok(typeof day.figures.maintenancesDone === 'number', 'the day has no count of the maintenances');
  return true;
});

await check('the recurring work is left out, even though it is on the books', async () => {
  // The day has checklist runs on the books — so a logbook that showed them
  // would show them here.
  const { from, to } = windowOf(DAY);
  const { data: runs } = await service
    .from('checklist_runs')
    .select('id, due_at')
    .gte('due_at', from).lt('due_at', to);
  assert.ok((runs || []).length > 0, 'the day has no checklist runs, so this proves nothing');

  const read = await fetch(`${APP}/api/logbook?date=${DAY}`, { headers: boss.headers });
  const day = await read.json();
  const kinds = new Set((day.timeline || []).map(l => l.kind));
  assert.equal(kinds.has('checklist'), false, 'a checklist came into the logbook');
  assert.equal(kinds.has('task'), false, 'a task came into the logbook');
  assert.equal(kinds.has('feedback'), false, 'a feedback answer came into the logbook');
  assert.equal(kinds.has('cash'), false, 'the float came into the logbook');
  return true;
});

await check('an asset that came in shows on the day it came in', async () => {
  // The two test chillers were added to the register on 14 Nov 2026.
  const { from, to } = windowOf('2026-11-14');
  const { data: onTheBooks } = await service
    .from('assets')
    .select('id, name')
    .gte('created_at', from).lt('created_at', to);
  assert.ok((onTheBooks || []).length > 0, 'no asset came in on that day, so this proves nothing');

  const read = await fetch(`${APP}/api/logbook?date=2026-11-14`, { headers: boss.headers });
  const day = await read.json();
  assert.ok(read.ok, `the day could not be read: ${day.error || read.status}`);

  const assets = (day.timeline || []).filter(l => l.kind === 'asset');
  assert.equal(assets.length, (onTheBooks || []).length, 'the assets that came in are not all on the day');
  assert.equal(day.figures.assetsIn, (onTheBooks || []).length, 'the count of the assets is wrong');
  assert.ok(assets.every(l => String(l.href || '').includes('/operations/assets/')), 'an asset line does not lead to the asset');
  return true;
});

await check('a maintenance shows only when it was completed', async () => {
  // The books hold a day of moves on job MNT-000001 and MNT-000002 — raised,
  // approved, estimated, assigned, stage changes — and **one** completion.
  const { from, to } = windowOf('2026-11-30');
  const { data: logs } = await service
    .from('maintenance_audit_logs')
    .select('id, action')
    .gte('timestamp', from).lt('timestamp', to);
  const completions = (logs || []).filter(l => l.action === 'completed');
  assert.ok((logs || []).length > 1, 'the day has only one move on it, so this proves nothing');
  assert.ok(completions.length > 0, 'nothing was completed that day, so this proves nothing');

  const read = await fetch(`${APP}/api/logbook?date=2026-11-30`, { headers: boss.headers });
  const day = await read.json();
  assert.ok(read.ok, `the day could not be read: ${day.error || read.status}`);

  const done = (day.timeline || []).filter(l => l.kind === 'maintenance');
  assert.equal(done.length, completions.length, 'the logbook does not show exactly the completions');
  assert.equal(done.length, 1, 'more than one completion showed');
  assert.ok(done[0].title.includes('Maintenance completed'), 'the line does not say what it was');
  assert.ok(done[0].detail.includes('KICH00001'), 'the line lost the asset it was done on');
  assert.equal(done[0].href, '/operations/maintenance/MNT-000001', 'the line does not lead to the job');

  // **And nothing else about that day came with it.** The owner was clear:
  // "don't need to record all updates in the maintenance page like quote
  // received, maintenance approved by admin etc".
  const words = (day.timeline || []).map(l => `${l.title || ''} ${l.detail || ''}`).join(' ');
  assert.equal(
    /stage changed|maintenance request approved|estimate (approved|rejected)|as the maintenance poc|job .* raised/i.test(words),
    false,
    'an intermediate update came into the logbook',
  );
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
