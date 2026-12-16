'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { createClient } from '../../../lib/supabaseClient';
import { can } from '../../../lib/permissions.js';
import {
  LOGBOOK_KINDS,
  clockInIST,
  dayLabel,
  istDay,
  rangeLabel,
} from '../../../lib/logbook.js';
import { isoDay } from '../../../lib/sales.js';
import { todayInIST } from '../../../lib/financePeriod.js';

/**
 * app/operations/logbook/page.js — the log.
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
 * And then, later the same day, how it should be read:
 *
 *   "The log should by default show the latest on top and the full record with
 *   no date filtered (by default). Should about 10 records per page, with the
 *   option to select to show more if required."
 *
 * So the page is **the whole log, latest first**, ten to a page, with the
 * filters **at the bottom** — the dates and the kind — and a way to show
 * more.
 *
 * **The recurring work is not here.** The checklists are the checklists, the
 * tasks are the tasks, the float is in Finance and the trade is in Sales. This
 * page is for what is left — the things that are not done on a recurring
 * basis.
 *
 * **"What kind" suggests what has been used before**, and a new kind can be
 * added from the same place. **"Who was involved" is a free field** — it is
 * kept apart from the Maintenance POC table on purpose, because the person
 * who was involved is not always somebody the outlet calls.
 *
 * **Anyone may write an entry, and there is no sign-off.** The one power kept
 * back is the deletion of an entry, and that is the administrator's alone.
 *
 * The way back is the toolbox — the same rule every tool follows.
 */

/** How many records to a page. The owner asked for about ten. */
const PAGE_SIZES = [10, 25, 50, 100];

/** A day, moved by so many days. */
function shiftDay(day, days) {
  const [y, m, d] = String(day).split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The first day of the month a day falls in. */
function firstOfMonth(day) {
  return `${String(day).slice(0, 7)}-01`;
}

/** The figures, as the strip at the top of the log. */
function Figures({ figures }) {
  // **The log's own counts.** The day's trade and the day's checklists are
  // not here — they are on the pages that own them.
  const items = [
    { label: 'Entries written', value: figures.entriesWritten ?? 0 },
    { label: 'Assets came in', value: figures.assetsIn ?? 0 },
    { label: 'Status changed', value: figures.statusChanged ?? 0 },
    { label: 'Maintenances done', value: figures.maintenancesDone ?? 0 },
  ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {items.map(item => (
        <div key={item.label} className="panel bg-surface border border-rule-soft rounded-card px-4 py-3">
          <div className="text-[10px] uppercase tracking-wide text-ink-muted">{item.label}</div>
          <div className="font-serif text-xl text-ink mt-0.5">{item.value}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * One record of the log.
 *
 * **A written entry carries two times** — when it happened, small, and when
 * it was written down, big. A record that came out of the books carries only
 * the one.
 */
function Record({ item, canDelete, onDelete, busy }) {
  const kind = LOGBOOK_KINDS[item.kind] || LOGBOOK_KINDS.entry;
  const entry = item.entry || {};
  const day = istDay(item.at);
  const dayText = day ? dayLabel(day).replace(/ \d{4}$/, '') : '';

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
      <div className="w-24 shrink-0 text-right">
        {item.written ? (
          <>
            <div className="text-sm font-semibold text-ink">{clockInIST(item.enteredAt)}</div>
            <div className="text-[10px] text-ink-muted">at {clockInIST(item.at)} · {dayText}</div>
          </>
        ) : (
          <>
            <div className="text-sm text-ink">{clockInIST(item.at)}</div>
            <div className="text-[10px] text-ink-muted">{dayText}</div>
          </>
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

/**
 * The kind of an entry, with what has been used before.
 *
 * **What was entered in the past comes first** — the floor's own vocabulary —
 * and **"Add New"** is the way to say something the list has not got. A kind
 * that is typed and written down is suggested from then on.
 */
function KindField({ value, onChange, kinds }) {
  const inputRef = useRef(null);
  const [adding, setAdding] = useState(false);

  const shown = kinds.slice(0, 8);

  function startNew() {
    setAdding(true);
    onChange('');
    // The field is the whole point of "Add New", so it takes the focus.
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  return (
    <div>
      <label className="field-label" htmlFor="logbook-kind">What kind</label>
      <input
        id="logbook-kind"
        ref={inputRef}
        list="logbook-kinds"
        value={value}
        onChange={e => { setAdding(false); onChange(e.target.value); }}
        className="field text-sm w-full"
        placeholder="Note"
      />
      <datalist id="logbook-kinds">
        {kinds.map(kind => <option key={kind} value={kind} />)}
      </datalist>

      <div className="flex flex-wrap gap-1.5 mt-2">
        {shown.map(kind => (
          <button
            key={kind}
            type="button"
            onClick={() => { setAdding(false); onChange(kind); }}
            className="pill text-[11px] pill-quiet"
          >
            {kind}
          </button>
        ))}
        <button
          type="button"
          onClick={startNew}
          className="pill text-[11px] pill-quiet text-accent underline"
        >
          + Add New
        </button>
      </div>

      {adding && (
        <p className="text-[11px] text-ink-muted mt-1.5">
          Type a new kind and write the entry — it will be suggested from then on.
        </p>
      )}
    </div>
  );
}

/**
 * The filters, **at the bottom of the page** — where the owner asked for them.
 *
 * The dates are the outlet's days, and either end may be left open, which is
 * how the whole record is read.
 */
function Filters({ draft, setDraft, counts, onApply, onClear, onQuick }) {
  return (
    <div className="panel bg-surface border border-rule-soft rounded-card p-6 mt-6">
      <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-4">
        Filters
      </h2>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <label className="block">
          <span className="field-label">From</span>
          <input
            type="date"
            value={draft.from}
            onChange={e => setDraft(d => ({ ...d, from: e.target.value }))}
            className="field text-sm w-full"
          />
        </label>

        <label className="block">
          <span className="field-label">To</span>
          <input
            type="date"
            value={draft.to}
            onChange={e => setDraft(d => ({ ...d, to: e.target.value }))}
            className="field text-sm w-full"
          />
        </label>

        <label className="block">
          <span className="field-label">What kind</span>
          <select
            value={draft.kind}
            onChange={e => setDraft(d => ({ ...d, kind: e.target.value }))}
            className="field text-sm w-full"
          >
            <option value="">Any kind</option>
            {counts.map(item => (
              <option key={item.kind} value={item.kind}>
                {item.kind} ({item.count})
              </option>
            ))}
          </select>
        </label>

        <div className="flex items-end gap-2">
          <button type="button" onClick={onApply} className="btn-primary text-sm px-5 py-2.5">
            Apply
          </button>
          <button type="button" onClick={onClear} className="btn-secondary text-sm px-4 py-2.5">
            Clear
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 mt-4">
        <button type="button" onClick={() => onQuick('today')} className="btn-secondary text-xs px-3 py-1.5">
          Today
        </button>
        <button type="button" onClick={() => onQuick('month')} className="btn-secondary text-xs px-3 py-1.5">
          This month
        </button>
        <button type="button" onClick={() => onQuick('ninety')} className="btn-secondary text-xs px-3 py-1.5">
          Last 90 days
        </button>
        <button type="button" onClick={() => onQuick('all')} className="btn-secondary text-xs px-3 py-1.5">
          All time
        </button>
      </div>
    </div>
  );
}

export default function LogbookPage() {
  const supabase = useMemo(() => createClient(), []);

  /**
   * What the page is showing.
   *
   * **It may be named in the address** — `?from=&to=&kind=&page=&size=` — so a
   * view of the log can be sent to somebody or kept as a link. `?date=` still
   * names one day, the way it always did.
   *
   * The address is read **on the client, once**, and not while the page is
   * being drawn — the server has no address to read, so the two would draw
   * different things and the page would tear itself down trying to make them
   * agree. So the page starts on the whole record on both sides, and the
   * address has its say before the log is loaded.
   */
  const [view, setView] = useState({ from: '', to: '', kind: '', page: 1, size: 10 });
  const [settled, setSettled] = useState(false);

  const [profile, setProfile] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  // The filters as they are being typed, before they are applied.
  const [draft, setDraft] = useState({ from: '', to: '', kind: '' });

  // The form.
  const [type, setType] = useState('Note');
  const [note, setNote] = useState('');
  const [comments, setComments] = useState('');
  const [pocName, setPocName] = useState('');
  const [pocContact, setPocContact] = useState('');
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
        // The profile is only used for the delete; the log reads without it.
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * **The address has its say before the log is loaded.**
   *
   * The view asked for in the address is read once, here, so the first read is
   * the one that was asked for — and the page is never drawn with two
   * different views on it.
   */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const size = Number(params.get('size'));
    // **`?date=` still names one day**, the way it always did.
    const named = isoDay(params.get('date'));
    const from = isoDay(params.get('from')) || named || '';
    const to = isoDay(params.get('to')) || named || '';
    setView({
      from,
      to,
      kind: (params.get('kind') || '').trim(),
      page: Math.max(1, Number(params.get('page')) || 1),
      size: PAGE_SIZES.includes(size) ? size : 10,
    });
    setSettled(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The address always carries the view, so it can be kept as a link. */
  const writeAddress = useCallback((next) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.delete('date');
    for (const [key, value] of Object.entries(next)) {
      if (key === 'size' && value === 10) url.searchParams.delete(key);
      else if (!value || (key === 'page' && value === 1)) url.searchParams.delete(key);
      else url.searchParams.set(key, String(value));
    }
    window.history.replaceState(null, '', url.toString());
  }, []);

  const load = useCallback(async (forView) => {
    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const params = new URLSearchParams();
      if (forView.from) params.set('from', forView.from);
      if (forView.to) params.set('to', forView.to);
      if (forView.kind) params.set('kind', forView.kind);
      if (forView.page > 1) params.set('page', String(forView.page));
      if (forView.size !== 10) params.set('size', String(forView.size));

      const res = await fetch(`/api/logbook?${params.toString()}`, {
        headers: session ? { Authorization: `Bearer ${session.access_token}` } : {},
        cache: 'no-store',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'The log could not be read.');
      setData(body);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    if (!settled) return;
    writeAddress(view);
    load(view);
  }, [view, settled, load, writeAddress]);

  const mayWrite = !profile || can(profile, 'write_logbook');
  const mayDelete = !!profile && can(profile, 'delete_logbook');

  const figures = data?.figures || {};
  const records = data?.records || [];
  const kinds = data?.kinds || [];
  const counts = data?.kindCounts || [];

  /** The filters on screen follow the filters that are in force. */
  useEffect(() => {
    setDraft({ from: view.from, to: view.to, kind: view.kind });
  }, [view.from, view.to, view.kind]);

  function applyFilters(next) {
    setView(v => ({ ...v, ...next, page: 1 }));
  }

  function clearFilters() {
    setView(v => ({ ...v, from: '', to: '', kind: '', page: 1 }));
  }

  function quickFilter(which) {
    const today = todayInIST();
    if (which === 'today') return applyFilters({ from: today, to: today });
    if (which === 'month') return applyFilters({ from: firstOfMonth(today), to: today });
    if (which === 'ninety') return applyFilters({ from: shiftDay(today, -89), to: today });
    return clearFilters();
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const form = new FormData();
      if (activityAt) {
        // **The time is the outlet's own clock.** The browser reads the field
        // as local time and sends the moment, so the server is not left
        // guessing which clock it is on.
        const moment = new Date(activityAt);
        if (!Number.isNaN(moment.getTime())) form.set('activity_at', moment.toISOString());
      }
      form.set('log_date', todayInIST());
      form.set('activity_type', type);
      if (note.trim()) form.set('note', note.trim());
      if (comments.trim()) form.set('comments', comments.trim());
      if (pocName.trim()) form.set('poc_name', pocName.trim());
      if (pocContact.trim()) form.set('poc_contact', pocContact.trim());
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
      setActivityAt('');
      setFile(null);
      setNotice('The entry is written down.');
      // **A new entry is the newest thing in the log**, so the log is read
      // from the top again.
      setView(v => ({ ...v, page: 1 }));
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
      await load(view);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const total = data?.total ?? 0;
  const pages = data?.pages ?? 1;
  const page = data?.page ?? 1;
  const size = data?.size ?? 10;

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/tools" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Tools
          </Link>
          <span className="text-ink-muted text-sm">Tools / Logbook</span>
        </div>

        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Logbook</h1>
          <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3 max-w-2xl">
            The things that are not part of the daily routine — what anybody wrote
            down, the assets that came in, a status that moved, and the maintenance
            that was completed.
          </p>
        </div>

        {error && (
          <div className="panel bg-surface border border-bad rounded-card p-4 mb-6 text-sm text-bad">
            {error}
          </div>
        )}
        {notice && !error && (
          <div className="panel bg-surface border border-good rounded-card p-4 mb-6 text-sm text-good">
            {notice}
          </div>
        )}

        {loading && !data ? (
          <p className="text-ink-muted text-sm">Reading the log…</p>
        ) : (
          <>
            <p className="text-sm text-ink-muted mb-4">
              {rangeLabel(view.from, view.to)} · {total} record{total === 1 ? '' : 's'}
            </p>

            <Figures figures={figures} />

            {data?.involved?.length > 0 && (
              <div className="panel bg-surface border border-rule-soft rounded-card p-6 mt-6">
                <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-3">
                  Who was involved
                </h2>
                <div className="flex flex-wrap gap-2">
                  {data.involved.slice(0, 12).map(person => (
                    <span key={person.name} className="pill pill-quiet text-xs">
                      {person.name} · {person.count}
                    </span>
                  ))}
                  {data.involved.length > 12 && (
                    <span className="pill pill-quiet text-xs text-ink-muted">
                      +{data.involved.length - 12} more
                    </span>
                  )}
                </div>
              </div>
            )}

            {mayWrite && (
              <form onSubmit={submit} className="panel bg-surface border border-rule-soft rounded-card p-6 lg:p-8 mt-6">
                <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-4">
                  Write down an activity
                </h2>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <KindField value={type} onChange={setType} kinds={kinds} />

                  <label className="block">
                    <span className="field-label">When it happened</span>
                    <input
                      type="datetime-local"
                      value={activityAt}
                      onChange={e => setActivityAt(e.target.value)}
                      className="field text-sm w-full"
                    />
                    <span className="text-[11px] text-ink-muted">
                      Left empty, the entry is filed under today.
                    </span>
                  </label>

                  <label className="block md:col-span-2">
                    <span className="field-label">What happened</span>
                    <textarea
                      value={note}
                      onChange={e => setNote(e.target.value)}
                      rows={3}
                      className="field text-sm w-full"
                      placeholder="e.g. The oil trap was cleaned and the kitchen was deep cleaned at closing."
                    />
                  </label>

                  <label className="block">
                    <span className="field-label">Who was involved</span>
                    <input
                      value={pocName}
                      onChange={e => setPocName(e.target.value)}
                      className="field text-sm w-full"
                      placeholder="Their name"
                    />
                    <span className="text-[11px] text-ink-muted">
                      Whoever it was — kept apart from the maintenance list on purpose.
                    </span>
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

            <div className="panel bg-surface border border-rule-soft rounded-card p-6 lg:p-8 mt-6">
              <div className="flex flex-wrap items-baseline justify-between gap-3 mb-2">
                <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted">
                  The log
                </h2>
                {total > 0 && (
                  <span className="text-xs text-ink-muted">
                    Showing {data.from}–{data.to} of {total}
                  </span>
                )}
              </div>
              <p className="text-xs text-ink-muted mb-4">
                The whole record, the latest first. A written entry shows when it was
                written down as well as when it happened.
              </p>

              {records.length === 0 ? (
                <p className="text-sm text-ink-muted italic">
                  Nothing is recorded for this view.
                </p>
              ) : (
                <div>
                  {records.map(item => (
                    <Record
                      key={item.id}
                      item={item}
                      canDelete={mayDelete}
                      onDelete={removeEntry}
                      busy={busy}
                    />
                  ))}
                </div>
              )}

              {total > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-4 mt-5 pt-4 border-t border-rule-soft">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setView(v => ({ ...v, page: Math.max(1, page - 1) }))}
                      disabled={page <= 1}
                      className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
                    >
                      ← Previous
                    </button>
                    <span className="text-xs text-ink-muted">
                      Page {page} of {pages}
                    </span>
                    <button
                      type="button"
                      onClick={() => setView(v => ({ ...v, page: Math.min(pages, page + 1) }))}
                      disabled={page >= pages}
                      className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
                    >
                      Next →
                    </button>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-ink-muted">
                    Show
                    <select
                      value={size}
                      onChange={e => setView(v => ({ ...v, size: Number(e.target.value), page: 1 }))}
                      className="field text-xs py-1"
                    >
                      {PAGE_SIZES.map(option => (
                        <option key={option} value={option}>{option}</option>
                      ))}
                    </select>
                    per page
                  </label>
                </div>
              )}
            </div>

            <Filters
              draft={draft}
              setDraft={setDraft}
              counts={counts}
              onApply={() => applyFilters({
                from: isoDay(draft.from) || '',
                to: isoDay(draft.to) || '',
                kind: draft.kind,
              })}
              onClear={clearFilters}
              onQuick={quickFilter}
            />
          </>
        )}
      </div>
    </main>
  );
}
