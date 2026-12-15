'use client';

/**
 * app/finance/day-closing/[date]/page.js — one closed day, in full.
 *
 * What the closing of a day is made of:
 *
 *   the three tenders   the cash, the card and the UPI — what the system
 *                       expected against what was counted
 *   the difference      expected minus counted, and what explains it
 *   the owner&apos;s bills   the bills the owner gave away, which close under
 *                       Cash in Petpooja and so come off the cash difference
 *   what was counted   the notes the cashier counted, note by note
 *   the thread         what the billers saw, and what each correction
 *                       accounts for
 *
 * **The difference is never netted away silently.** The gross difference, the
 * owner&apos;s line and the difference that is left over are three separate
 * numbers, and all three are shown — because a day that looks tidy only
 * because the money was quietly written off is not a tidy day, it is an
 * unexplained one.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { closingDateLabel } from '../../../../lib/dayClosing.js';

const rupees = (value) =>
  value === null || value === undefined
    ? '—'
    : `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const TENDER_LABEL = { cash: 'Cash in the drawer', card: 'Card', upi: 'UPI' };

const STATUS_BAND = {
  flagged: 'border-warn text-warn',
  waiting: 'border-rule text-ink-soft',
  closed: 'border-accent text-accent',
};

export default function DayClosingPage({ params }) {
  const date = params?.date;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/finance/day-closing?date=${encodeURIComponent(date)}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.success === false) throw new Error(body.error || 'This day could not be read.');
      setData(body);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => { load(); }, [load]);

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
      load();
    } catch (err) {
      setNotice(err.message);
    } finally {
      setBusy(false);
    }
  }

  const closings = data?.data || [];

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/finance/day-closing" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Day Closing
          </Link>
          <span className="text-ink-muted text-sm">Finance / Day Closing / {closingDateLabel(date)}</span>
        </div>

        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">{closingDateLabel(date)}</h1>
          <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
            The day the outlet closed, read back from Petpooja.
          </p>
        </div>

        {error && (
          <div className="panel bg-white border border-rule rounded-card p-6 mb-8">
            <p className="text-sm text-warn">{error}</p>
          </div>
        )}

        {loading ? (
          <p className="text-ink-soft">Loading…</p>
        ) : closings.length === 0 ? (
          <div className="panel bg-white border border-rule rounded-card p-8">
            <p className="text-ink-soft">
              This day was not closed in Petpooja — so there is nothing to close here. The days are
              read from Petpooja&apos;s Day End Summary.
            </p>
            <button
              type="button"
              onClick={readPetpoojaNow}
              disabled={busy}
              className="btn-primary text-sm px-5 py-2.5 mt-4 disabled:opacity-50"
            >
              {busy ? 'Reading Petpooja…' : 'Read Petpooja now'}
            </button>
            {notice && <p className="text-sm text-ink-soft mt-3">{notice}</p>}
          </div>
        ) : (
          closings.map((closing) => <Closing key={closing.id} closing={closing} onRead={readPetpoojaNow} busy={busy} notice={notice} />)
        )}
      </div>
    </main>
  );
}

function Closing({ closing, onRead, busy, notice }) {
  const { figures } = closing;

  return (
    <>
      <div className={`panel bg-white border-l-4 rounded-card shadow-sm p-6 mb-8 ${STATUS_BAND[closing.status]}`}>
        <p className="text-sm font-medium">{closing.statusLine}</p>
        <p className="text-xs text-ink-muted mt-1">
          Opened {closing.day_start_at ? istMoment(closing.day_start_at) : '—'} · closed{' '}
          {closing.day_end_at ? istMoment(closing.day_end_at) : '—'}
          {closing.invoice_range && closing.invoice_range !== '-' ? ` · bills ${closing.invoice_range}` : ''}
        </p>
        <div className="flex flex-wrap gap-3 mt-4">
          <Link href={`/finance/day-closing/${closing.closing_date}/upi`} className="btn-primary text-sm px-4 py-2">
            Enter the actual UPI
          </Link>
          <Link href={`/finance/day-closing/${closing.closing_date}/note`} className="btn-secondary text-sm px-4 py-2">
            Add a note
          </Link>
          <Link href="/finance/day-closing/complimentary" className="btn-secondary text-sm px-4 py-2">
            Owner complimentary bills
          </Link>
          <button type="button" onClick={onRead} disabled={busy} className="btn-secondary text-sm px-4 py-2 disabled:opacity-50">
            {busy ? 'Reading Petpooja…' : 'Read Petpooja now'}
          </button>
        </div>
        {notice && <p className="text-sm text-ink-soft mt-3">{notice}</p>}
      </div>

      {/* The three tenders, and the difference in each. */}
      <div className="panel bg-white border border-rule rounded-card shadow-sm overflow-hidden mb-8">
        <h2 className="text-lg font-medium text-ink p-6 pb-2">The three tenders</h2>
        <p className="text-xs text-ink-soft px-6 pb-4">
          The system says what it took; the count says what was there. The difference is expected minus
          counted — and what explains it is shown beside it, never folded into it.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="table-head">
                <th className="table-cell text-left">Tender</th>
                <th className="table-cell text-right">The system says</th>
                <th className="table-cell text-right">Counted</th>
                <th className="table-cell text-right">The difference</th>
                <th className="table-cell text-right">Explained by</th>
                <th className="table-cell text-right">Left over</th>
              </tr>
            </thead>
            <tbody>
              {['cash', 'card', 'upi'].map((tender) => {
                const t = figures[tender];
                const over = t.unexplained !== null && Math.abs(t.unexplained) >= 1;
                // **A figure that is not known is a dash, not a zero.** The UPI
                // has no difference until the actual UPI is in.
                const known = t.gap !== null;
                return (
                  <tr key={tender} className="border-t border-rule-soft">
                    <td className="table-cell font-medium">{TENDER_LABEL[tender]}</td>
                    <td className="table-cell text-right">{rupees(t.expected)}</td>
                    <td className="table-cell text-right">{rupees(t.actual)}</td>
                    <td className="table-cell text-right">{rupees(t.gap)}</td>
                    <td className="table-cell text-right">{known ? rupees(t.explained) : '—'}</td>
                    <td className={`table-cell text-right ${over ? 'text-warn font-medium' : ''}`}>{rupees(t.unexplained)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* The drawer money, and the owner's bills that come off it. */}
      <div className="panel bg-white border border-rule rounded-card shadow-sm p-6 lg:p-8 mb-8">
        <h2 className="text-lg font-medium text-ink mb-4">The drawer</h2>
        <dl className="space-y-2 text-sm">
          <Line label="Opening float" value={rupees(closing.opening_cash)} />
          <Line label="Cash the system took" value={rupees(closing.cash_sales)} />
          <Line label="The drawer should have held" value={rupees(closing.expected_cash)} strong />
          <Line
            label={`Less the owner's own bills (${figures.ownerComplimentary.count} on this day)`}
            value={figures.ownerComplimentary.total ? `− ${rupees(figures.ownerComplimentary.total)}` : rupees(0)}
          />
          <Line label="So the drawer should have held" value={rupees(Number(closing.expected_cash || 0) - figures.ownerComplimentary.total)} strong />
          <Line label="What was counted" value={rupees(closing.actual_cash)} />
          <Line label="The difference left over" value={rupees(figures.cash.unexplained)} strong />
        </dl>

        {closing.ownerBills?.length > 0 && (
          <div className="mt-5">
            <h3 className="text-sm font-medium text-ink mb-2">The owner&apos;s bills on this day</h3>
            <ul className="text-sm text-ink-soft space-y-1">
              {closing.ownerBills.map((bill) => (
                <li key={bill.id}>
                  <span className="font-medium text-ink">{bill.bill_no}</span> — {rupees(bill.amount)}
                  {bill.note ? ` — ${bill.note}` : ''}
                  {bill.receipt_url && (
                    <>
                      {' '}
                      <a
                        href={`/api/finance/day-closing/complimentary/${bill.id}/receipt`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-accent"
                      >
                        signed copy
                      </a>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* What was counted. */}
      {closing.denominations?.length > 0 && (
        <div className="panel bg-white border border-rule rounded-card shadow-sm p-6 lg:p-8 mb-8">
          <h2 className="text-lg font-medium text-ink mb-2">What was counted</h2>
          <p className="text-xs text-ink-soft mb-4">
            The notes the cashier counted at the end of the day, as Petpooja recorded them.
          </p>
          <p className="text-sm">
            {closing.denominations.map((d) => `${d.note} × ${d.qty}`).join(' · ')}
          </p>
          <p className="text-sm text-ink-muted mt-2">
            {rupees(closing.denominations.reduce((sum, d) => sum + (Number(d.total) || 0), 0))} in the notes.
          </p>
        </div>
      )}

      {/* The thread. */}
      <div className="panel bg-white border border-rule rounded-card shadow-sm p-6 lg:p-8">
        <h2 className="text-lg font-medium text-ink mb-2">The notes</h2>
        <p className="text-xs text-ink-soft mb-4">
          What the billers saw. A correction says how much of the difference it accounts for, and for
          which tender.
        </p>

        {closing.notes?.length === 0 ? (
          <p className="text-sm text-ink-soft">
            Nothing has been written down about this day. A difference stays flagged until somebody
            says why.
          </p>
        ) : (
          <ul className="space-y-4">
            {closing.notes.map((note) => (
              <li key={note.id} className="border-l-2 border-rule-soft pl-4">
                <p className="text-sm">{note.body}</p>
                <p className="text-xs text-ink-muted mt-1">
                  {note.kind === 'correction'
                    ? `Correction — ${TENDER_LABEL[note.tender] || note.tender}, ${rupees(note.amount)}`
                    : 'Note'}
                  {note.author_name ? ` · ${note.author_name}` : ''} · {whenWritten(note.created_at)}
                </p>
              </li>
            ))}
          </ul>
        )}

        <Link href={`/finance/day-closing/${closing.closing_date}/note`} className="btn-secondary text-sm px-4 py-2 mt-5 inline-block">
          Add a note
        </Link>
      </div>
    </>
  );
}

function Line({ label, value, strong }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={strong ? 'text-ink font-medium' : 'text-ink-soft'}>{label}</dt>
      <dd className={strong ? 'text-ink font-medium tabular-nums' : 'text-ink-soft tabular-nums'}>{value}</dd>
    </div>
  );
}

/** A moment in the outlet's own time. */
function istMoment(value) {
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return String(value);
  const ist = new Date(parsed.getTime() + 5.5 * 60 * 60 * 1000);
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${ist.getUTCDate()} ${names[ist.getUTCMonth()]} ${ist.getUTCFullYear()} at ${hh}:${mm}`;
}

/** When a note was written down. */
function whenWritten(value) {
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
