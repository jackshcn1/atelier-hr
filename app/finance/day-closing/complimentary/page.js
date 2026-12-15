'use client';

/**
 * app/finance/day-closing/complimentary/page.js — the owner's own bills.
 *
 * **A bill the owner gives away closes under Cash in Petpooja.** The system
 * says cash came in and the drawer never had it, so the day looks short by
 * exactly that amount. These bills are registered here, and the gap they
 * explain comes off the gap.
 *
 * **The difference is still shown.** A day that looks tidy only because the
 * money was quietly written off is not a tidy day — it is an unexplained one.
 * So the register is a *known line*, not a silent adjustment.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { isoDay } from '../../../../lib/sales.js';
import { closingDateLabel } from '../../../../lib/dayClosing.js';

const rupees = (value) =>
  value === null || value === undefined
    ? '—'
    : `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function OwnerComplimentaryPage() {
  const [view, setView] = useState({ from: '', to: '' });
  const [settled, setSettled] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState({ from: '', to: '' });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setView({
      from: isoDay(params.get('from')) || '',
      to: isoDay(params.get('to')) || '',
    });
    setSettled(true);
  }, []);

  const load = useCallback(async (forView) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (forView.from) params.set('from', forView.from);
      if (forView.to) params.set('to', forView.to);
      const res = await fetch(`/api/finance/day-closing/complimentary?${params.toString()}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.success === false) throw new Error(body.error || 'The register could not be read.');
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
    load(view);
  }, [view, settled, load]);

  const rows = data?.data || [];
  const total = data?.total ?? 0;

  const byDay = useMemo(() => {
    const days = {};
    for (const bill of rows) {
      days[bill.bill_date] = (days[bill.bill_date] || 0) + (Number(bill.amount) || 0);
    }
    return Object.entries(days).sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [rows]);

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/finance/day-closing" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Day Closing
          </Link>
          <span className="text-ink-muted text-sm">Finance / Day Closing / Owner complimentary bills</span>
        </div>

        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Owner complimentary bills</h1>
          <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
            The bills the owner gave away. They close under Cash in Petpooja, so the day looks short by
            exactly their amount — and this is where that is written down.
          </p>
          <p className="text-sm text-ink-soft mt-2">
            The day&apos;s difference is still shown beside them. Nothing is quietly written off.
          </p>
        </div>

        <div className="flex flex-wrap gap-3 mb-8">
          <Link href="/finance/day-closing/complimentary/new" className="btn-primary text-sm px-5 py-2.5">
            Add a bill
          </Link>
        </div>

        {error && (
          <div className="panel bg-white border border-rule rounded-card p-6 mb-8">
            <p className="text-sm text-warn">{error}</p>
          </div>
        )}

        <div className="panel bg-white border border-rule rounded-card shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-4 p-6 pb-4">
            <h2 className="text-lg font-medium text-ink">The register</h2>
            <p className="text-sm text-ink-muted">
              {rows.length} bill{rows.length === 1 ? '' : 's'} · {rupees(total)} in all
            </p>
          </div>

          {loading ? (
            <p className="p-6 pt-0 text-ink-soft">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="p-6 pt-0 text-ink-soft">
              Nothing registered yet. A bill the owner gives away is a bill the drawer never had — so
              it is written down here, and it comes off the day&apos;s difference.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="table-head">
                    <th className="table-cell text-left">Bill</th>
                    <th className="table-cell text-left">Day</th>
                    <th className="table-cell text-right">Amount</th>
                    <th className="table-cell text-left">Note</th>
                    <th className="table-cell text-left">Signed copy</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((bill) => (
                    <tr key={bill.id} className="border-t border-rule-soft">
                      <td className="table-cell font-medium">{bill.bill_no}</td>
                      <td className="table-cell text-ink-soft">{closingDateLabel(bill.bill_date)}</td>
                      <td className="table-cell text-right tabular-nums">{rupees(bill.amount)}</td>
                      <td className="table-cell text-ink-soft">{bill.note || '—'}</td>
                      <td className="table-cell">
                        {bill.receipt_url ? (
                          <a
                            href={`/api/finance/day-closing/complimentary/${bill.id}/receipt`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-accent"
                          >
                            Open it
                          </a>
                        ) : (
                          <span className="text-ink-muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {byDay.length > 0 && (
            <div className="p-6 pt-2 border-t border-rule-soft">
              <h3 className="text-sm font-medium text-ink mb-2">The day&apos;s totals</h3>
              <ul className="text-sm text-ink-soft space-y-1">
                {byDay.map(([day, sum]) => (
                  <li key={day}>
                    <Link href={`/finance/day-closing/${day}`} className="text-accent">
                      {closingDateLabel(day)}
                    </Link>{' '}
                    — {rupees(sum)}
                  </li>
                ))}
              </ul>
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
                  onClick={() => setView({ from: isoDay(draft.from) || '', to: isoDay(draft.to) || '' })}
                  className="btn-primary text-sm px-5 py-2.5"
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={() => { setDraft({ from: '', to: '' }); setView({ from: '', to: '' }); }}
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
