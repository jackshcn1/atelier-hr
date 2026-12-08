/**
 * app/api/employees/access/route.js — the employee's account, put right.
 *
 * The employee page writes the employee record, and this puts the **account**
 * in step with it: the account is made when the employee becomes part of the
 * team, and the access is revoked — and the person signed out — the moment
 * they have left.
 *
 * The rule itself lives in `lib/employeeAccounts.js`, and the database's own
 * trigger holds it too. This route is the one that can reach the sessions,
 * because a ban is what actually ends them.
 */

import { NextResponse } from 'next/server';
import { profileFromRequest } from '../../../../lib/access.js';
import { can } from '../../../../lib/permissions.js';
import { syncEmployeeAccount, syncAllEmployeeAccounts } from '../../../../lib/employeeAccounts.js';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  const profile = await profileFromRequest(req);
  if (!profile) {
    return NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });
  }
  if (profile.access_status === 'revoked' || profile.access_status === 'inactive') {
    return NextResponse.json(
      { error: 'Your access has been revoked. Please sign in again.', signOut: true },
      { status: 401 },
    );
  }

  // Managing accounts is an administrator's work, and so is changing an
  // employee's status — either one is enough.
  const may = can(profile, 'manage_users')
    || can(profile, 'manage_user_access')
    || can(profile, 'edit_employees');
  if (!may) {
    return NextResponse.json(
      { error: 'You do not have access to user management. Ask an administrator for it.' },
      { status: 403 },
    );
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'The request could not be read.' }, { status: 400 });
  }

  try {
    if (body?.all === true) {
      const result = await syncAllEmployeeAccounts();
      return NextResponse.json(result);
    }

    // One employee, or a batch — the bulk import makes several at once.
    const ids = Array.isArray(body?.employee_ids) && body.employee_ids.length
      ? body.employee_ids.map(String).filter(Boolean)
      : [String(body?.employee_id || '')].filter(Boolean);

    if (!ids.length) {
      return NextResponse.json({ error: 'Which employee?' }, { status: 400 });
    }

    let made = 0;
    let revoked = 0;
    const details = [];

    for (const id of ids) {
      const result = await syncEmployeeAccount(id);
      if (!result.ok) {
        details.push({ employee_id: id, ok: false, reason: result.reason });
        continue;
      }
      if (result.revoked) revoked += 1;
      else if (result.hadAccount) made += 1;
      details.push({ employee_id: id, ok: true, revoked: result.revoked, note: result.note || null });
    }

    return NextResponse.json({ ok: true, made, revoked, details });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || 'The account could not be prepared.' },
      { status: 500 },
    );
  }
}
