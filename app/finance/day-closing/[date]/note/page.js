'use client';

/**
 * app/finance/day-closing/[date]/note/page.js — a note on a closed day.
 *
 * **A difference is unexplained until somebody says why.** The billers are
 * the ones who see the drawer and know what happened, so a note is not a
 * management act — it is the person who was on the floor saying what they
 * saw.
 *
 * Two kinds of note:
 *
 *   note        what somebody saw — no amount, no tender
 *   correction  how much of the difference it accounts for, and for which
 *               tender
 *
 * A correction is a number, so it must say which number it moves.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { closingDateLabel } from '../../../../../lib/dayClosing.js';

const TENDERS = [
  { value: 'cash', label: 'Cash in the drawer' },
  { value: 'card', label: 'Card' },
  { value: 'upi', label: 'UPI' },
];

export default function DayClosingNotePage({ params }) {
  const date = params?.date;

  const [closing, setClosing] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const [kind, setKind] = useState('note');
  const [tender, setTender] = useState('cash');
  const [amount, setAmount] = useState('');
  const [body, setBody] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/finance/day-closing?date=${encodeURIComponent(date)}`, { cache: 'no-store' });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || payload.success === false) throw new Error(payload.error || 'This day could not be read.');
        setClosing((payload.data || [])[0] || null);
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
      const res = await fetch('/api/finance/day-closing/note', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          closing_id: closing.id,
          kind,
          tender: kind === 'correction' ? tender : null,
          amount: kind === 'correction' ? amount : null,
          body,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || payload.success === false) {
        setMessage(payload.error || 'Could not save the note.');
        return;
      }
      setMessage('The note is written down.');
      setBody('');
      setAmount('');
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
          <span className="text-ink-muted text-sm">Finance / Day Closing / A note</span>
        </div>

        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">A note on the day</h1>
          <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
            What was seen on {closingDateLabel(date)}.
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
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setKind('note')}
                  className={`px-5 py-2.5 rounded-control text-sm border ${
                    kind === 'note' ? 'bg-ink text-white border-ink' : 'border-rule text-ink-soft'
                  }`}
                >
                  A note
                </button>
                <button
                  type="button"
                  onClick={() => setKind('correction')}
                  className={`px-5 py-2.5 rounded-control text-sm border ${
                    kind === 'correction' ? 'bg-ink text-white border-ink' : 'border-rule text-ink-soft'
                  }`}
                >
                  A correction
                </button>
              </div>

              <p className="text-sm text-ink-soft">
                {kind === 'note'
                  ? 'What you saw. It stays on the day, and the day is still flagged until the difference is accounted for.'
                  : 'How much of the difference this accounts for, and for which tender.'}
              </p>

              <form onSubmit={save} className="space-y-6">
                {kind === 'correction' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="field">
                      <label className="field-label block text-sm font-medium mb-2">Which tender</label>
                      <select
                        value={tender}
                        onChange={e => setTender(e.target.value)}
                        className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                      >
                        {TENDERS.map(option => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label className="field-label block text-sm font-medium mb-2">The amount it accounts for (₹)</label>
                      <input
                        type="number"
                        step="0.01"
                        value={amount}
                        onChange={e => setAmount(e.target.value)}
                        placeholder="0.00"
                        required
                        className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                      />
                    </div>
                  </div>
                )}

                <div className="field">
                  <label className="field-label block text-sm font-medium mb-2">What was seen</label>
                  <textarea
                    value={body}
                    onChange={e => setBody(e.target.value)}
                    rows={4}
                    placeholder="e.g. The drawer was counted twice — the second count was 770 short"
                    required
                    className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                  />
                </div>

                <div className="flex gap-4 pt-2">
                  <button type="submit" disabled={busy} className="btn-primary px-6 py-3 disabled:opacity-50">
                    {busy ? 'Saving…' : 'Write it down'}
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
