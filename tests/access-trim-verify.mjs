/*
 * tests/access-trim-verify.mjs
 *
 * **The person's own layer is an override, not a copy of the blanket.**
 *
 * Every row in `employee_access` used to carry a full copy of every key in
 * the catalogue — sixty-six to seventy of them a person, almost all of them
 * saying exactly what the blanket already said. Two things followed:
 *
 *   1. The row said nothing. A copy of the blanket, made once, is not a
 *      decision about a person.
 *   2. The blanket could not reach anybody — a key the own layer carried was
 *      the answer, whatever the blanket said. Changing the blanket changed
 *      nobody, and the check that says "the blanket itself can be changed and
 *      put back" had been failing because of it.
 *
 * So the own layer now carries **only what is doing something**:
 *
 *   - the person's own answer, where it differs from the blanket's
 *   - a refusal that is holding a door shut — "may raise a quote" carries
 *     "may read the quote book", and a person told not to read the book keeps
 *     that refusal even when the blanket says nothing about the book
 *
 * **A key that merely equals the blanket can still be doing work**, which is
 * why this is worked out against the real merge and never by comparing keys.
 *
 * What is checked here:
 *
 *   1. **The rule**, on its own — what is taken away and what is kept.
 *   2. **The books** — nobody's own layer carries a key that is doing nothing,
 *      and the answer in force is still exactly the two layers put together.
 *   3. **The two rules agree** — the database's own copy of the merge and the
 *      application's say the same thing, so a re-run of the migration would
 *      do the same work.
 *   4. **The two things the owner asked for** — the blanket reaches people
 *      again, and a super admin can still set one person apart, one key at a
 *      time.
 *
 * Run: npm run test:access-trim
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';

import { PERMISSIONS, ALL_KEYS, mergeAccess } from '../lib/permissions.js';
import { trimOwnLayer, sameAccess } from '../lib/accessTrim.js';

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

// ---- the rule, on its own ----------------------------------------------------

await check('a key that only repeats the blanket is taken away', () => {
  const blanket = { view_tasks: true, view_bills: false };
  const own = { view_tasks: true, view_bills: false, view_pnl: true };

  const { own: trimmed, kept, dropped } = trimOwnLayer(blanket, own);

  assert.ok(!('view_tasks' in trimmed), 'a copy of the blanket was kept');
  assert.ok(!('view_bills' in trimmed), 'a copy of the blanket was kept');
  assert.ok('view_pnl' in trimmed, "the person's own answer was taken away");
  assert.deepEqual(kept, ['view_pnl']);
  assert.deepEqual(dropped.sort(), ['view_bills', 'view_tasks']);

  // And the answer in force is the same.
  assert.ok(
    sameAccess(mergeAccess(blanket, trimmed), mergeAccess(blanket, own)),
    'the answer in force moved',
  );
  return true;
});

await check('a key that is holding a door shut is kept', () => {
  // "May raise a quote" carries "may read the quote book". This person may
  // raise a quote and was told not to read the book — and the blanket says
  // nothing about either. The refusal is the only thing keeping the door
  // shut, so it stays.
  const blanket = { manage_quotes: false, view_quotes: false };
  const own = { manage_quotes: true, view_quotes: false };

  const { own: trimmed } = trimOwnLayer(blanket, own);

  assert.ok('view_quotes' in trimmed, 'the refusal was taken away');
  assert.ok('manage_quotes' in trimmed, 'the grant was taken away');
  assert.ok(
    sameAccess(mergeAccess(blanket, trimmed), mergeAccess(blanket, own)),
    'the answer in force moved',
  );

  // Without the refusal the carried power would open the book.
  const withoutRefusal = mergeAccess(blanket, { manage_quotes: true });
  assert.equal(withoutRefusal.view_quotes, true, 'the book was not carried');
  assert.equal(mergeAccess(blanket, own).view_quotes, false, 'the refusal did not stand');
  return true;
});

await check('the trim never moves the answer in force', () => {
  const blanket = {
    view_tasks: true, view_bills: false, manage_quotes: false,
    view_quotes: false, view_standing_costs: false, enter_bills: false,
  };
  const layers = [
    {},
    { view_tasks: true },
    { view_tasks: false },
    { manage_quotes: true },
    { manage_quotes: true, view_quotes: false },
    { enter_bills: true },
    { enter_bills: true, view_standing_costs: false },
    { view_bills: true, manage_quotes: true, view_quotes: false },
  ];
  for (const own of layers) {
    const { own: trimmed } = trimOwnLayer(blanket, own);
    assert.ok(
      sameAccess(mergeAccess(blanket, trimmed), mergeAccess(blanket, own)),
      `the answer moved for ${JSON.stringify(own)}`,
    );
    // And trimming again changes nothing — the migration can be run twice.
    assert.deepEqual(trimOwnLayer(blanket, trimmed).own, trimmed, 'the trim is not a fixed point');
  }
  return true;
});

// ---- the books ----------------------------------------------------------------

const { data: blanketRow } = await service.from('access_settings').select('blanket').eq('id', 1).maybeSingle();
const blanket = blanketRow?.blanket || {};

const { data: ownRows } = await service.from('employee_access').select('subject, kind, permissions');
const own = ownRows || [];

const { data: profileRows } = await service
  .from('profiles')
  .select('id, employee_id, email, role, is_super_admin, permissions');
const profileList = profileRows || [];

/** The own layer of the person behind a profile. */
const ownFor = (profile) => {
  const subject = profile.employee_id != null ? String(profile.employee_id) : String(profile.id);
  const row = own.find(r => String(r.subject) === subject);
  return row?.permissions || {};
};

await check("nobody's own layer carries a key that is doing nothing", () => {
  assert.ok(own.length, 'there is nobody with a layer of their own');
  for (const row of own) {
    const { own: trimmed, dropped } = trimOwnLayer(blanket, row.permissions || {});
    assert.deepEqual(
      trimmed,
      row.permissions || {},
      `${row.subject} still carries a key that is doing nothing: ${dropped.join(', ') || '(none)'}`,
    );
  }
  return true;
});

await check('the answer in force is the two layers put together', () => {
  for (const profile of profileList) {
    if (profile.is_super_admin || profile.role === 'super_admin' || profile.role === 'admin') continue;
    const answer = mergeAccess(blanket, ownFor(profile));
    assert.ok(
      sameAccess(answer, profile.permissions || {}),
      `${profile.email}: what is in force is not what the two layers say`,
    );
  }
  return true;
});

await check('the blanket is what everybody gets, and only what one person was told about is different', () => {
  for (const profile of profileList) {
    if (profile.is_super_admin || profile.role === 'super_admin' || profile.role === 'admin') continue;
    const layer = ownFor(profile);
    for (const key of Object.keys(layer)) {
      // A key is kept because it differs from the blanket, or because it is
      // holding a door shut — and then the refusal is the reason.
      const differs = layer[key] !== blanket[key];
      const holdsShut = layer[key] === false
        && ALL_KEYS.some(other => mergeAccess(blanket, { [other]: true })[key] === true);
      assert.ok(
        differs || holdsShut,
        `${profile.email}: ${key} is in the layer and is doing nothing`,
      );
    }
  }
  return true;
});

await check("the database's own rule and the application's rule say the same thing", async () => {
  for (const row of own) {
    const { data: merged, error: mergedErr } = await service.rpc('access_merge', {
      blanket,
      own: row.permissions || {},
    });
    if (mergedErr) throw new Error(`the database's merge failed: ${mergedErr.message}`);
    assert.ok(
      sameAccess(merged, mergeAccess(blanket, row.permissions || {})),
      `${row.subject}: the two rules give different answers`,
    );

    const { data: trimmed, error: trimmedErr } = await service.rpc('access_trim', {
      blanket,
      own: row.permissions || {},
    });
    if (trimmedErr) throw new Error(`the database's trim failed: ${trimmedErr.message}`);
    assert.deepEqual(
      trimmed,
      trimOwnLayer(blanket, row.permissions || {}).own,
      `${row.subject}: the two rules trim differently`,
    );
  }
  return true;
});

// ---- the two things the owner asked for ---------------------------------------

const { data: superAdmins } = await service.from('profiles').select('id').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email = (userPage?.users || []).find(u => u.id === superAdmins?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!email) { console.error('No account to sign in as.'); process.exit(2); }

const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
const host = new URL(APP).hostname;
const cookie = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token=${raw}`;
const authHeaders = { Authorization: `Bearer ${minted.session.access_token}`, Cookie: cookie };

const readAnswer = async () => {
  const res = await fetch(`${APP}/api/admin/user-access`, { headers: authHeaders });
  assert.equal(res.status, 200, 'the access list could not be read');
  return res.json();
};

await check('the blanket reaches everybody again', async () => {
  const before = await readAnswer();

  // A key the blanket gives, that the person was not told anything about.
  const key = Object.keys(before.blanket).find(k => before.blanket[k] === true && !PERMISSIONS[k].adminOnly);
  assert.ok(key, 'there is nothing open to try');
  const person = before.people.find(p => p.kind === 'employee' && !p.opensEverything && !(key in (p.own || {})));
  assert.ok(person, 'there is no employee who follows everybody for this one');

  try {
    const put = await fetch(`${APP}/api/admin/user-access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ scope: 'blanket', key, allowed: false }),
    });
    assert.equal(put.status, 200, 'the blanket was refused');

    const after = await readAnswer();
    const now = after.people.find(p => String(p.subject) === String(person.subject));
    assert.equal(after.blanket[key], false, 'the blanket did not change');
    assert.equal(now.access[key], false, 'the blanket did not reach the employee');
  } finally {
    await fetch(`${APP}/api/admin/user-access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ scope: 'blanket', key, allowed: before.blanket[key] }),
    });
  }

  const back = await readAnswer();
  assert.equal(back.blanket[key], before.blanket[key], 'the blanket was not put back');
  const undone = back.people.find(p => String(p.subject) === String(person.subject));
  assert.equal(undone.access[key], true, 'the employee did not get the blanket back');
  return true;
});

await check('a super admin can still set one person apart, one key at a time', async () => {
  const before = await readAnswer();

  const person = before.people.find(p => p.kind === 'employee' && !p.opensEverything);
  assert.ok(person, 'there is no employee to try it on');
  // A key the blanket shuts, that this person was not told about.
  const key = Object.keys(before.blanket).find(
    k => before.blanket[k] === false && !PERMISSIONS[k].adminOnly && !(k in (person.own || {})),
  );
  assert.ok(key, 'there is nothing shut to open');

  try {
    const put = await fetch(`${APP}/api/admin/user-access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ scope: 'user', subject: person.subject, key, allowed: true }),
    });
    assert.equal(put.status, 200, 'the extra access was refused');

    const after = await readAnswer();
    const now = after.people.find(p => String(p.subject) === String(person.subject));
    assert.equal(now.own?.[key], true, 'the extra access was not written down');
    assert.equal(now.access?.[key], true, 'the extra access did not reach the employee');

    // And it is taken away again — back to what everybody gets.
    const back = await fetch(`${APP}/api/admin/user-access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ scope: 'user', subject: person.subject, key, allowed: null }),
    });
    assert.equal(back.status, 200, 'the access could not be put back');
    const restored = await readAnswer();
    const undone = restored.people.find(p => String(p.subject) === String(person.subject));
    assert.equal(undone.own?.[key], undefined, 'the extra access was not taken away');
    assert.equal(undone.access?.[key], false, 'the person still has what everybody does not');
  } finally {
    await fetch(`${APP}/api/admin/user-access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ scope: 'user', subject: person.subject, key, allowed: null }),
    });
  }
  return true;
});

await check('a role can still be put on a person, and the layer stays small', async () => {
  const before = await readAnswer();
  const person = before.people.find(p => p.kind === 'employee' && !p.opensEverything);
  assert.ok(person, 'there is no employee to try a role on');

  const ownBefore = { ...(person.own || {}) };

  try {
    const put = await fetch(`${APP}/api/admin/user-access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        scope: 'user-bulk',
        subject: person.subject,
        permissions: { view_bills: true },
      }),
    });
    assert.equal(put.status, 200, 'the role was refused');
    const answer = await put.json();
    const after = answer.people.find(p => String(p.subject) === String(person.subject));
    assert.equal(after.own?.view_bills, true, 'the role did not take');
    assert.equal(after.access?.view_bills, true, 'the role did not reach the answer in force');
  } finally {
    await fetch(`${APP}/api/admin/user-access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        scope: 'user-bulk',
        subject: person.subject,
        permissions: ownBefore,
      }),
    });
  }

  const { data: back } = await service
    .from('employee_access').select('permissions').eq('subject', String(person.subject)).maybeSingle();
  assert.deepEqual(back?.permissions || {}, ownBefore, 'the role was not put back');
  return true;
});

console.log(`\n${passed} check(s) passed`);

/**
 * The run ends here, on purpose.
 *
 * **This suite talks to the app over `fetch`, and Node keeps that connection
 * open** — so the process would sit there for ever after the last check, and
 * a run that has passed would look like a run that hung. Every other suite
 * that talks to the app ends the same way.
 */
process.exit(process.exitCode || 0);
