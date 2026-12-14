import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { mergeAccess } from '../../../../lib/permissions.js';
import { trimOwnLayer } from '../../../../lib/accessTrim.js';

export async function POST(req) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !anonKey || !serviceKey) {
      return NextResponse.json(
        { error: 'Server configuration error: missing Supabase credentials.' },
        { status: 500 }
      );
    }

    // Verify caller authentication & permissions
    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '');

    if (!token) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false }
    });

    const { data: { user: caller }, error: callerAuthErr } = await userClient.auth.getUser();
    if (callerAuthErr || !caller) {
      return NextResponse.json({ error: 'Invalid authentication session.' }, { status: 401 });
    }

    const { data: callerProfile } = await userClient
      .from('profiles')
      .select('*')
      .eq('id', caller.id)
      .maybeSingle();

    const isAuthorized =
      callerProfile?.is_super_admin ||
      callerProfile?.role === 'super_admin' ||
      callerProfile?.role === 'admin' ||
      callerProfile?.permissions?.manage_users;

    if (!isAuthorized) {
      return NextResponse.json(
        { error: 'Forbidden: only administrators can create new users.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const {
      email,
      password,
      role = 'employee',
      department_scope = 'own_department',
      department = null,
      is_super_admin = false,
      permissions = {},
      display_name = ''
    } = body;

    if (!email || !email.includes('@')) {
      return NextResponse.json({ error: 'Valid email address is required.' }, { status: 400 });
    }

    if (!password || password.length < 6) {
      return NextResponse.json(
        { error: 'Password must be at least 6 characters long.' },
        { status: 400 }
      );
    }

    const cleanedEmail = email.trim().toLowerCase();

    // Only existing super admin can create a new super admin
    if (is_super_admin && !callerProfile?.is_super_admin) {
      return NextResponse.json(
        { error: 'Only a Super Admin can create or promote Super Admin accounts.' },
        { status: 403 }
      );
    }

    // Admin Supabase Client with service_role key
    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });

    // **An employee's account is made from their employee record**, not from
    // here — it is made when their profile is made and they are marked Active,
    // and it is revoked the moment they are moved off it. So this page is for
    // administrators, and an employee on the list cannot be added here.
    const { data: onEmployeeList } = await adminClient
      .from('employees')
      .select('employee_id, name, status')
      .ilike('email', cleanedEmail)
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle();

    if (onEmployeeList) {
      return NextResponse.json(
        {
          error: `${onEmployeeList.name} is on the employee list, so their account is made from their employee record — it is there already, and their access is set in the access matrix.`,
        },
        { status: 400 }
      );
    }

    const finalDisplayName = (display_name || cleanedEmail.split('@')[0]).trim();

    // 1. Create user in Supabase Auth
    let authUserId = null;
    const { data: newAuthUser, error: createAuthErr } = await adminClient.auth.admin.createUser({
      email: cleanedEmail,
      password: password,
      email_confirm: true,
      user_metadata: {
        display_name: finalDisplayName
      }
    });

    if (createAuthErr) {
      // If user already exists in auth, try to find them to link/update profile
      if (createAuthErr.message?.toLowerCase().includes('already') || createAuthErr.status === 422) {
        const { data: listData } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
        const existingAuth = (listData?.users || []).find(u => u.email?.toLowerCase() === cleanedEmail);
        if (existingAuth) {
          authUserId = existingAuth.id;
        } else {
          return NextResponse.json({ error: createAuthErr.message }, { status: 400 });
        }
      } else {
        return NextResponse.json({ error: `Auth error: ${createAuthErr.message}` }, { status: 400 });
      }
    } else {
      authUserId = newAuthUser.user.id;
    }

    // 2. Upsert profile row in `profiles` table
    //
    // **The preset is the person's own layer** — what they have on top of the
    // blanket — so it is written to `employee_access`, and the answer in
    // force (the blanket and the preset together) goes into the profile.
    // That is the same place the matrix writes, so there is one answer and
    // not two.
    const { data: blanketRow } = await adminClient
      .from('access_settings')
      .select('blanket')
      .eq('id', 1)
      .maybeSingle();
    const blanket = blanketRow?.blanket || {};

    // Is this somebody on the employee list? Then their own layer hangs off
    // their employee id, and it is waiting for them either way.
    const { data: matchingEmployee } = await adminClient
      .from('employees')
      .select('employee_id')
      .ilike('email', cleanedEmail)
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle();
    const subject = matchingEmployee?.employee_id
      ? String(matchingEmployee.employee_id)
      : authUserId;

    const own = {};
    for (const [k, v] of Object.entries(permissions || {})) {
      own[k] = v === true;
    }
    // **The own layer is an override, not a copy of the blanket.** What
    // everybody already gets is not written down again — so the blanket keeps
    // governing it, and this account's layer says only what is its own. The
    // answer in force is the same either way; only the wording is shorter.
    const trimmed = trimOwnLayer(blanket, own).own;
    if (Object.keys(trimmed).length > 0) {
      await adminClient.from('employee_access').upsert({
        subject,
        kind: matchingEmployee?.employee_id ? 'employee' : 'account',
        permissions: trimmed,
        updated_at: new Date().toISOString(),
      });
    }

    const profilePayload = {
      id: authUserId,
      email: cleanedEmail,
      display_name: finalDisplayName,
      role: is_super_admin ? 'super_admin' : role,
      department: department || null,
      department_scope,
      is_super_admin: !!is_super_admin,
      // **The answer in force** — the blanket and the account's own layer put
      // together, by the one rule (`mergeAccess`), so it is the same map the
      // matrix would write.
      permissions: is_super_admin ? (permissions || {}) : mergeAccess(blanket, trimmed),
      access_status: 'active',
      updated_at: new Date().toISOString()
    };

    const { data: savedProfile, error: profileErr } = await adminClient
      .from('profiles')
      .upsert(profilePayload, { onConflict: 'id' })
      .select()
      .single();

    if (profileErr) {
      return NextResponse.json(
        { error: `User authenticated, but failed to save profile: ${profileErr.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      message: `User ${cleanedEmail} created successfully.`,
      user: savedProfile
    });
  } catch (err) {
    return NextResponse.json(
      { error: err.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
