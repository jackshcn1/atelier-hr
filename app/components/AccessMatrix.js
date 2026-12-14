'use client';

/**
 * app/components/AccessMatrix.js — who may open what.
 *
 * The owner asked for this, and it is all of it in one place:
 *
 *   1. **A blanket rule** — the first column, "Everyone". What it says is
 *      what every employee gets.
 *   2. **A per-user rule** — what one employee has *on top of* the blanket.
 *   3. **Read and Write are separate.** A feature that can be looked at and
 *      can be changed has two ticks: the read half and the write half. "See
 *      the bills" and "mark a bill paid" are two permissions, and they are
 *      turned on and off one at a time.
 *
 * **The main table shows "Everyone" and the administrators.** Those two are
 * the standing answers, and they belong side by side.
 *
 * **The active employees are below it**, as a list. Clicking one opens that
 * employee's own access, beside the blanket they start from — so one person is
 * set on one screen, and the main table is never a wall of columns.
 *
 * **The three states of a person's cell.** Clicking a cell cycles through
 * them, and the legend says what each looks like:
 *
 *   hollow   the person inherits the blanket's answer
 *   filled   the person has it, whatever the blanket says
 *   barred   the person does not have it, whatever the blanket says
 *
 * **An administrator's column is locked.** An administrator may open
 * everything whatever the matrix says, so there is nothing to set for them —
 * and a tick that could be taken away but would not take effect would be a
 * lie.
 *
 * **There is no Save button, and that is on purpose.** A tick is saved the
 * moment it is clicked, so the page says so rather than leaving the owner to
 * wonder whether it took.
 */

import { useEffect, useMemo, useState, Fragment } from 'react';
import { createClient } from '../../lib/supabaseClient';
import { MODULES, PRESETS } from '../../lib/permissions.js';

/** The three states a person's cell can be in. */
const INHERIT = 'inherit';
const OWN_ON = 'on';
const OWN_OFF = 'off';

/**
 * A small square that carries the answer.
 *
 * The square says **which half** it is — R for read, W for write — and its
 * colour says the answer:
 *
 *   hollow and grey   follows everyone, and nobody gets it
 *   pale accent       follows everyone, and everybody does get it
 *   solid accent      set for this person
 *   red               taken away from this person
 */
function Tick({ state, letter, inherited, label, onClick, disabled, tone }) {
  const title = state === INHERIT
    ? `${label} — follows everyone`
    : state === OWN_ON
      ? `${label} — set for this person`
      : `${label} — taken away from this person`;

  const base = 'w-5 h-5 rounded-[3px] border text-[0.55rem] font-bold leading-none flex items-center justify-center transition-colors shrink-0';

  // The blanket's own answers are hollow; a person's are solid. A tick that
  // follows everyone and is on is pale — so the owner's own answers stand out
  // from the blanket's.
  const look = state === OWN_ON
    ? 'bg-accent text-white border-accent'
    : state === OWN_OFF
      ? 'bg-bad/10 text-bad border-bad'
      : inherited
        ? 'bg-accent/15 text-accent border-accent/40'
        : tone === 'blanket'
          ? 'bg-surface border-rule text-ink-muted/70 hover:border-accent'
          : 'bg-surface border-rule text-ink-muted/60 hover:border-accent';

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      aria-pressed={state === OWN_ON}
      className={`${base} ${look} ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
    >
      {letter}
    </button>
  );
}

/** The two ticks of a feature, side by side: read and write. */
function Ticks({ levels, className = '' }) {
  return (
    <span className={`inline-flex items-center gap-1 justify-center ${className}`}>
      {levels.map(({ key, ...rest }) => <Tick key={key} {...rest} />)}
    </span>
  );
}

/**
 * The legend — the four looks a cell can have, said out loud.
 */
function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-4 text-[0.7rem] text-ink-muted mb-3">
      <span className="flex items-center gap-1.5">
        <span className="w-4 h-4 rounded-[3px] border border-rule bg-surface inline-flex items-center justify-center text-[0.5rem] text-ink-muted/60">R</span>
        nobody gets it
      </span>
      <span className="flex items-center gap-1.5">
        <span className="w-4 h-4 rounded-[3px] border border-accent/40 bg-accent/15 inline-flex items-center justify-center text-[0.5rem] text-accent">R</span>
        follows everyone
      </span>
      <span className="flex items-center gap-1.5">
        <span className="w-4 h-4 rounded-[3px] bg-accent inline-flex items-center justify-center text-white text-[0.5rem]">R</span>
        set for this person
      </span>
      <span className="flex items-center gap-1.5">
        <span className="w-4 h-4 rounded-[3px] border border-bad bg-bad/10 inline-flex items-center justify-center text-[0.5rem] text-bad">R</span>
        taken away
      </span>
      <span className="flex items-center gap-1.5 text-ink">
        <strong>R</strong> read &nbsp; <strong>W</strong> write
      </span>
    </div>
  );
}

/**
 * The table itself: the blanket, and the people whose columns are shown.
 *
 * It is drawn twice — once for the administrators, and once for the one
 * employee whose access is open — so there is one table and not two.
 */
function MatrixTable({
  blanket,
  columns,
  people,
  savingKey,
  onBlanket,
  onPerson,
  onTick,
  emptyNote,
}) {
  return (
    <div className="panel panel-body overflow-x-auto">
      {columns.length === 0 && emptyNote ? (
        <p className="text-sm text-ink-muted py-4">{emptyNote}</p>
      ) : (
        <table className="border-separate border-spacing-0">
          <thead>
            <tr>
              <th className="table-head text-left sticky left-0 bg-surface z-20 w-72 min-w-[18rem]">The feature</th>
              <th className="table-head text-center w-16 bg-page/60">
                <div className="normal-case tracking-normal font-semibold text-ink">Everyone</div>
                <div className="text-[0.65rem] font-normal text-ink-muted normal-case tracking-normal">the blanket</div>
              </th>
              {columns.map(p => (
                <th key={p.subject} className="table-head text-center w-16">
                  <div className="font-medium text-ink normal-case tracking-normal leading-tight break-words">
                    {p.name}
                  </div>
                  <div className="text-[0.6rem] font-normal text-ink-muted normal-case tracking-normal leading-tight">
                    {p.opensEverything
                      ? 'admin'
                      : p.hasAccount
                        ? 'signed in'
                        : 'no login'}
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
                    colSpan={columns.length + 2}
                    className="table-cell bg-page/60 font-semibold text-[0.8rem] uppercase tracking-wide text-ink-muted"
                  >
                    {module.label}
                  </td>
                </tr>
                {module.features.map(feature => {
                  const levels = [
                    feature.read ? { key: feature.read, letter: 'R', name: 'read' } : null,
                    feature.write ? { key: feature.write, letter: 'W', name: 'write' } : null,
                  ].filter(Boolean);
                  // **A level is locked, not the whole feature.** The read
                  // half of a feature may belong to a super admin alone while
                  // the write half is still given away — the salary is read by
                  // a super admin only, and the changing of it is still a
                  // power that can be handed to a payroll manager.
                  const adminOnly = (level) => !!feature.adminOnly?.includes(level.name);

                  return (
                    <tr key={feature.key}>
                      <td className="table-cell sticky left-0 bg-surface z-10">
                        <div className="font-medium text-ink">{feature.label}</div>
                        <div className="text-xs text-ink-muted truncate" title={feature.desc}>
                          {feature.desc}
                        </div>
                      </td>

                      {/* The blanket. */}
                      <td className="table-cell text-center bg-page/60">
                        <Ticks
                          levels={levels.map(l => ({
                            ...l,
                            tone: 'blanket',
                            label: `${feature.label} — ${l.name} for everyone`,
                            state: blanket[l.key] ? OWN_ON : INHERIT,
                            disabled: adminOnly(l),
                            onClick: () => onBlanket(l.key),
                          }))}
                        />
                      </td>

                      {/* Each person. */}
                      {columns.map(p => (
                        <td key={p.subject} className="table-cell text-center">
                          <Ticks
                            levels={levels.map(l => ({
                              ...l,
                              label: `${feature.label} — ${l.name} for ${p.name}`,
                              state: p.opensEverything ? OWN_ON : cellState(p, l.key),
                              inherited: !p.opensEverything
                                && cellState(p, l.key) === INHERIT
                                && p.access?.[l.key] === true,
                              disabled: p.opensEverything || adminOnly(l) || savingKey === `user:${p.subject}:${l.key}`,
                              onClick: () => onTick(p, l.key),
                            }))}
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * What a person's cell says, and what clicking it should do.
 *
 * The three states, in order: follow everyone, this person has it, this
 * person does not.
 */
function cellState(person, key) {
  const own = person.own?.[key];
  if (own === true) return OWN_ON;
  if (own === false) return OWN_OFF;
  return INHERIT;
}

export default function AccessMatrix() {
  const supabase = createClient();

  const [blanket, setBlanket] = useState({});
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingKey, setSavingKey] = useState('');
  const [message, setMessage] = useState('');
  const [filter, setFilter] = useState('');

  // **Whose access is open.** One employee at a time, below the list.
  const [focusSubject, setFocusSubject] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const res = await fetch('/api/admin/user-access', {
          headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {},
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || 'The access list could not be read.');
        setBlanket(d.blanket || {});
        setPeople(d.people || []);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A link may open one employee's access straight away.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('person');
    if (wanted) setFocusSubject(wanted);
  }, []);

  /** Save one cell. */
  async function setAccess(scope, subject, key, allowed) {
    const cellKey = `${scope}:${subject || ''}:${key}`;
    setSavingKey(cellKey);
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
        body: JSON.stringify({ scope, subject, key, allowed }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'That could not be saved.');

      // The answer comes back with the change, so what is drawn is what is in
      // force — no second round trip.
      if (d.blanket) setBlanket(d.blanket);
      if (d.people) setPeople(d.people);

      setMessage(allowed === null
        ? '✓ Saved — back to what everyone gets.'
        : `✓ Saved — ${allowed ? 'opened' : 'closed'} for this person.`);
      setTimeout(() => setMessage(''), 3000);
    } catch (err) {
      setError(err.message);
      // Put the picture back to what the books say.
      const again = await fetch('/api/admin/user-access', {
        headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {},
      }).catch(() => null);
      const fresh = again ? await again.json().catch(() => ({})) : {};
      if (fresh.blanket) setBlanket(fresh.blanket);
      if (fresh.people) setPeople(fresh.people);
    } finally {
      setSavingKey('');
    }
  }

  function cycle(person, key) {
    const state = cellState(person, key);
    const next = state === INHERIT ? OWN_ON : state === OWN_ON ? OWN_OFF : INHERIT;
    const allowed = next === INHERIT ? null : next === OWN_ON ? true : false;

    // Say it on the page first — the answer comes back with the change, and
    // takes over a moment later.
    setPeople(list => list.map(p => {
      if (String(p.subject) !== String(person.subject)) return p;
      const own = { ...(p.own || {}) };
      if (allowed === null) delete own[key];
      else own[key] = allowed;
      return { ...p, own };
    }));

    setAccess('user', person.subject, key, allowed);
  }

  function toggleBlanket(key) {
    const next = !blanket[key];
    setBlanket(b => ({ ...b, [key]: next }));
    setAccess('blanket', null, key, next);
  }

  /**
   * Put a whole role preset on one person.
   *
   * A preset **is** the person's own layer — it replaces what was there — so
   * it goes to the one place that holds it, and the blanket is not disturbed.
   */
  async function applyPreset(person, presetKey) {
    const preset = PRESETS[presetKey];
    if (!preset) return;

    setSavingKey(`bulk:${person.subject}`);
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
        body: JSON.stringify({
          scope: 'user-bulk',
          subject: person.subject,
          permissions: preset.perms || {},
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'That could not be saved.');
      if (d.blanket) setBlanket(d.blanket);
      if (d.people) setPeople(d.people);
      setMessage(`✓ Saved — ${preset.label} applied to ${person.name}.`);
      setTimeout(() => setMessage(''), 3000);
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingKey('');
    }
  }

  // **The three groups.** The administrators stand at the top of the page, the
  // active employees are the list below it, and the people who have left are
  // kept out of the way — their access is already revoked.
  const admins = useMemo(() => people.filter(p => p.group === 'admin'), [people]);
  const employees = useMemo(() => people.filter(p => p.group === 'employee'), [people]);
  const past = useMemo(() => people.filter(p => p.group === 'past'), [people]);

  const focus = useMemo(
    () => employees.find(p => String(p.subject) === String(focusSubject)) || null,
    [employees, focusSubject],
  );

  const shownEmployees = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(p =>
      [p.name, p.email, p.department, p.designation, p.employeeId]
        .filter(Boolean)
        .some(v => String(v).toLowerCase().includes(q)),
    );
  }, [employees, filter]);

  if (loading) return <div className="note">Reading who may open what…</div>;

  if (!people.length) {
    return <div className="note">There is nobody here to set access for.</div>;
  }

  return (
    <div>
      {error ? <div className="note text-bad mb-4">{error}</div> : null}
      {message ? <div className="note text-good mb-4">{message}</div> : null}

      <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
        <p className="text-sm text-ink-muted max-w-prose">
          <strong className="text-ink">Everyone</strong> is the blanket — what every
          employee gets. Each person's column is what they have <em>on top of</em> it.
          Click a cell to move it through: follow everyone, this person has it, this
          person does not.
        </p>
        <span className="pill-good text-xs">Saved the moment you click — there is no Save button</span>
      </div>

      <Legend />

      {/* ---- The blanket, and the administrators ---------------------------- */}
      <div className="mb-8">
        <h3 className="panel-title mb-1">Everyone, and the administrators</h3>
        <p className="text-sm text-ink-muted mb-4">
          The blanket is the first column. The administrators are beside it —
          they may open everything whatever the matrix says, so their columns
          are locked.
        </p>
        <MatrixTable
          blanket={blanket}
          columns={admins}
          people={people}
          savingKey={savingKey}
          onBlanket={toggleBlanket}
          onTick={cycle}
          emptyNote="There are no administrator accounts on the books yet."
        />
      </div>

      {/* ---- The active employees, one at a time --------------------------- */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h3 className="panel-title mb-1">The active employees</h3>
            <p className="text-sm text-ink-muted max-w-prose">
              {employees.length} active {employees.length === 1 ? 'employee' : 'employees'}.
              Click one to open that person's access beside the blanket they
              start from.
            </p>
          </div>
          <input
            type="text"
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder="Find an employee…"
            className="field text-xs py-1.5 w-full sm:w-56"
          />
        </div>

        {shownEmployees.length === 0 ? (
          <div className="panel panel-body">
            <p className="text-sm text-ink-muted">No employee here by that name.</p>
          </div>
        ) : (
          <div className="panel panel-body overflow-x-auto">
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
                {shownEmployees.map(p => (
                  <tr
                    key={p.subject}
                    className={String(p.subject) === String(focusSubject) ? 'bg-accent/5' : ''}
                  >
                    <td className="table-cell">
                      <div className="font-medium text-ink">{p.name}</div>
                      <div className="text-xs text-ink-muted">
                        {p.email || 'No email on file'}
                        {p.employeeId ? ` · ${p.employeeId}` : ''}
                      </div>
                    </td>
                    <td className="table-cell text-sm text-ink-muted">
                      {p.department || '—'}
                      {p.designation ? ` · ${p.designation}` : ''}
                    </td>
                    <td className="table-cell">
                      {p.accessStatus && p.accessStatus !== 'active' ? (
                        <span className="pill-bad">Revoked</span>
                      ) : p.email ? (
                        <span className="pill-good">Can sign in</span>
                      ) : (
                        <span className="pill-quiet">No email on file</span>
                      )}
                    </td>
                    <td className="table-cell text-center">
                      <button
                        type="button"
                        onClick={() => setFocusSubject(String(p.subject) === String(focusSubject) ? null : String(p.subject))}
                        className={String(p.subject) === String(focusSubject) ? 'btn-primary text-xs py-1' : 'btn-secondary text-xs py-1'}
                      >
                        {String(p.subject) === String(focusSubject) ? 'Close' : 'Set access'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* ---- One employee's own access ---------------------------------- */}
        {focus ? (
          <div className="mt-6">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
              <div>
                <h4 className="panel-title">{focus.name}&rsquo;s access</h4>
                <p className="text-sm text-ink-muted">
                  The blanket on the left, and what this person has on top of it
                  on the right.
                </p>
              </div>
              <button type="button" onClick={() => setFocusSubject(null)} className="btn-secondary text-xs">
                Close
              </button>
            </div>

            {/* A role preset, in one click. */}
            <div className="panel panel-body mb-4">
              <h5 className="text-xs font-semibold uppercase tracking-wide text-ink-muted mb-3">
                Start them on a role
              </h5>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {Object.entries(PRESETS)
                  .filter(([key]) => key !== 'super_admin')
                  .map(([key, preset]) => (
                    <button
                      key={key}
                      type="button"
                      disabled={savingKey === `bulk:${focus.subject}`}
                      onClick={() => applyPreset(focus, key)}
                      className="text-left p-3 rounded-control border border-rule bg-surface hover:border-accent/40 transition-colors disabled:opacity-50"
                    >
                      <div className="text-xs font-semibold text-ink">{preset.label}</div>
                      <div className="text-2xs text-ink-muted mt-1 leading-snug">{preset.desc}</div>
                    </button>
                  ))}
              </div>
              <p className="text-xs text-ink-muted mt-3">
                A role is a shortcut, not a rule — every tick under it can still
                be changed one at a time.
              </p>
            </div>

            <MatrixTable
              blanket={blanket}
              columns={[focus]}
              people={people}
              savingKey={savingKey}
              onBlanket={toggleBlanket}
              onTick={cycle}
            />
          </div>
        ) : null}
      </div>

      {past.length ? (
        <p className="text-xs text-ink-muted mt-6">
          {past.length} {past.length === 1 ? 'account belongs' : 'accounts belong'} to
          people who have left. Their access is revoked and they are signed
          out — the account is kept for the record.
        </p>
      ) : null}

      <p className="text-xs text-ink-muted mt-4">
        An employee who has never signed in is on the list too — set what they
        may open before they arrive, and it is waiting when they do. The
        self-service pages — a person&rsquo;s own payslips and variable pay, the
        documents, the checklists, the tasks — are open to everybody until
        somebody is told otherwise.
      </p>
    </div>
  );
}
