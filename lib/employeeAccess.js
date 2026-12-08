/**
 * lib/employeeAccess.js — the browser's half of the employee/account rule.
 *
 * When an employee is made, or their status is changed, the **account** is put
 * in step: the account is made when they become Active, and their access is
 * revoked — and they are signed out — when they are moved off it.
 *
 * **This call never breaks the save that came before it.** The database's own
 * trigger holds the rule whatever happens here, so a failed call means the
 * account is a moment behind, not that an ex-employee is still let in. The
 * answer is returned instead of thrown, and the caller may say something about
 * it.
 */

import { createClient } from './supabaseClient';

/**
 * Put the account(s) in step with the employee record(s).
 *
 * @param {string|string[]} employeeIds
 * @returns {Promise<{ok: boolean, error?: string, revoked?: number, made?: number, skipped?: boolean}>}
 */
export async function syncEmployeeAccess(employeeIds) {
  const ids = (Array.isArray(employeeIds) ? employeeIds : [employeeIds]).filter(Boolean);
  if (!ids.length) return { ok: false, skipped: true };

  try {
    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch('/api/employees/access', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      },
      body: JSON.stringify({ employee_id: ids[0], employee_ids: ids }),
    });
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: answer.error || 'The account could not be prepared.' };
    return answer;
  } catch (err) {
    return { ok: false, error: err?.message || 'The account could not be prepared.' };
  }
}
