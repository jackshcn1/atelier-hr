'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createClient } from '../../../lib/supabaseClient';
import { can } from '../../../lib/permissions.js';
import {
  ACTIVITY_TYPES,
  LOGBOOK_KINDS,
  clockInIST,
  dayLabel,
} from '../../../lib/logbook.js';
import { isoDay } from '../../../lib/sales.js';
import { todayInIST } from '../../../lib/financePeriod.js';

/**
 * app/operations/logbook/page.js — the record of a day.
 *
 * The owner's ask: **insights into all the key activities that went on in the
 * outlet on a certain day**, kept for the record and for reference later.
 *
 * And then, when the owner was asked what it should hold (11 Dec 2026):
 *
 *   "No, I don't want you to record checlists and tasks and so on. These are
 *   repetitive tasks and I want those tracked seperately. This logbook will
 *   have things that are not done on a recurring bases (eg. cleaned oil trap,
 *   kitchen deep cleaning, met with HDFC bank etc). The only other module that
 *   I see updates coming from that's relevant here is Assets and Maintenance.
 *   I want to log when a new asset comes in and when a maintenance is
 *   completed on an asset."
 *
 * So the page is a day, read two ways:
 *
 *   the day as it was written  the entries people typed: what happened, who
 *                            was involved, a note, a comment, a photograph
 *   the day as the books saw it  the assets that came in, and the maintenance
 *                            that was completed — and nothing else
 *
 * **The recurring work is not here.** The checklists are the checklists, the
 * tasks are the tasks, the float is in Finance and the trade is in Sales. This
 * page is for what is left — the things that are not done on a recurring
 * basis.
 *
 * **Anyone may write an entry, and there is no sign-off.** The owner asked for
 * a log anybody can keep. The one power kept back is the deletion of an
 * entry, and that is the administrator's alone.
 *
 * The way back is the toolbox — the same rule every tool follows.
 */

function shiftDay(day, days) {
  const [y, m, d] = String(day).split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The figures, as the strip at the top of the day. */
function Figures({ figures }) {
  // **The logbook's own counts.** The day's trade and the day's checklists are
  // not here — they are on the pages that own them.
  const items = [
    { label: 'Entries written', value: String(figures.entriesWritten ?? 0) },
    { label: 'Assets came in', value: String(figures.assetsIn ?? 0) },
    { label: 'Maintenances done', value: String(figures.maintenancesDone ?? 0) },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      {items.map(item => (
        <div key={item.label} className="panel bg-white border border-rule-soft rounded-card px-4 py-3">
          <div className="text-[10px] uppercase tracking-wide text-ink-muted">{item.label}</div>
          <div className="font-serif text-xl text-ink mt-0.5">{item.value}</div>
        </div>
      ))}
    </div>
  );
}

/** One line of the day. */
function Line({ item, canDelete, onDelete, busy }) {
  const kind = LOGBOOK_KINDS[item.kind] || LOGBOOK_KINDS.entry;
  const entry = item.entry || {};

  const title = item.written ? (
    <span className="flex items-center gap-2 flex-wrap">
      <span>{item.title}</span>
      {entry.poc_name && (
        <span className="pill pill-quiet text-[10px]">
          {entry.poc_name}
          {entry.poc_contact ? ` · ${entry.poc_contact}` : ''}
        </span>
      )}
    </span>
  ) : (
    item.title
  );

  return (
    <div className="flex gap-4 py-3 border-b border-rule-soft last:border-b-0">
      <div className="w-16 shrink-0 text-right">
        {item.written ? (
          <>
            <div className="text-sm font-semibold text-ink">{clockInIST(item.enteredAt)}</div>
            <div className="text-[10px] text-ink-muted">at {clockInIST(item.at)}</div>
          </>
        ) : (
          <div className="text-sm text-ink">{clockInIST(item.at)}</div>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`pill text-[10px] ${kind.tone}`}>{kind.label}</span>
          <span className="text-sm font-medium text-ink">{title}</span>
        </div>
        {item.detail && (
          <div className="text-sm text-ink-muted mt-1 break-words">{item.detail}</div>
        )}
        {item.written && entry.comments && (
          <div className="text-sm text-ink-muted mt-1 italic break-words">{entry.comments}</div>
        )}
        {item.written && entry.attachment_url && (
          <a
            href={entry.attachment_url}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-accent underline inline-block mt-1"
          >
            {entry.attachment_name || 'The attachment'}
          </a>
        )}
        <div className="flex items-center gap-3 mt-1.5 flex-wrap">
          {item.who && <span className="text-xs text-ink-muted">{item.who}</span>}
          {item.href && (
            <Link href={item.href} className="text-xs text-ink-muted underline hover:text-accent">
              See it
            </Link>
          )}
          {item.written && entry.logged_by_name && (
            <span className="text-xs text-ink-muted">logged by {entry.logged_by_name}</span>
          )}
          {item.written && canDelete && (
            <button
              type="button"
              onClick={() => onDelete(entry.id)}
              disabled={busy}
              className="text-xs text-bad underline disabled:opacity-50"
            >
              {busy ? 'Removing…' : 'Delete this entry'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function LogbookPage() {
  const supabase = useMemo(() => createClient(), []);

  /**
   * The day the page opens on.
   *
   * **It may be named in the address** — `?date=2026-12-08` — so a day's
   * logbook can be sent to somebody or kept as a link. The day is the only
   * thing the address sends, and it must be a whole day.
   *
   * The address is read **on the client, once**, and not while the page is
   * being drawn — the server has no address to read, so the two would draw
   * different days and the page would tear itself down trying to make them
   * agree. So the day starts as today on both sides, and the address has its
   * say before the day is loaded.
   */
  const [day, setDay] = useState(todayInIST());
  const [daySettled, setDaySettled] = useState(false);

  const [profile, setProfile] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  // The form.
  const [type, setType] = useState('Note');
  const [note, setNote] = useState('');
  const [comments, setComments] = useState('');
  const [pocName, setPocName] = useState('');
  const [pocContact, setPocContact] = useState('');
  const [pocId, setPocId] = useState('');
  const [activityAt, setActivityAt] = useState('');
  const [file, setFile] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data } = await supabase
            .from('profiles')
            .select('display_name, role, is_super_admin, permissions, access_status')
            .eq('id', user.id)
            .maybeSingle();
          setProfile(data || null);
        }
      } catch {
        // The profile is only used for the delete; the day reads without it.
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * The day the page is on, and the address that names it.
   *
   * **The address always carries the day**, so the logbook of any day can be
   * sent to somebody or kept as a link — which is what a record is for.
   */
  const chooseDay = useCallback((next) => {
    const whole = isoDay(next);
    if (!whole) return;
    setDay(whole);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('date', whole);
      window.history.replaceState(null, '', url.toString());
    }
  }, []);

  /**
   * **The address has its say before the day is loaded.**
   *
   * The day in the address is read once, here, so the first day that is
   * fetched is the one that was asked for — and the page is never drawn with
   * two different days on it.
   */
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('date');
    const whole = isoDay(asked);
    if (whole) setDay(whole);
    setDaySettled(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async (forDay) => {
    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/logbook?date=${forDay}`, {
        headers: session ? { Authorization: `Bearer ${session.access_token}` } : {},
        cache: 'no-store',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'The day could not be read.');
      setData(body);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  // The day is read from the address first, so the first day fetched is the
  // one that was asked for.
  useEffect(() => {
    if (!daySettled) return;
    load(day);
  }, [day, daySettled, load]);

  const mayWrite = !profile || can(profile, 'write_logbook');
  const mayDelete = !!profile && can(profile, 'delete_logbook');

  const figures = data?.figures || {};
  const timeline = data?.timeline || [];
  const pocs = data?.pocs || [];

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const form = new FormData();
      form.set('log_date', day);
      form.set('activity_type', type);
      if (note.trim()) form.set('note', note.trim());
      if (comments.trim()) form.set('comments', comments.trim());
      if (pocName.trim()) form.set('poc_name', pocName.trim());
      if (pocContact.trim()) form.set('poc_contact', pocContact.trim());
      if (pocId) form.set('poc_id', pocId);
      if (activityAt) form.set('activity_at', activityAt);
      if (file) form.set('file', file);

      const res = await fetch('/api/logbook', {
        method: 'POST',
        headers: session ? { Authorization: `Bearer ${session.access_token}` } : {},
        body: form,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'The entry could not be saved.');

      setNote('');
      setComments('');
      setPocName('');
      setPocContact('');
      setPocId('');
      setActivityAt('');
      setFile(null);
      setNotice('The entry is written down.');
      await load(day);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function removeEntry(id) {
    setBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/logbook?id=${id}`, {
        method: 'DELETE',
        headers: session ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'The entry could not be removed.');
      setNotice('The entry is removed.');
      await load(day);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  /** A POC is picked from the people we call — or spelled out, if it is new. */
  function choosePoc(name) {
    const poc = pocs.find(p => p.name === name);
    setPocName(name);
    setPocId(poc?.id || '');
    if (poc) setPocContact(poc.contact_primary || poc.contact_alternate || '');
  }

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/tools" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Tools
          </Link>
          <span className="text-ink-muted text-sm">Tools / Logbook</span>
        </div>

        <div className="page-head mb-8 flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">Logbook</h1>
            <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3 max-w-2xl">
              The things that are not part of the daily routine — what anybody wrote
              down, the assets that came in, and the maintenance that was completed.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => chooseDay(shiftDay(day, -1))}
              className="btn-secondary text-xs px-3 py-1.5"
              aria-label="The day before"
            >
              ←
            </button>
            <input
              type="date"
              value={day}
              onChange={e => e.target.value && chooseDay(e.target.value)}
              className="field text-sm"
              aria-label="Which day"
            />
            <button
              type="button"
              onClick={() => chooseDay(shiftDay(day, 1))}
              className="btn-secondary text-xs px-3 py-1.5"
              aria-label="The day after"
            >
              →
            </button>
            <button
              type="button"
              onClick={() => chooseDay(todayInIST())}
              className="btn-secondary text-xs px-3 py-1.5"
            >
              Today
            </button>
          </div>
        </div>

        <p className="text-sm text-ink-muted mb-6">{dayLabel(day)}</p>

        {error && (
          <div className="panel bg-white border border-bad rounded-card p-4 mb-6 text-sm text-bad">
            {error}
          </div>
        )}
        {notice && !error && (
          <div className="panel bg-white border border-good rounded-card p-4 mb-6 text-sm text-good">
            {notice}
          </div>
        )}

        {loading && !data ? (
          <p className="text-ink-muted text-sm">Reading the day…</p>
        ) : (
          <>
            <Figures figures={figures} />

            {data?.involved?.length > 0 && (
              <div className="panel bg-white border border-rule-soft rounded-card p-6 mt-6">
                <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-3">
                  Who was involved
                </h2>
                <div className="flex flex-wrap gap-2">
                  {data.involved.map(person => (
                    <span key={person.name} className="pill pill-quiet text-xs">
                      {person.name} · {person.count}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {mayWrite && (
              <form onSubmit={submit} className="panel bg-white border border-rule-soft rounded-card p-6 lg:p-8 mt-6">
                <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-4">
                  Write down an activity
                </h2>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <label className="block">
                    <span className="field-label">What kind</span>
                    <input
                      list="logbook-activity-types"
                      value={type}
                      onChange={e => setType(e.target.value)}
                      className="field text-sm w-full"
                      placeholder="Note"
                    />
                    <datalist id="logbook-activity-types">
                      {ACTIVITY_TYPES.map(t => <option key={t} value={t} />)}
                    </datalist>
                  </label>

                  <label className="block">
                    <span className="field-label">When it happened</span>
                    <input
                      type="datetime-local"
                      value={activityAt}
                      onChange={e => setActivityAt(e.target.value)}
                      className="field text-sm w-full"
                    />
                  </label>

                  <label className="block md:col-span-2">
                    <span className="field-label">What happened</span>
                    <textarea
                      value={note}
                      onChange={e => setNote(e.target.value)}
                      rows={3}
                      className="field text-sm w-full"
                      placeholder="e.g. The chiller tripped at 11am and the freezer was off for 40 minutes."
                    />
                  </label>

                  <label className="block">
                    <span className="field-label">Who was involved (POC)</span>
                    <input
                      list="logbook-pocs"
                      value={pocName}
                      onChange={e => choosePoc(e.target.value)}
                      className="field text-sm w-full"
                      placeholder="Their name"
                    />
                    <datalist id="logbook-pocs">
                      {pocs.map(poc => <option key={poc.id} value={poc.name} />)}
                    </datalist>
                  </label>

                  <label className="block">
                    <span className="field-label">Their contact number</span>
                    <input
                      value={pocContact}
                      onChange={e => setPocContact(e.target.value)}
                      className="field text-sm w-full"
                      placeholder="Their number"
                    />
                  </label>

                  <label className="block md:col-span-2">
                    <span className="field-label">Anything else</span>
                    <textarea
                      value={comments}
                      onChange={e => setComments(e.target.value)}
                      rows={2}
                      className="field text-sm w-full"
                      placeholder="Comments"
                    />
                  </label>

                  <label className="block md:col-span-2">
                    <span className="field-label">A photograph of the day&apos;s paper (optional)</span>
                    <input
                      type="file"
                      accept="application/pdf,image/jpeg,image/png"
                      onChange={e => setFile(e.target.files?.[0] || null)}
                      className="field text-sm w-full"
                    />
                    <span className="text-[11px] text-ink-muted">
                      A PDF or a photograph, up to ten megabytes.
                    </span>
                  </label>
                </div>

                <button type="submit" disabled={busy} className="btn-primary text-sm px-5 py-2.5 mt-5">
                  {busy ? 'Writing…' : 'Write it down'}
                </button>
              </form>
            )}

            <div className="panel bg-white border border-rule-soft rounded-card p-6 lg:p-8 mt-6">
              <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-2">
                The day
              </h2>
              <p className="text-xs text-ink-muted mb-4">
                The assets that came in, the maintenance that was completed, and the
                entries people wrote — in the order it happened. A written entry
                shows when it was written down as well as when it happened.
              </p>

              {timeline.length === 0 ? (
                <p className="text-sm text-ink-muted italic">
                  Nothing was recorded on this day.
                </p>
              ) : (
                <div>
                  {timeline.map(item => (
                    <Line
                      key={item.id}
                      item={item}
                      canDelete={mayDelete}
                      onDelete={removeEntry}
                      busy={busy}
                    />
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
