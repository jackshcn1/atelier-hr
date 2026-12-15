'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { isoDay } from '../../../lib/sales.js';
import { closingDateLabel, stillToExplain } from '../../../lib/dayClosing.js';

// The day closing — the list of the days the outlet has closed.
//
// **The whole record by default**, newest first, ten to a page with a select
// to show more, and the filters at the bottom. A page that starts narrowed
// shows the owner less than they asked for.
//
// One row is one closing. **Two closings can fall on the same date** — the
// outlet was closing twice a day for a few days while the habit was being
// learned — so the row carries the time the day was opened and closed, and
// not only the date.

const PAGE_SIZES = [10, 25, 50, 100];

const rupees = (value) =>
  value === null || value === undefined
    ? '—'
    : `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const STATUS_LABEL = {
  flagged: 'Flagged',
  waiting: 'Waiting',
  closed: 'Closed',
};

const STATUS_CLASS = {
  flagged: 'bg-warn-soft text-warn',
  waiting: 'bg-rule-soft text-ink-soft',
  closed: 'bg-accent-soft text-accent',
};

export default function DayClosingListPage() {
  /**
   * What the page is showing.
   *
   * **It may be named in the address** — `?from=&to=&page=&size=` — so a
   * view of the days can be sent to somebody or kept as a link. The address
   * is read **on the client, once**, before the days are loaded, because the
   * server has no address to read and two different views on one page tear
   * it down.
   */
  const [view, setView] = useState({ from: '', to: '', page: 1, size: 10 });
  const [settled, setSettled] = useState(false);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // The filters as they are being typed, before they are applied.
  const [draft, setDraft] = useState({ from: '', to: '' });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const size = Number(params.get('size'));
    setView({
      from: isoDay(params.get('from')) || '',
      to: isoDay(params.get('to')) || '',
      page: Math.max(1, Number(params.get('page')) || 1),
      size: PAGE_SIZES.includes(size) ? size : 10,
    });
    setSettled(true);
  }, []);

  /** The address always carries the view, so it can be kept as a link. */
  const writeAddress = useCallback((next) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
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
      const params = new URLSearchParams();
      if (forView.from) params.set('from', forView.from);
      if (forView.to) params.set('to', forView.to);
      if (forView.page > 1) params.set('page', String(forView.page));
      if (forView.size !== 10) params.set('size', String(forView.size));

      const res = await fetch(`/api/finance/day-closing?${params.toString()}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.success === false) {
        throw new Error(body.error || 'The days could not be read.');
      }
      setData(body);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!settled) return;
    writeAddress(view);
    load(view);
  }, [view, settled, load, writeAddress]);

  /** Read the days again from Petpooja, now. */
  async function readPetpoojaNow() {
    setNotice('');
    setBusy(true);
    try {
      const res = await fetch('/api/finance/sync/day-closing', { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.success === false) {
        setNotice(body.error || 'Petpooja could not be read.');
        return;
      }
      const lines = body.data?.lines || [];
      setNotice(lines.length ? lines.join(' · ') : 'Petpooja was read.');
      load(view);
    } catch (err) {
      setNotice(err.message);
    } finally {
      setBusy(false);
    }
  }

  const rows = data?.data || [];
  const page = data?.page || 1;
  const pages = data?.pages || 1;
  const size = data?.size || 10;

  const counts = useMemo(() => {
    const flagged = rows.filter((row) => row.status === 'flagged').length;
    const waiting = rows.filter((row) => row.status === 'waiting').length;
    return { flagged, waiting, closed: rows.length - flagged - waiting };
  }, [rows]);

  const applyFilters = (next) => setView((v) => ({ ...v, ...next, page: 1 }));

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/finance" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Finance
          </Link>
          <span className="text-ink-muted text-sm">Finance / Day Closing</span>
        </div>

        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Day Closing</h1>
          <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
            Each day the outlet closed in Petpooja: the cash, the card and the UPI the system expected
            against what was counted.
          </p>
          <p className="text-sm text-ink-soft mt-2">
            A day with a difference is <strong>flagged</strong> until somebody says why. The owner&apos;s
            own bills come off the cash difference — but the difference itself is still shown, so
            nothing is quietly written off.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 mb-8">
          <Link href="/finance/day-closing/complimentary" className="btn-secondary text-sm px-4 py-2.5">
            Owner complimentary bills
          </Link>
          <button
            type="button"
            onClick={readPetpoojaNow}
            disabled={busy}
            className="btn-secondary text-sm px-4 py-2.5 disabled:opacity-50"
          >
            {busy ? 'Reading Petpooja…' : 'Read Petpooja now'}
          </button>
          {notice && <p className="text-sm text-ink-soft">{notice}</p>}
        </div>

        {error && (
          <div className="panel bg-white border border-rule rounded-card p-6 mb-8">
            <p className="text-sm text-warn">{error}</p>
          </div>
        )}

        <div className="panel bg-white border border-rule rounded-card shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center gap-4 p-6 pb-4">
            <h2 className="text-lg font-medium text-ink">The days</h2>
            <span className="text-xs text-ink-muted">
              {counts.flagged} flagged · {counts.waiting} waiting · {counts.closed} closed
            </span>
          </div>

          {loading ? (
            <p className="p-6 pt-0 text-ink-soft">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="p-6 pt-0 text-ink-soft">
              No day has been closed yet. The days are read from Petpooja&apos;s Day End Summary — press
              &ldquo;Read Petpooja now&rdquo;, or wait for the nightly pull.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="table-head">
                    <th className="table-cell text-left">Day</th>
                    <th className="table-cell text-left">Opened</th>
                    <th className="table-cell text-right">Cash expected</th>
                    <th className="table-cell text-right">Cash counted</th>
                    <th className="table-cell text-right">Cash difference</th>
                    <th className="table-cell text-right">Still to explain</th>
                    <th className="table-cell text-right">Card difference</th>
                    <th className="table-cell text-right">UPI difference</th>
                    <th className="table-cell text-left">Stands</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const left = stillToExplain(row.figures);
                    return (
                    <tr key={row.id} className="border-t border-rule-soft">
                      <td className="table-cell">
                        <Link href={`/finance/day-closing/${row.closing_date}`} className="text-accent font-medium">
                          {closingDateLabel(row.closing_date)}
                        </Link>
                      </td>
                      <td className="table-cell text-ink-soft">{openedAt(row)}</td>
                      <td className="table-cell text-right">{rupees(row.figures.cash.expected)}</td>
                      <td className="table-cell text-right">{rupees(row.figures.cash.actual)}</td>
                      <td className="table-cell text-right">{rupees(row.figures.cash.gap)}</td>
                      <td className={`table-cell text-right ${left ? 'text-warn font-medium' : ''}`}>{rupees(left)}</td>
                      <td className="table-cell text-right">{rupees(row.figures.card.gap)}</td>
                      <td className="table-cell text-right">{rupees(row.figures.upi.gap)}</td>
                      <td className="table-cell">
                        <span className={`text-xs px-2 py-1 rounded-pill ${STATUS_CLASS[row.status]}`}>
                          {STATUS_LABEL[row.status]}
                        </span>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {rows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-4 p-6 pt-4 border-t border-rule-soft">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setView(v => ({ ...v, page: Math.max(1, page - 1) }))}
                  disabled={page <= 1}
                  className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
                >
                  ← Previous
                </button>
                <span className="text-xs text-ink-muted">Page {page} of {pages}</span>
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

          {/* The filters are at the bottom, the way the owner asked for them. */}
          <div className="panel bg-white border border-rule-soft rounded-card p-6 m-6">
            <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-4">Filters</h2>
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
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={() => applyFilters({ from: isoDay(draft.from) || '', to: isoDay(draft.to) || '' })}
                  className="btn-primary text-sm px-5 py-2.5"
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={() => { setDraft({ from: '', to: '' }); applyFilters({ from: '', to: '' }); }}
                  className="btn-secondary text-sm px-4 py-2.5"
                >
                  Clear
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

/** When the day was opened, in the outlet's own time. */
function openedAt(row) {
  const start = row.day_start_at;
  if (!start) return '—';
  const ist = new Date(new Date(start).getTime() + 5.5 * 60 * 60 * 1000);
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
