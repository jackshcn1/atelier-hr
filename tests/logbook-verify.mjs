/*
 * tests/logbook-verify.mjs
 *
 * The logbook: the record of the things that are **not** part of the daily
 * routine, read as a running record.
 *
 * The owner narrowed it on 11 Dec 2026: the checklists and the tasks are
 * repetitive and are tracked separately, so they are **not** in the logbook —
 * and neither are the feedback, the float or the day's trade. What is left is
 * the **written entry**, the **asset that came in**, the **status that moved**
 * and the **maintenance that was completed** — and only the completion, not
 * the job that was raised or the estimate that was approved.
 *
 * And then the owner asked for it to be **a running record**: the whole log,
 * latest first, ten to a page, with the date and kind filters at the bottom.
 *
 * So there are two kinds of check:
 *
 *   1. **The rules.** Which day a moment belongs to, the order of the lines,
 *      the kind filter, the paging, the suggestions, and the two times on an
 *      entry. Pure, so they can be checked without a database.
 *   2. **The real books.** An entry written through the real route comes back
 *      in the log, keeps what was written and shows both its times; a status
 *      changed on an asset through the real route shows as a status change;
 *      the days the books are busy show **only** what the logbook is for.
 *
 * It raises its own entries and takes them away afterwards, including
 * anything a previous run left behind — and it puts the asset it borrowed
 * back exactly as it found it.
 *
 * Run: npm run test:logbook
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

import {
  ACTIVITY_TYPES,
  LOGBOOK_KINDS,
  buildRecords,
  clockInIST,
  dayInRange,
  dayLabel,
  filterByKind,
  foldKinds,
  istDay,
  kindCounts,
  kindSuggestions,
  paginate,
  rangeLabel,
  recordFigures,
  whoWasInvolved,
  withinRange,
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
// text and in the asset's change note, so the next run can find it without
// remembering an id.
const MARKER = 'ZZ Logbook test entry';

/** The asset the status-change check borrows, and puts back. */
const BORROWED_ASSET = 'KICH00002';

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
  // 5:30 in the morning UTC is 11:00 in the morning in IST.
  assert.equal(istDay('2026-12-11T05:30:00Z'), '2026-12-11', 'the morning was put in the wrong day');
  // Half past five in the evening UTC is eleven at night in IST — still the
  // evening before.
  assert.equal(istDay('2026-12-10T17:30:00Z'), '2026-12-10', 'the small hours were put in the wrong day');
  // Ten past midnight in IST is still the next day in IST.
  assert.equal(istDay('2026-12-11T18:35:00Z'), '2026-12-12', 'the small hours were put in the wrong day');
  assert.equal(istDay(null), '', 'nothing at all was given a day');
  assert.equal(istDay('not a moment'), '', 'nonsense was given a day');
  return true;
});

await check('a range may be open at either end', () => {
  assert.equal(dayInRange('2026-12-11', '2026-12-01', '2026-12-31'), true, 'the day was left out');
  assert.equal(dayInRange('2026-12-11', '2026-12-12', ''), false, 'a day before the range was taken');
  assert.equal(dayInRange('2026-12-11', '', '2026-12-10'), false, 'a day after the range was taken');
  assert.equal(dayInRange('2026-12-11', '', ''), true, 'the whole record did not include the day');
  assert.equal(withinRange('2026-12-11T05:30:00Z', '2026-12-11', '2026-12-11'), true, 'the moment was left out');
  // Eleven at night on the tenth is still the tenth.
  assert.equal(withinRange('2026-12-10T17:30:00Z', '2026-12-11', '2026-12-11'), false, 'the night before was taken');
  return true;
});

await check('the log reads the latest first — the latest that happened', () => {
  const records = buildRecords({
    entries: [
      { id: 1, log_date: '2026-12-11', activity_at: '2026-12-11T03:00:00Z', entered_at: '2026-12-11T14:00:00Z', activity_type: 'Note', note: 'the older thing' },
      { id: 2, log_date: '2026-12-11', activity_at: '2026-12-11T09:00:00Z', entered_at: '2026-12-11T14:00:00Z', activity_type: 'Note', note: 'the newer thing' },
    ],
  });
  assert.equal(records.length, 2);
  assert.equal(records[0].id, 'entry:2', 'the newer thing is not at the top');
  assert.equal(records[1].id, 'entry:1');
  return true;
});

await check('a written entry carries two times, and a book record carries one', () => {
  const records = buildRecords({
    entries: [{
      id: 3,
      log_date: '2026-12-11',
      activity_at: '2026-12-11T03:00:00Z',
      entered_at: '2026-12-11T14:00:00Z',
      activity_type: 'Incident',
      note: 'The chiller tripped',
      logged_by_name: 'Amol',
    }],
    assets: [{ id: 'KICH00001', name: 'Chiller', asset_number: 'KICH00001', brand: 'Voltas', created_at: '2026-12-11T04:00:00Z' }],
  });
  const entry = records.find(r => r.kind === 'entry');
  const asset = records.find(r => r.kind === 'asset');
  // **The latest is on top** — the asset came in after the entry happened.
  assert.equal(records[0].kind, 'asset', 'the later record is not at the top');

  assert.equal(entry.written, true, 'the written entry is not marked as one');
  assert.equal(entry.at.toISOString(), '2026-12-11T03:00:00.000Z', 'the entry is not at the time of the activity');
  assert.equal(entry.enteredAt.toISOString(), '2026-12-11T14:00:00.000Z', 'the time it was typed is missing');
  assert.equal(clockInIST(entry.at), '08:30', 'the clock is not the outlet’s clock');
  assert.equal(clockInIST(entry.enteredAt), '19:30', 'the clock is not the outlet’s clock');

  assert.equal(asset.written, false, 'the asset is marked as written');
  assert.equal(asset.enteredAt, null, 'the asset has a time it was typed');
  assert.equal(asset.title, 'Chiller came in', 'the asset does not say what happened');
  assert.equal(asset.detail.includes('Voltas'), true, 'the asset lost its details');
  assert.equal(asset.href, '/operations/assets/KICH00001', 'the asset does not lead to the register');
  return true;
});

await check('a status that moved says what it moved from and to', () => {
  const [change] = buildRecords({
    assetChanges: [{
      id: 9,
      asset_id: 'KICH00001',
      asset_name: 'Chiller',
      field: 'status',
      previous_value: 'Available',
      new_value: 'Maintenance',
      performed_by: 'Rishab',
      created_at: '2026-12-11T06:00:00Z',
    }],
  });
  assert.equal(change.kind, 'asset', 'the status change is not an asset record');
  assert.equal(change.sub, 'status', 'the status change lost what it was');
  assert.equal(change.title, 'Chiller — status changed', 'the status change does not say what happened');
  assert.equal(change.detail, 'Available → Maintenance', 'the status change lost the two statuses');
  assert.equal(change.who, 'Rishab', 'the status change lost who made it');
  return true;
});

await check('the recurring work is not in the log', () => {
  // **The owner's instruction (11 Dec 2026):** the checklists and the tasks are
  // repetitive and are tracked separately — so they are not read into the
  // logbook, and neither is anything else that happens every day.
  const records = buildRecords({
    checklists: [{ id: 1, title: 'Opening', due_at: '2026-12-11T04:00:00Z', status: 'completed' }],
    tasks: [{ id: 7, title: 'Call the supplier', completed_at: '2026-12-11T09:00:00Z', status: 'completed' }],
    taskLogs: [{ id: 2, action: 'reopened', created_at: '2026-12-11T10:00:00Z' }],
    jobLogs: [{ id: 3, action: 'approved', timestamp: '2026-12-11T11:00:00Z' }],
    jobs: [{ id: 'MNT-000002', service_type: 'Repair', requested_at: '2026-12-11T12:30:00Z' }],
    feedback: [{ id: 4, bill_number: 'B-101', response_date: '2026-12-11' }],
    petty: [{ id: 5, type: 'deposit', amount: 5000, date: '2026-12-11' }],
    assetLogs: [{ id: 6, action: 'moved', created_at: '2026-12-11T12:00:00Z' }],
  });
  assert.equal(records.length, 0, 'the recurring work came back into the logbook');
  return true;
});

await check('a maintenance is here only when it was completed', () => {
  const [done] = buildRecords({
    completions: [{
      id: 'log-1',
      job_id: 'MNT-000001',
      asset_name: 'Chiller',
      asset_serial: 'KICH00001',
      service_type: 'Repair',
      user_name: 'Rishab',
      poc_names: ['Vinu'],
      timestamp: '2026-12-11T09:00:00Z',
    }],
  });
  assert.equal(done.kind, 'maintenance');
  assert.equal(done.title, 'Maintenance completed — Chiller', 'the completion does not say what it was');
  assert.equal(done.detail.includes('Vinu'), true, 'the completion lost who did the work');
  assert.equal(done.href, '/operations/maintenance/MNT-000001', 'the completion does not lead to the job');
  return true;
});

await check('the kind filter keeps only that kind', () => {
  const records = buildRecords({
    entries: [{ id: 1, log_date: '2026-12-11', activity_at: '2026-12-11T03:00:00Z', activity_type: 'Incident', note: 'x' }],
    assets: [{ id: 'KICH00001', name: 'Chiller', created_at: '2026-12-11T04:00:00Z' }],
    completions: [{ id: 'log-1', job_id: 'MNT-000001', timestamp: '2026-12-11T09:00:00Z' }],
  });
  assert.equal(filterByKind(records, '').length, 3, 'no filter kept everything but it did not');
  assert.equal(filterByKind(records, 'Asset').length, 1, 'the asset filter kept the wrong number');
  assert.equal(filterByKind(records, 'asset').length, 1, 'the kind filter did not fold the spelling');
  assert.equal(filterByKind(records, 'Incident').length, 1, 'the entry filter kept the wrong number');
  assert.equal(filterByKind(records, 'Nothing').length, 0, 'a kind that is not there was kept');
  return true;
});

await check('the page holds about ten, and a page past the end shows the last one', () => {
  const many = Array.from({ length: 25 }, (_, i) => ({ id: `entry:${i}`, kind: 'entry' }));
  const first = paginate(many, 1, 10);
  assert.equal(first.records.length, 10, 'the page did not hold ten');
  assert.equal(first.pages, 3, 'the number of pages is wrong');
  assert.equal(first.total, 25, 'the total is wrong');
  assert.equal(first.from, 1, 'the first record is not the first');
  assert.equal(first.to, 10, 'the last record shown is wrong');

  const last = paginate(many, 3, 10);
  assert.equal(last.records.length, 5, 'the last page did not hold the remainder');
  assert.equal(last.to, 25, 'the last record shown is wrong');

  // **A page past the end shows the last page**, not an empty screen.
  const past = paginate(many, 9, 10);
  assert.equal(past.page, 3, 'a page past the end was not brought back to the last one');
  assert.equal(past.records.length, 5, 'a page past the end showed nothing');

  const empty = paginate([], 1, 10);
  assert.equal(empty.pages, 1, 'an empty log has no page');
  assert.equal(empty.records.length, 0);
  return true;
});

await check('the kinds to suggest are the ones entered in the past, most used first', () => {
  const used = foldKinds([
    { kind: 'Incident', count: 5 },
    { kind: 'Deep clean', count: 3 },
    { kind: 'note', count: 1 },
    { kind: 'Note', count: 2 },
  ]);
  assert.equal(used[0].kind, 'Incident', 'the most used kind is not first');
  assert.equal(used[0].count, 5);
  // **One kind is one kind, however it is spelled.**
  const note = used.find(k => k.kind.toLowerCase() === 'note');
  assert.equal(note.count, 3, 'the two spellings were not folded together');
  assert.equal(note.kind, 'Note', 'the spelling shown is not the one written most often');

  const suggestions = kindSuggestions(used);
  assert.equal(suggestions[0], 'Incident', 'the past is not suggested first');
  assert.equal(suggestions[1], 'Deep clean');
  assert.equal(suggestions.filter(s => s.toLowerCase() === 'note').length, 1, 'Note was suggested twice');
  // **The built-in list fills in underneath**, for the days before anything
  // has been entered.
  assert.ok(suggestions.includes('Bank'), 'the built-in list is missing');
  assert.ok(ACTIVITY_TYPES.includes('Incident'), 'the built-in list has no Incident in it');
  return true;
});

await check('the kinds to filter by are the kinds that are there', () => {
  const records = buildRecords({
    entries: [{ id: 1, log_date: '2026-12-11', activity_at: '2026-12-11T03:00:00Z', activity_type: 'Incident', note: 'x' }],
    assets: [{ id: 'KICH00001', name: 'Chiller', created_at: '2026-12-11T04:00:00Z' }],
  });
  const counts = kindCounts(records);
  const kinds = counts.map(c => c.kind);
  assert.ok(kinds.includes('Incident'), 'the entry kind is missing');
  assert.ok(kinds.includes('Asset'), 'the asset kind is missing');
  assert.equal(kinds.includes('Bank'), false, 'a kind that is not there was offered');
  return true;
});

await check('the log’s figures are the log’s own counts', () => {
  const records = buildRecords({
    entries: [{ id: 1, log_date: '2026-12-11', activity_at: '2026-12-11T03:00:00Z', activity_type: 'Incident', note: 'x' }],
    assets: [{ id: 'KICH00001', name: 'Chiller', created_at: '2026-12-11T04:00:00Z' }],
    assetChanges: [{ id: 2, asset_id: 'KICH00001', created_at: '2026-12-11T05:00:00Z', previous_value: 'Available', new_value: 'In-use' }],
    completions: [{ id: 'log-1', job_id: 'MNT-000001', timestamp: '2026-12-11T09:00:00Z' }],
  });
  const figures = recordFigures(records);
  assert.equal(figures.entriesWritten, 1, 'the entries written were not counted');
  assert.equal(figures.assetsIn, 1, 'the assets that came in were not counted');
  assert.equal(figures.statusChanged, 1, 'the status changes were not counted');
  assert.equal(figures.maintenancesDone, 1, 'the maintenances done were not counted');
  return true;
});

await check('the people who were part of the records are counted, most first', () => {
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
  assert.equal(dayLabel('2026-12-11'), '11 Dec 2026', 'the day is not said the way a person says it');
  assert.equal(rangeLabel('', ''), 'The whole record');
  assert.equal(rangeLabel('2026-12-11', '2026-12-11'), '11 Dec 2026');
  assert.equal(rangeLabel('2026-12-01', '2026-12-31'), '1 Dec 2026 – 31 Dec 2026');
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

/** Take the asset change this run made away again. */
async function sweepAssetChanges() {
  const { data: strays } = await service
    .from('asset_audit_log')
    .select('id')
    .like('notes', `%${MARKER}%`);
  for (const row of strays || []) {
    await service.from('asset_audit_log').delete().eq('id', row.id);
  }
  return (strays || []).length;
}

const swept = await sweep();
const sweptAsset = await sweepAssetChanges();

/** Write an entry down, through the real route. */
async function writeEntry(headers, extra = {}) {
  const res = await fetch(`${APP}/api/logbook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      log_date: '2026-12-11',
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

await check('an entry written down comes back in the log', async () => {
  const { res, body } = await writeEntry(boss.headers);
  assert.ok(res.ok, `the entry was refused: ${body.error || res.status}`);
  entryId = body.id;
  assert.ok(entryId, 'the entry was written without an id');

  const read = await fetch(`${APP}/api/logbook`, { headers: boss.headers });
  const log = await read.json();
  assert.ok(read.ok, `the log could not be read: ${log.error || read.status}`);

  const record = (log.records || []).find(r => r.id === `entry:${entryId}`);
  assert.ok(record, 'the entry is not in the log');
  assert.equal(record.title, 'Incident');
  assert.equal(record.detail, `${MARKER} — the chiller tripped at eleven`);
  assert.equal(record.written, true);
  return true;
});

await check('the entry keeps the POC’s name and number as they were written', async () => {
  const read = await fetch(`${APP}/api/logbook`, { headers: boss.headers });
  const log = await read.json();
  const record = (log.records || []).find(r => r.id === `entry:${entryId}`);
  assert.ok(record, 'the entry is not in the log');
  assert.equal(record.entry.poc_name, 'Vinu', 'the name of the POC was not kept');
  assert.equal(record.entry.poc_contact, '9999999999', 'the number of the POC was not kept');
  return true;
});

await check('the entry says when it happened and when it was written down', async () => {
  const read = await fetch(`${APP}/api/logbook`, { headers: boss.headers });
  const log = await read.json();
  const record = (log.records || []).find(r => r.id === `entry:${entryId}`);
  assert.ok(record, 'the entry is not in the log');

  // It happened at 11:00 in the morning, and it was written down later.
  assert.equal(new Date(record.at).toISOString(), '2026-12-11T05:30:00.000Z', 'the line is not at the time of the activity');
  assert.ok(record.enteredAt, 'the line does not carry the time it was typed');
  assert.notEqual(
    new Date(record.enteredAt).toISOString(),
    new Date(record.at).toISOString(),
    'the two times are the same',
  );
  return true;
});

await check('the log is the whole record, and no date is filtered by default', async () => {
  const read = await fetch(`${APP}/api/logbook`, { headers: boss.headers });
  const log = await read.json();
  assert.ok(read.ok, `the log could not be read: ${log.error || read.status}`);
  assert.equal(log.filters.from, '', 'a date was filtered when none was asked for');
  assert.equal(log.filters.to, '');
  assert.equal(log.size, 10, 'the page does not hold about ten');
  assert.ok(log.records.length <= 10, 'the page holds more than ten');
  assert.ok(log.total >= log.records.length, 'the total is smaller than the page');
  assert.ok(log.pages >= 1, 'the log has no pages');

  // **The latest is on top.**
  const times = log.records.map(r => new Date(r.at).getTime());
  const sorted = [...times].sort((a, b) => b - a);
  assert.deepEqual(times, sorted, 'the records are not the latest first');
  return true;
});

await check('the pages can be turned, and more can be shown', async () => {
  // **There has to be a second page to turn to**, so this run raises enough
  // entries to make one. They carry the marker, so the sweep takes them away.
  const filler = Array.from({ length: 12 }, (_, i) => ({
    log_date: '2026-12-11',
    activity_at: `2026-12-11T0${(i % 8) + 1}:00:00Z`,
    entered_at: '2026-12-11T16:00:00Z',
    activity_type: 'Incident',
    note: `${MARKER} — filler ${i}`,
    logged_by_name: 'ZZ Logbook test',
  }));
  const { data: raised, error: raiseErr } = await service
    .from('logbook_entries').insert(filler).select('id');
  if (raiseErr) throw new Error(raiseErr.message);
  const fillerIds = (raised || []).map(r => r.id);

  try {
    const read = await fetch(`${APP}/api/logbook`, { headers: boss.headers });
    const log = await read.json();
    assert.ok(log.total > 10, 'there is not enough in the log for a second page');
    assert.equal(log.size, 10, 'the page does not hold about ten');
    assert.equal(log.records.length, 10, 'the page did not hold ten');
    assert.ok(log.pages >= 2, 'there is no second page to turn to');

    const second = await fetch(`${APP}/api/logbook?page=2`, { headers: boss.headers });
    const page2 = await second.json();
    assert.equal(page2.page, 2, 'the second page is not the second page');
    assert.equal(page2.records.length, log.total - 10, 'the second page did not hold the remainder');
    assert.equal(page2.from, 11, 'the second page starts in the wrong place');
    // **The two pages do not show the same records.**
    const firstIds = log.records.map(r => r.id);
    const secondIds = page2.records.map(r => r.id);
    assert.equal(firstIds.some(id => secondIds.includes(id)), false, 'the two pages show the same records');

    const wide = await fetch(`${APP}/api/logbook?size=25`, { headers: boss.headers });
    const wideLog = await wide.json();
    assert.equal(wideLog.size, 25, 'a bigger page was not honoured');
    assert.equal(wideLog.records.length, wideLog.total, 'the bigger page did not hold everything');

    // **Only the sizes that are offered.**
    const odd = await fetch(`${APP}/api/logbook?size=9999`, { headers: boss.headers });
    const oddLog = await odd.json();
    assert.equal(oddLog.size, 10, 'a size that is not offered was honoured');
  } finally {
    for (const id of fillerIds) {
      await service.from('logbook_entries').delete().eq('id', id);
    }
  }
  return true;
});

await check('the date filter narrows the log', async () => {
  const read = await fetch(`${APP}/api/logbook?from=2026-11-14&to=2026-11-14`, { headers: boss.headers });
  const log = await read.json();
  assert.ok(read.ok, `the log could not be read: ${log.error || read.status}`);
  assert.equal(log.filters.from, '2026-11-14');
  assert.equal(log.filters.to, '2026-11-14');
  for (const record of log.records) {
    const day = istDay(record.at);
    assert.equal(day, '2026-11-14', `a record from ${day} was left in the filter`);
  }
  return true;
});

await check('a day can still be named in the address', async () => {
  const read = await fetch(`${APP}/api/logbook?date=2026-11-30`, { headers: boss.headers });
  const log = await read.json();
  assert.ok(read.ok, `the log could not be read: ${log.error || read.status}`);
  assert.equal(log.filters.from, '2026-11-30', 'the day named was not the day read');
  assert.equal(log.filters.to, '2026-11-30');
  return true;
});

await check('the kind filter narrows the log', async () => {
  const read = await fetch(`${APP}/api/logbook?kind=Asset`, { headers: boss.headers });
  const log = await read.json();
  assert.ok(read.ok, `the log could not be read: ${log.error || read.status}`);
  assert.ok(log.records.length > 0, 'the assets are not there');
  for (const record of log.records) {
    assert.equal(record.filterKind, 'Asset', 'a record of another kind was left in the filter');
  }
  return true;
});

await check('the kinds to filter by are the kinds that are in the log', async () => {
  const read = await fetch(`${APP}/api/logbook`, { headers: boss.headers });
  const log = await read.json();
  assert.ok(Array.isArray(log.kindCounts), 'the log has no kinds to filter by');
  assert.ok(log.kindCounts.length > 0, 'there is nothing to filter by');
  for (const item of log.kindCounts) {
    assert.ok(item.kind, 'a kind has no name');
    assert.ok(item.count > 0, 'a kind is offered that is not there');
  }
  return true;
});

await check('the log holds what it is for', async () => {
  const read = await fetch(`${APP}/api/logbook`, { headers: boss.headers });
  const log = await read.json();
  assert.ok(log.figures, 'the log has no figures');
  assert.ok(typeof log.figures.entriesWritten === 'number', 'the log has no count of the entries');
  assert.ok(typeof log.figures.assetsIn === 'number', 'the log has no count of the assets');
  assert.ok(typeof log.figures.statusChanged === 'number', 'the log has no count of the status changes');
  assert.ok(typeof log.figures.maintenancesDone === 'number', 'the log has no count of the maintenances');
  return true;
});

await check('the recurring work is left out, even though it is on the books', async () => {
  // The day has checklist runs on the books — so a log that showed them
  // would show them here.
  const { data: runs } = await service
    .from('checklist_runs')
    .select('id, due_at')
    .gte('due_at', '2026-12-10T18:30:00Z')
    .lt('due_at', '2026-12-11T18:30:00Z');
  assert.ok((runs || []).length > 0, 'the day has no checklist runs, so this proves nothing');

  const read = await fetch(`${APP}/api/logbook`, { headers: boss.headers });
  const log = await read.json();
  const kinds = new Set((log.records || []).map(r => r.kind));
  assert.equal(kinds.has('checklist'), false, 'a checklist came into the logbook');
  assert.equal(kinds.has('task'), false, 'a task came into the logbook');
  assert.equal(kinds.has('feedback'), false, 'a feedback answer came into the logbook');
  assert.equal(kinds.has('cash'), false, 'the float came into the logbook');
  return true;
});

await check('an asset that came in shows on the day it came in', async () => {
  // The two test chillers were added to the register on 14 Nov 2026.
  const { data: onTheBooks } = await service
    .from('assets')
    .select('id, name')
    .gte('created_at', '2026-11-13T18:30:00Z')
    .lt('created_at', '2026-11-14T18:30:00Z');
  assert.ok((onTheBooks || []).length > 0, 'no asset came in that day, so this proves nothing');

  const read = await fetch(`${APP}/api/logbook?from=2026-11-14&to=2026-11-14`, { headers: boss.headers });
  const log = await read.json();
  const assets = (log.records || []).filter(r => r.kind === 'asset' && r.sub === 'in');
  assert.equal(assets.length, (onTheBooks || []).length, 'the assets that came in are not all on the day');
  assert.ok(assets.every(l => String(l.href || '').includes('/operations/assets/')), 'an asset line does not lead to the asset');
  return true;
});

await check('a maintenance shows only when it was completed', async () => {
  // The books hold a day of moves on job MNT-000001 and MNT-000002 — raised,
  // approved, estimated, assigned, stage changes — and **one** completion.
  const { data: logs } = await service
    .from('maintenance_audit_logs')
    .select('id, action')
    .gte('timestamp', '2026-11-29T18:30:00Z')
    .lt('timestamp', '2026-11-30T18:30:00Z');
  const completions = (logs || []).filter(l => l.action === 'completed');
  assert.ok((logs || []).length > 1, 'the day has only one move on it, so this proves nothing');
  assert.ok(completions.length > 0, 'nothing was completed that day, so this proves nothing');

  const read = await fetch(`${APP}/api/logbook?from=2026-11-30&to=2026-11-30`, { headers: boss.headers });
  const log = await read.json();
  const done = (log.records || []).filter(r => r.kind === 'maintenance');
  assert.equal(done.length, completions.length, 'the log does not show exactly the completions');
  assert.equal(done.length, 1, 'more than one completion showed');
  assert.ok(done[0].title.includes('Maintenance completed'), 'the line does not say what it was');
  assert.ok(done[0].detail.includes('KICH00001'), 'the line lost the asset it was done on');

  // **And nothing else about that day came with it.** The owner was clear:
  // "don't need to record all updates in the maintenance page like quote
  // received, maintenance approved by admin etc".
  const words = (log.records || []).map(r => `${r.title || ''} ${r.detail || ''}`).join(' ');
  assert.equal(
    /stage changed|maintenance request approved|estimate (approved|rejected)|as the maintenance poc|job .* raised/i.test(words),
    false,
    'an intermediate update came into the logbook',
  );
  return true;
});

await check('a status that moved on an asset shows in the log', async () => {
  // **The whole chain, through the real route:** the asset register changes a
  // status, the change history records it, and the log shows it.
  const { data: before } = await service
    .from('assets').select('id, asset_number, status, pre_maintenance_status, updated_at')
    .eq('asset_number', BORROWED_ASSET).maybeSingle();
  assert.ok(before, `the asset ${BORROWED_ASSET} is not on the register`);

  const other = before.status === 'Available' ? 'In-use' : 'Available';
  const res = await fetch(`${APP}/api/assets`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...boss.headers },
    body: JSON.stringify({ asset_number: BORROWED_ASSET, status: other, note: MARKER }),
  });
  assert.ok(res.ok, `the change was refused: ${res.status} ${await res.text()}`);

  try {
    const read = await fetch(`${APP}/api/logbook`, { headers: boss.headers });
    const log = await read.json();
    const change = (log.records || []).find(
      r => r.kind === 'asset' && r.sub === 'status' && String(r.href || '').includes(BORROWED_ASSET),
    );
    assert.ok(change, 'the status change is not in the log');
    assert.ok(change.detail.includes(before.status), 'the line lost the status it was');
    assert.ok(change.detail.includes(other), 'the line lost the status it became');
    assert.ok(log.figures.statusChanged >= 1, 'the log did not count the status change');
  } finally {
    // **Put the asset back exactly as it was found.**
    await service.from('assets')
      .update({
        status: before.status,
        pre_maintenance_status: before.pre_maintenance_status,
        updated_at: before.updated_at,
      })
      .eq('asset_number', BORROWED_ASSET);
  }
  return true;
});

await check('a new kind is suggested once it has been used', async () => {
  const kind = 'ZZ Logbook kind';
  const { res, body } = await writeEntry(boss.headers, { activity_type: kind });
  assert.ok(res.ok, `the entry was refused: ${body.error || res.status}`);
  const id = body.id;

  try {
    const read = await fetch(`${APP}/api/logbook`, { headers: boss.headers });
    const log = await read.json();
    const suggestions = log.kinds || [];
    assert.ok(suggestions.includes(kind), 'the kind that was used is not suggested');

    // **A kind that has been used is offered ahead of one that has not.**
    const at = suggestions.indexOf(kind);
    const unused = suggestions.indexOf('Bank');
    assert.ok(unused === -1 || at < unused, 'the kind that was used is behind one that was not');

    // **And it can be filtered by.**
    const filtered = await fetch(`${APP}/api/logbook?kind=${encodeURIComponent(kind)}`, { headers: boss.headers });
    const one = await filtered.json();
    assert.ok((one.records || []).every(r => r.filterKind === kind), 'the filter kept another kind');
    assert.ok((one.records || []).some(r => r.id === `entry:${id}`), 'the entry is not in its own filter');
  } finally {
    await service.from('logbook_entries').delete().eq('id', id);
  }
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

  const read = await fetch(`${APP}/api/logbook`, { headers: boss.headers });
  const log = await read.json();
  assert.ok((log.records || []).some(r => r.id === `entry:${entryId}`), 'the entry was taken away all the same');
  return true;
});

await check('an administrator may take an entry away', async () => {
  const res = await fetch(`${APP}/api/logbook?id=${entryId}`, { method: 'DELETE', headers: boss.headers });
  assert.ok(res.ok, `the administrator was refused: ${res.status}`);
  entryId = null;

  const read = await fetch(`${APP}/api/logbook`, { headers: boss.headers });
  const log = await read.json();
  assert.ok(!(log.records || []).some(r => r.id === `entry:${entryId}`), 'the entry is still there');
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
    await page.waitForTimeout(1500);
    const body = await page.locator('body').innerText();
    // The headings are shown in capitals by the style, so the words are
    // looked for whatever way they are written.
    const words = text => text.toLowerCase();
    assert.ok(words(body).includes('logbook'), 'the page is not the logbook');
    assert.ok(words(body).includes('write down an activity'), 'the page has no form to write on');
    assert.ok(body.includes('← Tools'), 'the page does not go back to the toolbox');
    assert.ok(words(body).includes('filters'), 'the page has no filters');
    assert.ok(words(body).includes('the log'), 'the page has no log');
    assert.ok(words(body).includes('add new'), 'the page has no way to add a kind');
    assert.ok(words(body).includes('per page'), 'the page has no way to show more');

    await page.goto(`${APP}/operations`, { waitUntil: 'networkidle' });
    const landing = await page.locator('body').innerText();
    assert.ok(words(landing).includes('logbook'), 'the Operations page does not offer the logbook');

    await page.goto(`${APP}/tools`, { waitUntil: 'networkidle' });
    const toolbox = await page.locator('body').innerText();
    assert.ok(words(toolbox).includes('logbook'), 'the toolbox does not offer the logbook');

    // **A view of the log can be named in the address**, so it can be sent to
    // somebody or kept as a link — which is what a record is for.
    await page.goto(`${APP}/operations/logbook?date=2026-12-11`, { waitUntil: 'networkidle' });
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
const removedAsset = await sweepAssetChanges();
console.log(`\n(removed ${removed + swept} test entr${removed + swept === 1 ? 'y' : 'ies'} and ${removedAsset + sweptAsset} asset change(s))`);

console.log(`\n${passed} check(s) passed`);
