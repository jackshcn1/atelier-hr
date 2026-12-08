'use client';

/**
 * app/components/AccessMatrix.js — what each person may open.
 *
 * The owner wants to control **each user's access to each of the different
 * features available across the complete ERP site**. This is that: every
 * feature of the site down the side, every person across the top, and a tick
 * where the person may open it.
 *
 * The tick is the answer in force, not the tick that was set: a feature
 * nobody was told about falls back to its own default, and the matrix shows
 * that — so an open tick means *open*, whether it was granted or is open to
 * everybody.
 *
 * **An administrator's column is locked.** An administrator may open everything
 * whatever the matrix says, so there is nothing to set for them — and a tick
 * that could be taken away but would not take effect would be a lie.
 */

import { useEffect, useState, Fragment } from 'react';
import { createClient } from '../../lib/supabaseClient';
import { MODULES } from '../../lib/permissions.js';

export default function AccessMatrix() {
  const supabase = createClient();

  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingKey, setSavingKey] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const res = await fetch('/api/admin/user-access', {
          headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {},
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || 'The access list could not be read.');
        setPeople(d.people || []);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Set one person's access to one feature. */
  async function setAccess(person, key, allowed) {
    setSavingKey(`${person.id}:${key}`);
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
        body: JSON.stringify({ userId: person.id, key, allowed }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'That could not be saved.');
      setPeople(list => list.map(p => (
        p.id === person.id ? { ...p, access: { ...p.access, [key]: allowed } } : p
      )));
      setMessage(`✓ ${person.name} — ${allowed ? 'may now open' : 'may no longer open'} it.`);
      setTimeout(() => setMessage(''), 4000);
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingKey('');
    }
  }

  if (loading) return <div className="note">Reading who may open what…</div>;

  const shown = people;

  if (!shown.length) {
    return <div className="note">There is nobody here to set access for.</div>;
  }

  return (
    <div>
      {error ? <div className="note text-bad mb-4">{error}</div> : null}
      {message ? <div className="note text-good mb-4">{message}</div> : null}

      <p className="text-sm text-ink-muted mb-4">
        A super admin may open everything, so their ticks are shown and cannot be
        taken away. Add an account with another preset and it appears here beside
        them.
      </p>

      <div className="panel panel-body overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="table-head text-left">The feature</th>
              {shown.map(p => (
                <th key={p.id} className="table-head text-center w-32">
                  <div className="font-medium text-ink normal-case tracking-normal">{p.name}</div>
                  <div className="text-[0.7rem] font-normal text-ink-muted normal-case tracking-normal">
                    {p.isSuperAdmin ? 'super admin' : (p.role ? p.role.replace(/_/g, ' ') : '')}
                    {p.isSuperAdmin || p.role === 'admin' || p.role === 'super_admin' ? ' · opens everything' : ''}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MODULES.map(module => (
              <Fragment key={module.key}>
                <tr>
                  <td
                    colSpan={shown.length + 1}
                    className="table-cell bg-page/60 font-semibold text-[0.8rem] uppercase tracking-wide text-ink-muted"
                  >
                    {module.label}
                  </td>
                </tr>
                {module.items.map(item => (
                  <tr key={item.key}>
                    <td className="table-cell">
                      <div className="font-medium text-ink">{item.label}</div>
                      <div className="text-xs text-ink-muted">{item.desc}</div>
                    </td>
                    {shown.map(p => {
                      const key = `${p.id}:${item.key}`;
                      const on = Boolean(p.access?.[item.key]);
                      // An administrator may open everything, so their ticks are
                      // shown and cannot be taken away — a tick that could be
                      // unticked but would not take effect would be a lie.
                      const opensEverything = p.isSuperAdmin || p.role === 'admin' || p.role === 'super_admin';
                      const locked = opensEverything || item.adminOnly;
                      return (
                        <td key={p.id} className="table-cell text-center">
                          {item.adminOnly ? (
                            <span className="pill-quiet text-xs" title="A super admin's alone">SA</span>
                          ) : (
                            <input
                              type="checkbox"
                              checked={on}
                              disabled={locked || savingKey === key}
                              onChange={(e) => setAccess(p, item.key, e.target.checked)}
                              className="w-4 h-4 accent-[#4a6b5c] cursor-pointer disabled:opacity-70"
                              aria-label={`${p.name} — ${item.label}`}
                            />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-ink-muted mt-4">
        A tick is saved the moment it is clicked. The self-service pages — a
        person’s own payslips and variable pay, the documents, the checklists,
        the tasks — are open to everybody until somebody is told otherwise.
      </p>
    </div>
  );
}
