/**
 * lib/employeeAccounts.js — the employee's own record decides who may sign in.
 *
 * The owner asked for this, and it is one rule in one place:
 *
 *   - An employee is made a user **when their profile is made and marked
 *     Active** — the account is there before they arrive, so their access can
 *     be set before they arrive too.
 *   - **The moment they are moved off Active, their access is revoked** and
 *     they are signed out, whether they are looking at the page or not.
 *   - **Only an Active employee with an email on file may ask for a login
 *     code.** Anybody else is told they are not a member of the organisation.
 *
 * **The employees table is the truth.** Not the accounts table, and not the
 * list of who happens to have signed in — those are consequences. So the rule
 * is also written as a trigger on `employees`, which means it holds however
 * the row was written: the employee page, the exit-clearance page, the bulk
 * import, or a script at three in the morning.
 *
 * **A forced sign-out is a ban.** Supabase holds the sessions, and a ban ends
 * every session that user has, at once — not just the next page they open.
 * The access check on the server refuses them in the meantime, so a revoked
 * employee cannot read anything even in the moment before the ban lands.
 */

import { getSupabase } from './supabaseServer.js';
import { mergeAccess } from './permissions.js';

/**
 * **The one line to change if a notice-period employee should keep signing in.**
 *
 * The owner's words were *"the moment they are moved from active state, their
 * access needs to be revoked"* — so anything that is not Active revokes, and
 * "Serving Notice Period" is one of those. An employee on notice is still
 * employed, so this is the line to change if they should keep their payslips:
 *
 *     export const STATUSES_THAT_REVOKE = ['exited'];
 *
 * The database trigger does the same thing, so both are changed together.
 */
export const STATUSES_THAT_REVOKE = ['on-notice', 'exited'];

/**
 * Is this employee's access revoked?
 *
 * @param {object|null} employee — a row from `employees`
 * @returns {boolean}
 */
export function accessRevoked(employee) {
  if (!employee) return true;
  if (employee.deleted_at) return true;
  return STATUSES_THAT_REVOKE.includes(String(employee.status || '').toLowerCase());
}

/** The answer in force — the blanket and the person's own layer together. */
async function effectivePermissions(supabase, subject) {
  const { data: blanketRow } = await supabase
    .from('access_settings')
    .select('blanket')
    .eq('id', 1)
    .maybeSingle();
  const blanket = blanketRow?.blanket || {};

  const { data: ownRow } = await supabase
    .from('employee_access')
    .select('permissions')
    .eq('subject', String(subject))
    .maybeSingle();

  return mergeAccess(blanket, ownRow?.permissions || {});
}

/** The profile of this employee, by employee id, or failing that by email. */
async function findProfile(supabase, employee) {
  const { data } = await supabase
    .from('profiles')
    .select('*')
    .eq('employee_id', employee.employee_id)
    .maybeSingle();
  if (data) return data;

  const email = String(employee.email || '').trim().toLowerCase();
  if (!email) return null;

  const { data: byEmail } = await supabase
    .from('profiles')
    .select('*')
    .ilike('email', email)
    .maybeSingle();
  return byEmail || null;
}

/** The auth user with this email, if there is one. */
async function findAuthUserByEmail(supabase, email) {
  const { data, error } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) return null;
  return (data?.users || []).find(
    u => String(u.email || '').trim().toLowerCase() === email,
  ) || null;
}

/** The auth user behind a profile. */
async function findAuthUserById(supabase, id) {
  const { data, error } = await supabase.auth.admin.getUserById(id);
  if (error) return null;
  return data?.user || null;
}

/**
 * End every session this person has.
 *
 * A ban is what makes a signed-in employee actually *out*: the sessions they
 * are holding stop working at once, rather than at their next click.
 *
 * @param {object} supabase
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
export async function banUser(supabase, userId) {
  if (!userId) return false;
  const { error } = await supabase.auth.admin.updateUserById(userId, {
    ban_duration: '8760h',
  });
  return !error;
}

/**
 * Let the person back in: the ban is lifted.
 *
 * @param {object} supabase
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
export async function unbanUser(supabase, userId) {
  if (!userId) return false;
  const { error } = await supabase.auth.admin.updateUserById(userId, {
    ban_duration: 'none',
  });
  return !error;
}

/**
 * Make sure this employee has an account, and that the account agrees with
 * the employee record.
 *
 * **One call, both directions.** Whether the employee has just been made
 * Active or has just been moved off it, the same function puts the world
 * right — so there is one rule and not two that can disagree.
 *
 * @param {string} employeeId
 * @returns {Promise<{ok: boolean, revoked: boolean, hadAccount: boolean, note?: string, reason?: string}>}
 */
export async function syncEmployeeAccount(employeeId) {
  const supabase = getSupabase();

  const { data: employee, error: empErr } = await supabase
    .from('employees')
    .select('employee_id, name, email, department, designation, status, deleted_at')
    .eq('employee_id', String(employeeId))
    .maybeSingle();

  if (empErr) return { ok: false, revoked: false, hadAccount: false, reason: empErr.message };
  if (!employee) return { ok: false, revoked: false, hadAccount: false, reason: 'no_employee' };

  const email = String(employee.email || '').trim().toLowerCase();
  const revoked = accessRevoked(employee);

  let profile = await findProfile(supabase, employee);
  let authUser = profile ? await findAuthUserById(supabase, profile.id) : null;

  // An account with no profile row — rare, but it happens when an account was
  // made before the trigger was in place. Find it by email and link it.
  if (!authUser && email) {
    const found = await findAuthUserByEmail(supabase, email);
    if (found) authUser = found;
  }

  // ---- moved off Active: the access is revoked, and they are signed out ----
  if (revoked) {
    if (profile) {
      await supabase
        .from('profiles')
        .update({ access_status: 'revoked', updated_at: new Date().toISOString() })
        .eq('id', profile.id);
    }
    if (authUser) await banUser(supabase, authUser.id);
    return { ok: true, revoked: true, hadAccount: Boolean(profile || authUser) };
  }

  // ---- Active: the account is made, and it agrees with the record ----
  if (!email || !email.includes('@')) {
    // Active, but no email on file — so there is nothing to sign in with.
    // The access is still theirs; there is simply no door to come in by yet.
    if (profile) {
      await supabase
        .from('profiles')
        .update({ access_status: 'active', updated_at: new Date().toISOString() })
        .eq('id', profile.id);
    }
    return { ok: true, revoked: false, hadAccount: Boolean(profile), note: 'no_email' };
  }

  let userId = authUser?.id || null;

  if (!userId) {
    // The account is made here, so it is there before the employee arrives —
    // and their access can be set before they arrive too.
    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { display_name: employee.name || null },
    });
    if (createErr) {
      // It may already exist after all — look it up and carry on.
      const found = await findAuthUserByEmail(supabase, email);
      if (!found) {
        return { ok: false, revoked: false, hadAccount: false, reason: createErr.message };
      }
      userId = found.id;
    } else {
      userId = created.user.id;
    }
  }

  // The email on the account follows the email on the employee record.
  if (authUser?.email && String(authUser.email).toLowerCase() !== email) {
    await supabase.auth.admin.updateUserById(userId, { email, email_confirm: true });
  }

  // The profile is brought into step with the record.
  profile = profile || (await findProfile(supabase, employee));
  if (profile) {
    const permissions = await effectivePermissions(supabase, employee.employee_id);
    await supabase
      .from('profiles')
      .update({
        email,
        employee_id: employee.employee_id,
        display_name: employee.name || profile.display_name,
        department: employee.department || profile.department,
        access_status: 'active',
        permissions,
        updated_at: new Date().toISOString(),
      })
      .eq('id', profile.id);
  } else {
    // No profile at all — the sign-up trigger writes one, but a row is written
    // here too so the account is never left without an answer.
    const permissions = await effectivePermissions(supabase, employee.employee_id);
    await supabase.from('profiles').upsert({
      id: userId,
      email,
      employee_id: employee.employee_id,
      display_name: employee.name || null,
      department: employee.department || null,
      role: 'employee',
      department_scope: 'own_department',
      access_status: 'active',
      permissions,
      updated_at: new Date().toISOString(),
    });
  }

  // And the ban is lifted, if there was one.
  await unbanUser(supabase, userId);

  return { ok: true, revoked: false, hadAccount: true, userId };
}

/**
 * Put every employee right — the accounts that should exist, and the access
 * that should be revoked.
 *
 * Used to bring the books up to date in one go, and by the script that does
 * the same thing after a change.
 *
 * @returns {Promise<{ok: boolean, made: number, revoked: number, failed: number, details: Array<object>}>}
 */
export async function syncAllEmployeeAccounts() {
  const supabase = getSupabase();
  const { data: employees, error } = await supabase
    .from('employees')
    .select('employee_id, name, email, status, deleted_at')
    .is('deleted_at', null);

  if (error) throw new Error(error.message);

  let made = 0;
  let revoked = 0;
  let failed = 0;
  const details = [];

  for (const employee of employees || []) {
    const result = await syncEmployeeAccount(employee.employee_id);
    if (!result.ok) {
      failed += 1;
      details.push({ employee_id: employee.employee_id, name: employee.name, ok: false, reason: result.reason });
      continue;
    }
    if (result.revoked) revoked += 1;
    else if (result.hadAccount) made += 1;
    details.push({
      employee_id: employee.employee_id,
      name: employee.name,
      ok: true,
      revoked: result.revoked,
      note: result.note || null,
    });
  }

  return { ok: true, made, revoked, failed, details };
}

/**
 * May this email ask for a login code?
 *
 * The answer is yes for **an Active employee with an email on file** and for
 * **an account that is already on the books and still active** — an
 * administrator, whose account is not made from an employee record.
 *
 * Anybody else is told they are not a member of the organisation.
 *
 * **The account is made here**, if the employee is Active and has no account
 * yet — so the door is open before they knock, and closed for everybody who
 * is not on the list.
 *
 * @param {string} email
 * @returns {Promise<{ok: boolean, code: string, name?: string, kind?: string, message?: string}>}
 */
export async function membershipFor(email) {
  const supabase = getSupabase();
  const wanted = String(email || '').trim().toLowerCase();

  if (!wanted || !wanted.includes('@')) {
    return { ok: false, code: 'bad_email' };
  }

  const { data: employees } = await supabase
    .from('employees')
    .select('employee_id, name, email, status, deleted_at')
    .is('deleted_at', null);

  const employee = (employees || []).find(
    e => String(e.email || '').trim().toLowerCase() === wanted,
  );

  if (employee) {
    if (accessRevoked(employee)) {
      return { ok: false, code: 'revoked', name: employee.name };
    }
    const result = await syncEmployeeAccount(employee.employee_id);
    if (!result.ok) {
      return {
        ok: false,
        code: 'error',
        name: employee.name,
        message: result.reason || 'The account could not be prepared.',
      };
    }
    return { ok: true, code: 'ok', name: employee.name, kind: 'employee' };
  }

  // An account that is already on the books — an administrator, or somebody
  // who was made an employee before this rule existed.
  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, email, display_name, access_status, is_super_admin, role, employee_id');

  const profile = (profiles || []).find(
    p => String(p.email || '').trim().toLowerCase() === wanted,
  );

  if (profile) {
    if (profile.access_status && profile.access_status !== 'active') {
      return { ok: false, code: 'revoked', name: profile.display_name || profile.email };
    }
    return {
      ok: true,
      code: 'ok',
      name: profile.display_name || profile.email,
      kind: profile.is_super_admin ? 'admin' : 'account',
    };
  }

  return { ok: false, code: 'not_member' };
}
