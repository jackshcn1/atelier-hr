'use client';

/**
 * app/finance/day-closing/[date]/upi/page.js — the actual UPI for a day.
 *
 * **The UPI is the one figure the system cannot know.** The closing screen in
 * Petpooja says what it took on cash and on card; it says nothing about UPI.
 * So the money that came in by UPI on the day is the owner&apos;s own figure,
 * and this is where he writes it down.
 *
 * It is on its own page because it is something a person types in — and the
 * day it belongs to keeps the results.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { closingDateLabel } from '../../../../../lib/dayClosing.js';

export default function DayClosingUpiPage({ params }) {
  const date = params?.date;

  const [closing, setClosing] = useState(null);
  const [powers, setPowers] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const [actual, setActual] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/finance/day-closing?date=${encodeURIComponent(date)}`, { cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || body.success === false) throw new Error(body.error || 'This day could not be read.');
        const first = (body.data || [])[0] || null;
        setClosing(first);
        setPowers(body.powers || {});
        setActual(first?.actual_upi === null || first?.actual_upi === undefined ? '' : String(first.actual_upi));
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [date]);

  async function save(event) {
    event.preventDefault();
    if (!closing) return;
    setMessage('');
    setBusy(true);
    try {
      const res = await fetch('/api/finance/day-closing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ closing_id: closing.id, actual_upi: actual.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.success === false) {
        setMessage(body.error || 'Could not save the actual UPI.');
        return;
      }
      setMessage('The actual UPI is saved.');
      setClosing({ ...closing, actual_upi: body.data?.actual_upi ?? null });
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-2xl mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href={`/finance/day-closing/${date}`} className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← {closingDateLabel(date)}
          </Link>
          <span className="text-ink-muted text-sm">Finance / Day Closing / Actual UPI</span>
        </div>

        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">The actual UPI</h1>
          <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
            What came in by UPI on {closingDateLabel(date)}.
          </p>
          <p className="text-sm text-ink-soft mt-2">
            Petpooja&apos;s closing screen does not show the UPI, so this is the one figure that only
            you have. The system&apos;s own figure is shown beside it, so the two can be compared.
          </p>
        </div>

        {loading ? (
          <p className="text-ink-soft">Loading…</p>
        ) : error ? (
          <p className="text-sm text-warn">{error}</p>
        ) : !closing ? (
          <p className="text-sm text-ink-soft">This day was not closed in Petpooja.</p>
        ) : (
          <div className="panel bg-white border border-rule rounded-card shadow-sm p-6 lg:p-8">
            <div className="panel-body space-y-6">
              <div className="flex items-baseline justify-between gap-4 text-sm">
                <span className="text-ink-soft">The system took by UPI</span>
                <span className="text-ink font-medium tabular-nums">
                  {closing.system_upi === null || closing.system_upi === undefined
                    ? 'not read'
                    : `₹${Number(closing.system_upi).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                </span>
              </div>

              <form onSubmit={save} className="space-y-6">
                <div className="field">
                  <label className="field-label block text-sm font-medium mb-2">The actual UPI (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={actual}
                    onChange={e => setActual(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                  />
                  <p className="text-xs text-ink-soft mt-1.5">
                    Leave it empty if the figure is not known yet — the day then waits rather than
                    showing a wrong number.
                  </p>
                  <p className="text-xs text-ink-soft mt-1.5">
                    <strong>Once a figure is written down, only an administrator can change it.</strong>{' '}
                    The first one is yours to write; the second one is the books&apos; own.
                  </p>
                </div>

                <div className="flex gap-4 pt-2">
                  <button type="submit" disabled={busy} className="btn-primary px-6 py-3 disabled:opacity-50">
                    {busy ? 'Saving…' : 'Save the actual UPI'}
                  </button>
                </div>

                {message && <p className="text-sm text-ink-soft">{message}</p>}
              </form>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
