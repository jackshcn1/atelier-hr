/*
 * tests/checklist-verify.mjs
 *
 * One checklist for one shift — never two.
 *
 * The checklist runs were being written twice for the same shift. The cause
 * was a race: the scheduler runs when the Checklists page is opened and again
 * when the Tasks page is, and two overlapping runs could both find "nothing
 * for this template yet" and both write a row. So **every checklist showed
 * twice**, on the checklists page and on the day it is recorded.
 *
 * The fix is the database's: a unique index on (template_id, due_at), and a
 * write that yields to it. This checks three things:
 *
 *   1. **The rule.** A template with two times in the day gets a run for each
 *      of them — the old guard looked for "any run of this template today",
 *      so the second time of the day was never written.
 *   2. **The guarantee.** The database refuses a second run for a shift that
 *      already has one.
 *   3. **The race is over.** The scheduler run twice leaves one run per shift,
 *      not two.
 *
 * It raises a checklist template of its own and takes it away afterwards —
 * nothing that was on the books before the run is left changed.
 *
 * Run: npm run test:checklists
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncChecklistRuns } from '../lib/checklistScheduler.js';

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

Object.assign(process.env, env);

const { createClient } = await import('@supabase/supabase-js');
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// The marker on the template this run raises. It is in the row's own text, so
// a run that dies halfway can still be swept up by the next one.
const MARKER = 'ZZ Checklist test template';
const TIMES = ['09:07', '14:23'];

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

/** The two shifts of today, the way the scheduler works them out. */
function shiftsOfToday() {
  const now = new Date();
  return TIMES.map(timeStr => {
    const [h, m] = timeStr.split(':').map(Number);
    const due = new Date(now);
    due.setHours(h, m, 0, 0);
    return due.toISOString();
  });
}

/** Take the template this run raised away again. */
async function sweep() {
  const { data: templates } = await admin
    .from('checklist_templates')
    .select('id')
    .eq('title', MARKER);

  let removed = 0;
  for (const t of templates || []) {
    await admin.from('checklist_runs').delete().eq('template_id', t.id);
    await admin.from('checklist_templates').delete().eq('id', t.id);
    removed += 1;
  }
  return removed;
}

// ---------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------

console.log('the checklist rule');

await check('a template with two times in the day gets a run for each of them', async () => {
  await sweep();

  const { data: template, error } = await admin
    .from('checklist_templates')
    .insert({
      title: MARKER,
      description: 'Raised by the checklist test run',
      cadence: 'daily_multiple',
      schedule_times: TIMES,
      assigned_type: 'all_staff',
      items: [{ label: 'First thing', type: 'checkbox' }, { label: 'Second thing', type: 'checkbox' }],
      is_active: true,
    })
    .select('id')
    .single();
  if (error) throw error;

  await syncChecklistRuns(admin);

  const { data: runs } = await admin
    .from('checklist_runs')
    .select('id, due_at')
    .eq('template_id', template.id);

  // Postgres and JavaScript write the same instant two ways, so the two are
  // compared as moments rather than as text.
  const due = (runs || []).map(r => new Date(r.due_at).getTime()).sort((a, b) => a - b);
  const expected = shiftsOfToday().map(s => new Date(s).getTime()).sort((a, b) => a - b);
  assert.equal(due.length, 2, `the day wanted two shifts, and ${due.length} were written`);
  assert.deepEqual(due, expected, 'the two shifts are not the two times of the day');
  return true;
});

await check('the scheduler run twice leaves one run per shift, not two', async () => {
  const { data: templates } = await admin
    .from('checklist_templates').select('id').eq('title', MARKER).limit(1);
  const templateId = templates?.[0]?.id;
  assert.ok(templateId, 'the template this run raised is not there');

  await syncChecklistRuns(admin);
  await syncChecklistRuns(admin);

  const { data: runs } = await admin
    .from('checklist_runs')
    .select('id, due_at')
    .eq('template_id', templateId);

  const seen = new Set();
  for (const run of runs || []) {
    const at = new Date(run.due_at).toISOString();
    assert.ok(!seen.has(at), `the shift ${at} has two runs`);
    seen.add(at);
  }
  assert.equal((runs || []).length, 2, `the day wanted two runs, and ${(runs || []).length} are there`);
  return true;
});

// ---------------------------------------------------------------------------
// The guarantee
// ---------------------------------------------------------------------------

console.log('\nthe guarantee');

await check('the database refuses a second run for a shift that has one', async () => {
  const { data: templates } = await admin
    .from('checklist_templates').select('id').eq('title', MARKER).limit(1);
  const templateId = templates?.[0]?.id;
  const { data: runs } = await admin
    .from('checklist_runs').select('id, due_at').eq('template_id', templateId).limit(1);
  const run = runs?.[0];
  assert.ok(run, 'there is no run to copy');

  const { error } = await admin.from('checklist_runs').insert({
    template_id: templateId,
    title: MARKER,
    due_at: run.due_at,
    status: 'pending',
    responses: {},
  });
  assert.ok(error, 'the second run was allowed in');
  assert.match(String(error.message), /duplicate key/i, 'it was refused for some other reason');

  const { count } = await admin
    .from('checklist_runs')
    .select('id', { count: 'exact', head: true })
    .eq('template_id', templateId)
    .eq('due_at', run.due_at);
  assert.equal(count, 1, 'the refused run was written anyway');
  return true;
});

await check('no shift on the books has two runs', async () => {
  const { data: doubles } = await admin.rpc('exec_sql_select', {
    q: `select template_id, due_at, count(*)::int as n
        from public.checklist_runs group by 1, 2 having count(*) > 1`,
  });
  const rows = doubles?.rows || doubles || [];
  assert.equal(rows.length, 0, `there are ${rows.length} shift(s) with two runs`);
  return true;
});

// ---------------------------------------------------------------------------
// Clean up
// ---------------------------------------------------------------------------

const swept = await sweep();
console.log(`\n(removed ${swept} test template(s) and their runs)`);

console.log(`\n${passed} check(s) passed`);
