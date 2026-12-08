/**
 * app/api/admin/user-access/route.js — what each person may open.
 *
 * The matrix on the settings page sets one person's access to one feature at
 * a time, and this is where it lands. It is a **whole-catalogue** answer: the
 * feature is named by its key, and the answer is written into the person's
 * `permissions` as a plain true or false.
 *
 *   GET     the people and what each of them may open
 *   POST    set one person's access to one feature
 *
 * It needs the permission to change what others may open. The powers that
 * cannot be given away — deleting an employee, overriding a locked bank
 * number — are not in the matrix at all: they are a super admin's alone.
 */

import { NextResponse } from 'next/server';
import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { PERMISSIONS, can } from '../../../../lib/permissions.js';

export const dynamic = 'force-dynamic';

/**
 * The people, and what each of them may open.
 */
export async function GET(req) {
  const { error: denied } = await requirePermission(req, 'manage_user_access');
  if (denied) return denied;

  const { data: profiles, error: readError } = await getSupabase()
    .from('profiles')
    .select('id, email, display_name, role, is_super_admin, department_scope, permissions, access_status')
    .order('is_super_admin', { ascending: false })
    .order('display_name', { ascending: true });
  if (readError) {
    return NextResponse.json({ error: readError.message }, { status: 500 });
  }

  const people = (profiles || []).map(p => ({
    id: p.id,
    name: p.display_name || p.email,
    email: p.email,
    role: p.role,
    isSuperAdmin: p.is_super_admin,
    accessStatus: p.access_status || 'active',
    // What each feature reads as for this person — the answer the catalogue
    // gives, so the matrix shows what is in force and not what was ticked.
    access: Object.keys(PERMISSIONS).reduce((all, key) => {
      all[key] = can(p, key);
      return all;
    }, {}),
  }));

  return NextResponse.json({ people });
}

/**
 * Set one person's access to one feature.
 */
export async function POST(req) {
  const { error: denied } = await requirePermission(req, 'manage_user_access');
  if (denied) return denied;

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'The request could not be read.' }, { status: 400 });
  }

  const userId = String(body?.userId || '');
  const key = String(body?.key || '');
  const allowed = body?.allowed === true;

  if (!userId || !key) {
    return NextResponse.json({ error: 'Who, and what?' }, { status: 400 });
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

  const { data: target, error: readError } = await getSupabase()
    .from('profiles')
    .select('id, is_super_admin, role, permissions')
    .eq('id', userId)
    .maybeSingle();
  if (readError) {
    return NextResponse.json({ error: readError.message }, { status: 500 });
  }
  if (!target) {
    return NextResponse.json({ error: 'There is no such account.' }, { status: 404 });
  }
  if (target.is_super_admin || target.role === 'super_admin' || target.role === 'admin') {
    return NextResponse.json(
      { error: 'An administrator may open everything, so there is nothing to change.' },
      { status: 400 },
    );
  }

  const permissions = { ...(target.permissions || {}), [key]: allowed };
  const { error: writeError } = await getSupabase()
    .from('profiles')
    .update({ permissions, updated_at: new Date().toISOString() })
    .eq('id', userId);
  if (writeError) {
    return NextResponse.json({ error: writeError.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, key, allowed });
}
