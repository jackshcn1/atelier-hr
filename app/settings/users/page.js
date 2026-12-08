'use client';

/**
 * app/settings/users/page.js — the administrators.
 *
 * The owner asked for this page to be about administrators, and the employees
 * to be somewhere else. That is the shape:
 *
 *   **Administrators** — the accounts that are not made from an employee
 *   record. They are added here, given a role preset, and revoked here.
 *
 *   **Employee accounts** — made automatically from the employee's own record
 *   when their profile is made and they are marked Active, and revoked the
 *   moment they are moved off it. They are shown here so the owner can see
 *   who can sign in, but **they are not managed from this page** — their
 *   access is set in the access matrix, and their standing comes from their
 *   employee record.
 *
 * **There is no Save button for access.** A tick in the matrix is saved the
 * moment it is clicked, and the matrix says so. The one Save button here
 * belongs to the department scope, which is the account's own field.
 */

import { useState, useEffect, useMemo, Suspense } from 'react';
import Link from 'next/link';
import { createClient } from '../../../lib/supabaseClient';
import { PRESETS } from '../../../lib/permissions.js';

function AdministratorsContent() {
  const supabase = createClient();

  const [people, setPeople] = useState([]);
  const [currentUserProfile, setCurrentUserProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Create an administrator.
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserPreset, setNewUserPreset] = useState('employee');
  const [newUserScope, setNewUserScope] = useState('own_department');
  const [newUserMakeSuper, setNewUserMakeSuper] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);

  // The department scope of each administrator, edited in place.
  const [scopeEdit, setScopeEdit] = useState({});

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    setLoading(true);
    setError('');

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: myProfile } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
        setCurrentUserProfile(myProfile);
      }

      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin/user-access', {
        headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {},
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'The accounts could not be read.');

      setPeople(d.people || []);

      const scopes = {};
      for (const p of d.people || []) {
        scopes[p.profileId || p.subject] = p.departmentScope || 'own_department';
      }
      setScopeEdit(scopes);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const admins = useMemo(() => people.filter(p => p.group === 'admin'), [people]);
  const employees = useMemo(() => people.filter(p => p.group === 'employee'), [people]);
  const past = useMemo(() => people.filter(p => p.group === 'past'), [people]);

  const noEmail = useMemo(() => employees.filter(p => !p.email).length, [employees]);
  const revoked = useMemo(
    () => employees.filter(p => p.accessStatus && p.accessStatus !== 'active').length,
    [employees],
  );

  /** Create an administrator. */
  async function handleCreateUser(e) {
    e.preventDefault();
    if (!newUserEmail || !newUserEmail.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!newUserPassword || newUserPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setCreatingUser(true);
    setError('');
    setMessage('');

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const preset = PRESETS[newUserPreset] || PRESETS.employee;

      const res = await fetch('/api/admin/create-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session ? { 'Authorization': `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          email: newUserEmail.trim(),
          password: newUserPassword,
          display_name: newUserName.trim() || undefined,
          role: newUserMakeSuper ? 'super_admin' : preset.role,
          department_scope: newUserScope,
          is_super_admin: newUserMakeSuper,
          permissions: preset.perms || {},
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to create the account.');

      setMessage(`✓ Administrator ${newUserEmail} created.`);
      setNewUserEmail('');
      setNewUserPassword('');
      setNewUserName('');
      setNewUserPreset('employee');
      setNewUserMakeSuper(false);
      setShowCreateForm(false);
      await loadData();
    } catch (err) {
      setError(err.message || 'Error creating the account.');
    } finally {
      setCreatingUser(false);
    }
  }

  /**
   * Open an account, or close it.
   *
   * **Closing it signs them out.** A ban ends every session they are holding,
   * at once — so they are not still on the payroll page when their access is
   * taken away.
   */
  async function setAccessStatus(person, status) {
    if (status === 'revoked') {
      const who = person.name || person.email;
      if (!window.confirm(`Revoke all access for ${who}? They will be signed out immediately.`)) return;
    }

    setSavingId(person.subject);
    setError('');
    setMessage('');

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin/user-access', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session ? { 'Authorization': `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ scope: 'access-status', subject: person.subject, status }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'That could not be saved.');
      if (d.people) setPeople(d.people);

      setMessage(status === 'active'
        ? `✓ ${person.name} can sign in again.`
        : `✓ ${person.name}'s access is revoked, and they have been signed out.`);
      setTimeout(() => setMessage(''), 4000);
      await loadData();
    } catch (err) {
      setError(err.message || 'That could not be saved.');
    } finally {
      setSavingId(null);
    }
  }

  /** Promote an account to Super Admin. */
  async function handlePromoteToSuperAdmin(person) {
    if (!currentUserProfile?.is_super_admin) {
      setError('Only an existing Super Admin can promote accounts.');
      return;
    }
    if (!window.confirm(`Promote ${person.name} to Super Admin? They will receive full unrestricted access.`)) {
      return;
    }

    setSavingId(person.subject);
    setError('');
    setMessage('');

    const { error: err } = await supabase.from('profiles').update({
      is_super_admin: true,
      role: 'super_admin',
      permissions: { ...PRESETS.super_admin.perms },
      updated_at: new Date().toISOString(),
    }).eq('id', person.profileId);

    setSavingId(null);
    if (err) {
      setError(err.message);
    } else {
      setMessage(`✓ ${person.name} is now a Super Admin.`);
      await loadData();
    }
  }

  /** The department scope — the account's own field, so it has a Save. */
  async function saveScope(person) {
    const scope = scopeEdit[person.profileId || person.subject] || 'own_department';
    setSavingId(person.subject);
    setError('');
    setMessage('');

    const { error: err } = await supabase.from('profiles').update({
      department_scope: scope,
      updated_at: new Date().toISOString(),
    }).eq('id', person.profileId);

    setSavingId(null);
    if (err) {
      setError(err.message);
    } else {
      setMessage(`✓ ${person.name}'s department scope saved.`);
      setTimeout(() => setMessage(''), 4000);
    }
  }

  return (
    <div className="pb-20">
      <div className="page-head">
        <div>
          <h1 className="page-title">Administrators</h1>
          <p className="page-purpose">
            The accounts that are not made from an employee record. Employee
            accounts are made from the employee&rsquo;s own record, and their
            access is set in the access matrix.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button onClick={() => setShowCreateForm(o => !o)} className="btn-primary">
            {showCreateForm ? 'Cancel' : '+ Add an administrator'}
          </button>
          <Link href="/settings?tab=users" className="btn-secondary">
            The access matrix
          </Link>
        </div>
      </div>

      {message && (
        <div className="mb-6 rounded-card border border-good/30 bg-good-wash px-4 py-3 text-sm text-good">
          {message}
        </div>
      )}
      {error && (
        <div className="mb-6 rounded-card border border-bad/30 bg-bad-wash px-4 py-3 text-sm text-bad">
          {error}
        </div>
      )}

      {/* ---- Add an administrator ---------------------------------------- */}
      {showCreateForm && (
        <form onSubmit={handleCreateUser} className="panel panel-body mb-8 animate-settle">
          <div className="flex items-baseline justify-between border-b border-rule-soft pb-4 mb-6">
            <h2 className="panel-title">Add an administrator</h2>
            <span className="text-xs text-ink-muted">Creates both login credentials and access profile</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            <div>
              <label className="field-label">Email address *</label>
              <input
                type="email"
                required
                value={newUserEmail}
                onChange={e => setNewUserEmail(e.target.value)}
                placeholder="colleague@atelier.com"
                className="field"
              />
            </div>

            <div>
              <label className="field-label">Password * (min 6 chars)</label>
              <input
                type="text"
                required
                value={newUserPassword}
                onChange={e => setNewUserPassword(e.target.value)}
                placeholder="Temporary login password"
                className="field"
              />
            </div>

            <div>
              <label className="field-label">Display name</label>
              <input
                type="text"
                value={newUserName}
                onChange={e => setNewUserName(e.target.value)}
                placeholder="e.g. Rishab Menon"
                className="field"
              />
            </div>

            <div>
              <label className="field-label">Role preset</label>
              <select
                value={newUserPreset}
                onChange={e => setNewUserPreset(e.target.value)}
                className="field"
              >
                {Object.entries(PRESETS)
                  .filter(([k]) => k !== 'super_admin')
                  .map(([k, p]) => (
                    <option key={k} value={k}>{p.label}</option>
                  ))}
              </select>
            </div>

            <div>
              <label className="field-label">Department access scope</label>
              <select
                value={newUserScope}
                onChange={e => setNewUserScope(e.target.value)}
                className="field"
              >
                <option value="own_department">Own Department Only</option>
                <option value="all_departments">All Departments (Company-wide)</option>
              </select>
            </div>

            {currentUserProfile?.is_super_admin && (
              <div className="flex items-center pt-6">
                <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-accent">
                  <input
                    type="checkbox"
                    checked={newUserMakeSuper}
                    onChange={e => setNewUserMakeSuper(e.target.checked)}
                    className="rounded border-rule text-accent focus:ring-accent"
                  />
                  <span>Make Super Admin (Full master rights)</span>
                </label>
              </div>
            )}
          </div>

          <div className="mt-6 flex justify-end gap-3 border-t border-rule-soft pt-4">
            <button type="button" onClick={() => setShowCreateForm(false)} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={creatingUser} className="btn-primary">
              {creatingUser ? 'Creating...' : 'Create administrator'}
            </button>
          </div>
        </form>
      )}

      {/* ---- The figures --------------------------------------------------- */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
        <div className="panel p-4">
          <div className="text-2xs font-medium uppercase tracking-wide text-ink-muted">Administrators</div>
          <div className="text-2xl font-serif mt-1 text-ink">{admins.length}</div>
        </div>
        <div className="panel p-4">
          <div className="text-2xs font-medium uppercase tracking-wide text-ink-muted">Employee accounts</div>
          <div className="text-2xl font-serif mt-1 text-ink">{employees.length}</div>
        </div>
        <div className="panel p-4">
          <div className="text-2xs font-medium uppercase tracking-wide text-warn">No email on file</div>
          <div className="text-2xl font-serif mt-1 text-warn">{noEmail}</div>
        </div>
        <div className="panel p-4">
          <div className="text-2xs font-medium uppercase tracking-wide text-bad">Revoked</div>
          <div className="text-2xl font-serif mt-1 text-bad">{revoked}</div>
        </div>
      </div>

      {loading ? (
        <div className="panel panel-body text-center py-16">
          <p className="text-sm text-ink-muted">Loading the accounts…</p>
        </div>
      ) : (
        <>
          {/* ---- The administrators --------------------------------------- */}
          <h2 className="panel-title mb-1">The administrators</h2>
          <p className="text-sm text-ink-muted mb-4">
            An administrator may open everything, so there is nothing to set
            for them in the matrix — their column is locked.
          </p>

          {admins.length === 0 ? (
            <div className="note mb-10">There are no administrator accounts yet.</div>
          ) : (
            <div className="flex flex-col gap-3 mb-10">
              {admins.map(person => {
                const isSuperAdmin = person.isSuperAdmin;
                const isClosed = person.accessStatus && person.accessStatus !== 'active';
                const scope = scopeEdit[person.profileId || person.subject] || 'own_department';

                return (
                  <div
                    key={person.subject}
                    className={`panel overflow-hidden ${
                      isSuperAdmin ? 'border-accent/40 bg-surface' : isClosed ? 'opacity-70 bg-page' : 'bg-surface'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4 p-4">
                      <div className="flex items-center gap-3 flex-1 min-w-[16rem]">
                        <div>
                          {isSuperAdmin ? (
                            <span className="pill-good font-semibold">Super Admin</span>
                          ) : isClosed ? (
                            <span className="pill-bad">Access revoked</span>
                          ) : (
                            <span className="pill-warn">Administrator</span>
                          )}
                        </div>
                        <div>
                          <div className="text-sm font-medium text-ink">{person.name}</div>
                          <div className="text-xs text-ink-muted mt-0.5">
                            {person.email || '—'}
                            {person.department ? ` · ${person.department}` : ''}
                            {scope === 'all_departments' && (
                              <span className="text-accent ml-2 font-medium">[All Depts]</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {!isClosed && !isSuperAdmin && (
                          <button
                            type="button"
                            onClick={() => setAccessStatus(person, 'revoked')}
                            disabled={savingId === person.subject}
                            className="btn-quiet text-bad hover:bg-bad-wash text-xs px-2.5 py-1"
                          >
                            Revoke access
                          </button>
                        )}

                        {currentUserProfile?.is_super_admin && !isSuperAdmin && (
                          <button
                            type="button"
                            onClick={() => handlePromoteToSuperAdmin(person)}
                            disabled={savingId === person.subject}
                            className="btn-secondary text-accent text-xs px-2.5 py-1"
                          >
                            Make Super Admin
                          </button>
                        )}

                        {isClosed && (
                          <button
                            type="button"
                            onClick={() => setAccessStatus(person, 'active')}
                            disabled={savingId === person.subject}
                            className="btn-secondary text-good text-xs px-2.5 py-1"
                          >
                            Let them back in
                          </button>
                        )}
                      </div>
                    </div>

                    {/* The department scope — the account's own field. */}
                    {!isSuperAdmin && (
                      <div className="border-t border-rule-soft bg-page px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-5 text-sm text-ink">
                          <span className="text-xs uppercase tracking-wide text-ink-muted">Department scope</span>
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="radio"
                              name={`scope-${person.subject}`}
                              checked={scope !== 'all_departments'}
                              onChange={() => setScopeEdit(s => ({ ...s, [person.profileId || person.subject]: 'own_department' }))}
                              className="text-ink focus:ring-accent"
                            />
                            <span>Own department</span>
                          </label>
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="radio"
                              name={`scope-${person.subject}`}
                              checked={scope === 'all_departments'}
                              onChange={() => setScopeEdit(s => ({ ...s, [person.profileId || person.subject]: 'all_departments' }))}
                              className="text-ink focus:ring-accent"
                            />
                            <span>All departments</span>
                          </label>
                        </div>
                        <button
                          type="button"
                          onClick={() => saveScope(person)}
                          disabled={savingId === person.subject}
                          className="btn-primary text-xs px-2.5 py-1"
                        >
                          {savingId === person.subject ? 'Saving…' : 'Save scope'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* ---- The employee accounts ------------------------------------- */}
          <h2 className="panel-title mb-1">The employee accounts</h2>
          <p className="text-sm text-ink-muted mb-4 max-w-prose">
            Made from the employee&rsquo;s own record when their profile is made
            and they are marked Active, and revoked the moment they are moved
            off it. They are <strong className="text-ink">not managed from this
            page</strong> — their access is set in the matrix, and their
            standing comes from their employee record.
          </p>

          <div className="panel panel-body overflow-x-auto mb-10">
            {employees.length === 0 ? (
              <p className="text-sm text-ink-muted py-4">There are no active employees on the books.</p>
            ) : (
              <table className="border-separate border-spacing-0 w-full">
                <thead>
                  <tr>
                    <th className="table-head text-left">The employee</th>
                    <th className="table-head text-left">Department</th>
                    <th className="table-head text-left">Sign-in</th>
                    <th className="table-head text-center w-32">Their access</th>
                  </tr>
                </thead>
                <tbody>
                  {employees.map(person => (
                    <tr key={person.subject}>
                      <td className="table-cell">
                        <div className="font-medium text-ink">{person.name}</div>
                        <div className="text-xs text-ink-muted">
                          {person.email || 'No email on file'}
                          {person.employeeId ? ` · ${person.employeeId}` : ''}
                        </div>
                      </td>
                      <td className="table-cell text-sm text-ink-muted">
                        {person.department || '—'}
                        {person.designation ? ` · ${person.designation}` : ''}
                      </td>
                      <td className="table-cell">
                        {person.accessStatus && person.accessStatus !== 'active' ? (
                          <span className="pill-bad">Revoked</span>
                        ) : person.email ? (
                          <span className="pill-good">Can sign in</span>
                        ) : (
                          <span className="pill-quiet">No email on file</span>
                        )}
                      </td>
                      <td className="table-cell text-center">
                        <Link
                          href={`/settings?tab=users&person=${encodeURIComponent(person.subject)}`}
                          className="btn-secondary text-xs px-2.5 py-1 inline-block"
                        >
                          Set access
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* ---- The people who have left ---------------------------------- */}
          {past.length ? (
            <>
              <h2 className="panel-title mb-1">Accounts of people who have left</h2>
              <p className="text-sm text-ink-muted mb-4">
                Their access is revoked and they are signed out. The account is
                kept for the record — and it opens again if they are made Active
                again on their employee record.
              </p>
              <div className="panel panel-body overflow-x-auto">
                <table className="border-separate border-spacing-0 w-full">
                  <thead>
                    <tr>
                      <th className="table-head text-left">The person</th>
                      <th className="table-head text-left">Employee</th>
                      <th className="table-head text-left">Standing</th>
                    </tr>
                  </thead>
                  <tbody>
                    {past.map(person => (
                      <tr key={person.subject}>
                        <td className="table-cell">
                          <div className="font-medium text-ink">{person.name}</div>
                          <div className="text-xs text-ink-muted">{person.email || '—'}</div>
                        </td>
                        <td className="table-cell text-sm text-ink-muted">
                          {person.employeeId
                            ? (
                              <Link href={`/employees/${person.employeeId}`} className="text-accent hover:underline">
                                {person.employeeId}
                              </Link>
                            )
                            : '—'}
                        </td>
                        <td className="table-cell">
                          <span className="pill-bad">Revoked</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

export default function AdministratorsPage() {
  return (
    <Suspense fallback={<div className="py-24 text-center text-sm text-ink-muted">Loading the administrators…</div>}>
      <AdministratorsContent />
    </Suspense>
  );
}
