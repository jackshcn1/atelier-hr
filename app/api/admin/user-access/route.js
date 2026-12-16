/**
 * app/api/admin/user-access/route.js — who may open what.
 *
 * The matrix on the settings page sets access one cell at a time, and this is
 * where it lands. There are **three levels**, and this route is the only
 * place that knows about them:
 *
 *   the blanket      what every employee gets — `access_settings`
 *   the person's own what one employee has on top of it — `employee_access`
 *   the answer       the two of them put together, written into
 *                    `profiles.permissions` so the routes and the database's
 *                    own checks read one answer
 *
 * The person's own layer wins over the blanket, both ways: it can add access
 * and it can take it away. A key nobody has been told about falls back to
 * the feature's own default.
 *
 *   GET     the blanket, and every person — with their own layer and the
 *           answer in force
 *   POST    set the blanket for one feature, or set one person's own layer
 *
 * The powers that cannot be given away — deleting an employee, overriding a
 * locked bank number — are not settable here at all.
 */

import { NextResponse } from 'next/server';
import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { PERMISSIONS, mergeAccess } from '../../../../lib/permissions.js';
import { trimOwnLayer } from '../../../../lib/accessTrim.js';
import { banUser, unbanUser } from '../../../../lib/employeeAccounts.js';
import { EMPLOYED_STATUSES, hasLeft } from '../../../../lib/employmentStatus.js';

export const dynamic = 'force-dynamic';

/** The blanket, from the one row that holds it. */
async function readBlanket() {
  const { data } = await getSupabase().from('access_settings').select('blanket').eq('id', 1).maybeSingle();
  return data?.blanket || {};
}

/**
 * Write the answer in force into every profile that has one.
 *
 * The two layers are the truth; `profiles.permissions` is the answer the
 * routes read and the database's own checks read, so it is kept in step. An
 * administrator is left alone — they may open everything whatever the matrix
 * says, so their row is not the blanket's business.
 *
 * @returns {Promise<number>} how many profiles were written
 */
async function materialise() {
  const blanket = await readBlanket();
  const { data: own } = await getSupabase().from('employee_access').select('subject, permissions');
  const ownBy = new Map((own || []).map(r => [r.subject, r.permissions || {}]));

  const { data: profiles } = await getSupabase()
    .from('profiles')
    .select('id, employee_id, is_super_admin, role');

  const writes = [];
  for (const p of profiles || []) {
    if (p.is_super_admin || p.role === 'super_admin' || p.role === 'admin') continue;
    const subject = p.employee_id ? p.employee_id : p.id;
    const effective = mergeAccess(blanket, ownBy.get(subject));
    writes.push(
      getSupabase().from('profiles').update({ permissions: effective }).eq('id', p.id),
    );
  }
  await Promise.all(writes);
  return writes.length;
}

/** The people: every employee still employed here, and the accounts that are not one. */
async function readPeople() {
  const [employees, allEmployees, profiles, ownRows] = await Promise.all([
    getSupabase()
      .from('employees')
      .select('employee_id, name, email, phone, designation, department, status')
      .in('status', EMPLOYED_STATUSES)
      .is('deleted_at', null),
    getSupabase()
      .from('employees')
      .select('employee_id, name, email, status')
      .is('deleted_at', null),
    getSupabase()
      .from('profiles')
      .select('id, email, display_name, role, is_super_admin, employee_id, access_status, permissions, department, department_scope'),
    getSupabase().from('employee_access').select('subject, permissions'),
  ]);

  const own = ownRows.data || [];
  const ownBy = new Map((own || []).map(r => [r.subject, r.permissions || {}]));
  const people = [];
  const taken = new Set();

  const opensEverything = (p) => Boolean(
    p?.is_super_admin || p?.role === 'admin' || p?.role === 'super_admin',
  );

  // Every employee still employed here is here, whether or not they have ever
  // signed in — an employee on notice included, because they are still here.
  for (const e of employees.data || []) {
    const subject = e.employee_id;
    taken.add(String(subject));
    // The account, if this employee has one.
    const profile = (profiles.data || []).find(
      p => (p.employee_id && String(p.employee_id) === String(subject))
        || (p.email && e.email && p.email.toLowerCase() === e.email.toLowerCase()),
    );
    people.push({
      subject: String(subject),
      kind: 'employee',
      // **An administrator is shown with the administrators**, whatever their
      // employee record says — one person, one place.
      group: opensEverything(profile) ? 'admin' : 'employee',
      name: e.name || e.email || `Employee ${subject}`,
      email: e.email || null,
      department: e.department || null,
      designation: e.designation || null,
      employeeId: subject,
      profileId: profile?.id || null,
      hasAccount: Boolean(profile),
      isSuperAdmin: Boolean(profile?.is_super_admin),
      opensEverything: opensEverything(profile),
      accessStatus: profile?.access_status || 'active',
      own: ownBy.get(String(subject)) || {},
    });
  }

  // And the accounts that are not an employee still employed here — the super
  // admins, and anyone whose own row is on the books but who has left.
  const leftById = new Map((allEmployees.data || []).map(e => [String(e.employee_id), e]));
  for (const p of profiles.data || []) {
    if (p.employee_id && taken.has(String(p.employee_id))) continue;

    // Is this account somebody who has left? Then it is shown as such, and
    // not as an administrator.
    const emp = p.employee_id ? leftById.get(String(p.employee_id)) : null;
    const isPast = Boolean(emp && hasLeft(emp.status));

    people.push({
      subject: String(p.id),
      kind: 'account',
      group: isPast ? 'past' : 'admin',
      name: p.display_name || emp?.name || p.email || 'Account',
      email: p.email || null,
      department: p.department || emp?.department || null,
      designation: emp?.designation || null,
      employeeId: p.employee_id || null,
      profileId: p.id,
      departmentScope: p.department_scope || 'own_department',
      hasAccount: true,
      isSuperAdmin: Boolean(p.is_super_admin),
      opensEverything: opensEverything(p),
      accessStatus: p.access_status || 'active',
      own: ownBy.get(String(p.id)) || {},
    });
  }

  return people;
}

/**
 * The blanket, and every person with the answer in force.
 *
 * The route answers with this after every change, so the matrix never has to
 * ask twice — one request changes the answer and brings the new one back.
 */
async function readTheAnswer() {
  const blanket = await readBlanket();
  const people = await readPeople();
  const answered = people.map((person) => {
    const effective = mergeAccess(blanket, person.own);
    const access = Object.keys(PERMISSIONS).reduce((all, key) => {
      all[key] = person.opensEverything ? true : effective[key] === true;
      return all;
    }, {});
    return { ...person, access };
  });
  return { blanket, people: answered };
}

/**
 * The people, and what each of them may open.
 */
export async function GET(req) {
  const { denied } = await requirePermission(req, 'manage_user_access');
  if (denied) return denied;

  return NextResponse.json(await readTheAnswer());
}

/**
 * Set the blanket, or set one person's own layer.
 */
export async function POST(req) {
  const { denied } = await requirePermission(req, 'manage_user_access');
  if (denied) return denied;

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'The request could not be read.' }, { status: 400 });
  }

  const scope = String(body?.scope || '');
  const key = String(body?.key || '');
  const allowed = body?.allowed === true ? true : body?.allowed === false ? false : null;

  // **Two scopes do not name a feature.** One puts a whole role on a person,
  // and one opens or closes an account — so the question "which feature?" is
  // only asked of the scopes that answer it. Asking it of all of them meant
  // those two could never be reached at all.
  const needsKey = scope === 'blanket' || scope === 'user';

  if (needsKey) {
    if (!key) {
      return NextResponse.json({ error: 'Which feature?' }, { status: 400 });
    }
    const known = PERMISSIONS[key];
    if (!known) {
      return NextResponse.json({ error: 'That is not a feature of this site.' }, { status: 400 });
    }
    if (known.adminOnly) {
      return NextResponse.json(
        { error: 'That one belongs to a super admin alone.' },
        { status: 403 },
      );
    }
  }

  // ---- the blanket ---------------------------------------------------------
  if (scope === 'blanket') {
    if (allowed === null) {
      return NextResponse.json({ error: 'The blanket says yes or no.' }, { status: 400 });
    }
    const current = await readBlanket();
    const blanket = { ...current, [key]: allowed };
    await getSupabase()
      .from('access_settings')
      .update({ blanket, updated_at: new Date().toISOString() })
      .eq('id', 1);
    await materialise();
    const answer = await readTheAnswer();
    return NextResponse.json({ ok: true, scope, key, allowed, ...answer });
  }

  // ---- one person, the whole of their layer at once -------------------------
  // This is what the Accounts page's role presets use: the preset **is** the
  // person's own layer, so it replaces what was there.
  if (scope === 'user-bulk') {
    const subject = String(body?.subject || '');
    const asked = body?.permissions;
    if (!subject || !asked || typeof asked !== 'object') {
      return NextResponse.json({ error: 'Who, and what?' }, { status: 400 });
    }
    const people = await readPeople();
    const person = people.find(
      p => String(p.subject) === subject || String(p.profileId || '') === subject,
    );
    if (!person) {
      return NextResponse.json({ error: 'There is no such person.' }, { status: 404 });
    }
    if (person.opensEverything) {
      return NextResponse.json(
        { error: 'An administrator may open everything, so there is nothing to change.' },
        { status: 400 },
      );
    }
    // **The row is keyed on the subject**, not on whatever the caller used to
    // name the person — so the same person is always found in the same place.
    const rowKey = String(person.subject);
    // The powers that cannot be given away are not in a preset either.
    const given = {};
    for (const [k, v] of Object.entries(asked)) {
      if (!PERMISSIONS[k] || PERMISSIONS[k].adminOnly) continue;
      given[k] = v === true;
    }
    // **The own layer is an override, not a copy of the blanket.** What
    // everybody already gets is not written down again — so the blanket keeps
    // governing it, and this person's layer says only what is theirs. The
    // answer in force is the same either way; only the wording is shorter.
    const own = trimOwnLayer(await readBlanket(), given).own;
    if (Object.keys(own).length === 0) {
      await getSupabase().from('employee_access').delete().eq('subject', rowKey);
    } else {
      await getSupabase().from('employee_access').upsert({
        subject: rowKey,
        kind: person.kind,
        permissions: own,
        updated_at: new Date().toISOString(),
      });
    }
    await materialise();
    const answer = await readTheAnswer();
    return NextResponse.json({ ok: true, scope, subject, ...answer });
  }

  // ---- open or close an account, and sign them out while they are in ----
  //
  // Revoking access is not only a matter of the flag: the person must be
  // **signed out**, and the way to do that is to end the sessions they are
  // holding. A ban does it in one move — every session they have, at once.
  if (scope === 'access-status') {
    const subject = String(body?.subject || '');
    const status = String(body?.status || '');
    if (!subject) {
      return NextResponse.json({ error: 'Who?' }, { status: 400 });
    }
    if (!['active', 'revoked', 'inactive'].includes(status)) {
      return NextResponse.json({ error: 'Open or closed?' }, { status: 400 });
    }

    const people = await readPeople();
    // **A person may be named either way** — by the subject the answer in
    // force is keyed on (the employee id for an employee), or by their
    // profile id. Both are asked for in different places.
    const person = people.find(
      p => String(p.subject) === subject || String(p.profileId || '') === subject,
    );
    if (!person) {
      return NextResponse.json({ error: 'There is no such person.' }, { status: 404 });
    }
    if (!person.profileId) {
      return NextResponse.json(
        { error: 'That person has no account yet, so there is nothing to close.' },
        { status: 400 },
      );
    }
    if (person.isSuperAdmin) {
      return NextResponse.json(
        { error: 'The primary Super Admin account cannot be closed.' },
        { status: 403 },
      );
    }

    await getSupabase()
      .from('profiles')
      .update({ access_status: status, updated_at: new Date().toISOString() })
      .eq('id', person.profileId);

    // And the sessions go.
    await (status === 'active' ? unbanUser(getSupabase(), person.profileId) : banUser(getSupabase(), person.profileId));

    const answer = await readTheAnswer();
    return NextResponse.json({ ok: true, scope, subject, status, ...answer });
  }

  // ---- one person ----------------------------------------------------------
  if (scope !== 'user') {
    return NextResponse.json({ error: 'The blanket, or one person?' }, { status: 400 });
  }

  const subject = String(body?.subject || '');
  if (!subject) {
    return NextResponse.json({ error: 'Who?' }, { status: 400 });
  }

  const people = await readPeople();
  const person = people.find(
    p => String(p.subject) === subject || String(p.profileId || '') === subject,
  );
  if (!person) {
    return NextResponse.json({ error: 'There is no such person.' }, { status: 404 });
  }
  if (person.opensEverything) {
    return NextResponse.json(
      { error: 'An administrator may open everything, so there is nothing to change.' },
      { status: 400 },
    );
  }

  // **The row is keyed on the subject**, not on whatever the caller used to
  // name the person.
  const rowKey = String(person.subject);

  const { data: row } = await getSupabase()
    .from('employee_access')
    .select('permissions')
    .eq('subject', rowKey)
    .maybeSingle();

  const own = { ...(row?.permissions || {}) };
  if (allowed === null) {
    delete own[key];                     // back to the blanket
  } else {
    own[key] = allowed;
  }

  // Nothing of their own left? Then there is no row to keep — the blanket is
  // the whole of their answer, and an empty row would only be clutter.
  if (Object.keys(own).length === 0) {
    await getSupabase().from('employee_access').delete().eq('subject', rowKey);
  } else {
    await getSupabase().from('employee_access').upsert({
      subject: rowKey,
      kind: person.kind,
      permissions: own,
      updated_at: new Date().toISOString(),
    });
  }
  await materialise();
  const answer = await readTheAnswer();

  return NextResponse.json({ ok: true, scope, subject, key, allowed, ...answer });
}
