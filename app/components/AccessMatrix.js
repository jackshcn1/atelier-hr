'use client';

/**
 * app/components/AccessMatrix.js — who may open what.
 *
 * The owner asked for three things, and this is all three in one table:
 *
 *   1. **Every active employee under Users** — not only the people who have
 *      already signed in. An employee who has never asked for a login code
 *      is still a column here, and what they may open can be set before they
 *      arrive.
 *   2. **A blanket rule** — the first column, "Everyone". What it says is
 *      what every employee gets.
 *   3. **A per-user rule** — what one employee has *on top of* the blanket.
 *
 * **Read and Write are separate.** A feature that can be looked at and can be
 * changed has two ticks: the read half and the write half. "See the bills"
 * and "mark a bill paid" are two permissions, and they are turned on and off
 * one at a time.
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
 */

import { useEffect, useMemo, useState, Fragment } from 'react';
import { createClient } from '../../lib/supabaseClient';
import { MODULES } from '../../lib/permissions.js';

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

export default function AccessMatrix() {
  const supabase = createClient();

  const [blanket, setBlanket] = useState({});
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingKey, setSavingKey] = useState('');
  const [message, setMessage] = useState('');
  const [filter, setFilter] = useState('');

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
        ? '✓ Back to what everyone gets.'
        : `✓ ${allowed ? 'Opened' : 'Closed'}.`);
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

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return people;
    return people.filter(p =>
      [p.name, p.email, p.department, p.designation, p.employeeId]
        .filter(Boolean)
        .some(v => String(v).toLowerCase().includes(q)),
    );
  }, [people, filter]);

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
        <input
          type="text"
          value={filter}
          onChange={e => setFilter(e.target.value)}
          placeholder="Find a person…"
          className="field text-xs py-1.5 w-full sm:w-56"
        />
      </div>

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

      <div className="panel panel-body overflow-x-auto">
        <table className="border-separate border-spacing-0">
          <thead>
            <tr>
              <th className="table-head text-left sticky left-0 bg-surface z-20 w-72 min-w-[18rem]">The feature</th>
              <th className="table-head text-center w-16 bg-page/60">
                <div className="normal-case tracking-normal font-semibold text-ink">Everyone</div>
                <div className="text-[0.65rem] font-normal text-ink-muted normal-case tracking-normal">the blanket</div>
              </th>
              {shown.map(p => (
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
                    colSpan={shown.length + 2}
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
                  const adminOnly = levels.some(l => feature.adminOnly?.includes(l.name));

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
                            disabled: adminOnly,
                            onClick: () => toggleBlanket(l.key),
                          }))}
                        />
                      </td>

                      {/* Each person. */}
                      {shown.map(p => (
                        <td key={p.subject} className="table-cell text-center">
                          <Ticks
                            levels={levels.map(l => ({
                              ...l,
                              label: `${feature.label} — ${l.name} for ${p.name}`,
                              state: p.opensEverything ? OWN_ON : cellState(p, l.key),
                              inherited: !p.opensEverything
                                && cellState(p, l.key) === INHERIT
                                && p.access?.[l.key] === true,
                              disabled: p.opensEverything || adminOnly || savingKey === `user:${p.subject}:${l.key}`,
                              onClick: () => cycle(p, l.key),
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
      </div>

      <p className="text-xs text-ink-muted mt-4">
        An employee who has never signed in is here too — set what they may open
        before they arrive, and it is waiting when they do. The self-service
        pages — a person’s own payslips and variable pay, the documents, the
        checklists, the tasks — are open to everybody until somebody is told
        otherwise.
      </p>
    </div>
  );
}
