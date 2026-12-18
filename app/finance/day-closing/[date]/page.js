'use client';

/**
 * app/finance/day-closing/[date]/page.js — one closed day, in full.
 *
 * What the closing of a day is made of:
 *
 *   the three tenders   the cash, the card and the UPI — what the system
 *                       expected against what was counted
 *   the variance        counted minus expected, and what explains it
 *   the owner&apos;s bills   the bills the owner gave away, which close under
 *                       Cash in Petpooja and so come off a cash **short**
 *   what was counted   the notes the cashier counted, note by note
 *   the thread         what the billers saw, and what each correction
 *                       accounts for
 *   the administrator's hand   what an administrator reduced by hand, and
 *                       why — and the mark that lifts the flag
 *
 * **The variance is never netted away silently.** The gross variance, what
 * explains it and the variance that is left over are three separate numbers,
 * and all three are shown — because a day that looks tidy only because the
 * money was quietly written off is not a tidy day, it is an unexplained one.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { closingDateLabel, denominationTotal, signedRupees } from '../../../../lib/dayClosing.js';

const rupees = (value) =>
  value === null || value === undefined
    ? '—'
    : `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const TENDER_LABEL = { cash: 'Cash in the drawer', card: 'Card', upi: 'UPI' };

const STATUS_BAND = {
  flagged: 'border-warn text-warn',
  waiting: 'border-rule text-ink-soft',
  closed: 'border-accent text-accent',
  verified: 'border-accent text-accent',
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
  const powers = data?.powers || {};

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
          <div className="panel bg-surface border border-rule rounded-card p-6 mb-8">
            <p className="text-sm text-warn">{error}</p>
          </div>
        )}

        {loading ? (
          <p className="text-ink-soft">Loading…</p>
        ) : closings.length === 0 ? (
          <div className="panel bg-surface border border-rule rounded-card p-8">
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
          closings.map((closing) => (
            <Closing
              key={closing.id}
              closing={closing}
              powers={powers}
              onRead={readPetpoojaNow}
              onChange={load}
              busy={busy}
              notice={notice}
            />
          ))
        )}
      </div>
    </main>
  );
}

function Closing({ closing, powers, onRead, onChange, busy, notice }) {
  const { figures } = closing;

  /**
   * What the administrator has written down by hand.
   *
   * **Nothing is written until Save is pressed.** The owner's rule: *"But also
   * add a save button to ensure something is not corrected accidentally."*
   */
  const [draft, setDraft] = useState(() => {
    const start = { cash: { amount: '', note: '' }, card: { amount: '', note: '' }, upi: { amount: '', note: '' } };
    for (const row of closing.adjustments || []) {
      if (!(row.tender in start)) continue;
      start[row.tender] = { amount: String(row.amount ?? ''), note: row.note || '' };
    }
    return start;
  });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [verifyNote, setVerifyNote] = useState(closing.verified_note || '');
  const [verifying, setVerifying] = useState(false);
  const [checking, setChecking] = useState(false);
  const [edcMessage, setEdcMessage] = useState('');
  const [waiting, setWaiting] = useState(false);
  const askedAt = useRef(null);
  const pollTimer = useRef(null);

  useEffect(() => () => {
    if (pollTimer.current) clearTimeout(pollTimer.current);
  }, []);

  /**
   * The check has been done — the office machine has answered.
   */
  useEffect(() => {
    if (!waiting) return;
    const checked = closing.edcCheck?.checked_at || null;
    if (!askedAt.current || !checked || checked === askedAt.current) return;
    if (pollTimer.current) clearTimeout(pollTimer.current);
    setWaiting(false);
    setEdcMessage('The card machines were read.');
  }, [waiting, closing.edcCheck]);

  /**
   * Read the two card machines for this day, now.
   *
   * **The card total they took becomes the day's actual card, and their UPI
   * total becomes the day's actual UPI** — the figure the system could not
   * give. The cashier's own card figure is kept and compared, and a difference
   * is written into the day's notes.
   *
   * **The machines are only reachable from India**, so from the hosted site
   * the check is *asked for* and the office machine does it. The page waits
   * for the answer and says so.
   */
  async function checkMachines() {
    setEdcMessage('');
    setChecking(true);
    try {
      const res = await fetch('/api/finance/day-closing/edc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ closing_id: closing.id }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.success === false) {
        setEdcMessage(body.error || 'The card machines could not be read.');
        return;
      }

      if (body.data?.asked) {
        // **The office machine is asked to do it.**
        askedAt.current = closing.edcCheck?.checked_at || null;
        setWaiting(true);
        setEdcMessage(
          body.message ||
            'The card machines can only be read from the office machine. The check has been asked for.',
        );
        pollForTheCheck(0);
        return;
      }

      const lines = body.data?.lines || [];
      setEdcMessage(lines.length ? lines.join(' · ') : 'The card machines were read.');
      onChange();
    } catch (err) {
      setEdcMessage(err.message);
    } finally {
      setChecking(false);
    }
  }

  /**
   * Wait for the office machine's answer.
   *
   * The office machine looks every minute, so the page looks every fifteen
   * seconds for a couple of minutes and then stops.
   */
  function pollForTheCheck(attempt) {
    if (attempt > 8) {
      setWaiting(false);
      setEdcMessage('The check is waiting for the office machine. It will be done there.');
      return;
    }
    pollTimer.current = setTimeout(async () => {
      await load();
      pollForTheCheck(attempt + 1);
    }, 15000);
  }

  /** Save the administrator's own figures. */
  async function saveAdjustments() {
    setMessage('');
    setSaving(true);
    try {
      const res = await fetch('/api/finance/day-closing/adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          closing_id: closing.id,
          adjustments: ['cash', 'card', 'upi'].map((tender) => ({
            tender,
            amount: draft[tender].amount.trim(),
            note: draft[tender].note.trim(),
          })),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.success === false) {
        setMessage(body.error || 'The adjustment could not be saved.');
        return;
      }
      setMessage('Saved.');
      onChange();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setSaving(false);
    }
  }

  /** Lift the flag, or put it back. */
  async function markVerified(verified) {
    setMessage('');
    setVerifying(true);
    try {
      const res = await fetch('/api/finance/day-closing/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ closing_id: closing.id, verified, note: verifyNote.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.success === false) {
        setMessage(body.error || 'The mark could not be saved.');
        return;
      }
      setMessage(verified ? 'Marked as admin verified.' : 'The mark was taken away.');
      onChange();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setVerifying(false);
    }
  }

  return (
    <>
      <div className={`panel bg-surface border-l-4 rounded-card p-6 mb-8 ${STATUS_BAND[closing.status]}`}>
        <p className="text-sm font-medium">{closing.statusLine}</p>
        <p className="text-xs text-ink-muted mt-1">
          Opened {closing.day_start_at ? istMoment(closing.day_start_at) : '—'} · closed{' '}
          {closing.day_end_at ? istMoment(closing.day_end_at) : '—'}
          {closing.invoice_range && closing.invoice_range !== '-' ? ` · bills ${closing.invoice_range}` : ''}
        </p>
        {closing.verified_at && (
          <p className="text-xs text-ink-muted mt-1">
            Marked as admin verified by {closing.verified_by_name || 'an administrator'} on{' '}
            {whenWritten(closing.verified_at)}
            {closing.verified_note ? ` — ${closing.verified_note}` : ''}
          </p>
        )}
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

      {/* The three tenders, and the variance in each. */}
      <div className="panel bg-surface border border-rule rounded-card overflow-hidden mb-8">
        <h2 className="text-lg font-medium text-ink p-6 pb-2">The three tenders</h2>
        <p className="text-xs text-ink-soft px-6 pb-4">
          The system says what it took; the count says what was there. The variance is counted minus
          expected — <strong>so a negative figure is a short</strong> — and what explains it is shown
          beside it, never folded into it.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="table-head">
                <th className="table-cell text-left">Tender</th>
                <th className="table-cell text-right">The system says</th>
                <th className="table-cell text-right">Counted</th>
                <th className="table-cell text-right">The variance</th>
                <th className="table-cell text-right">Explained by</th>
                <th className="table-cell text-right">Left over</th>
              </tr>
            </thead>
            <tbody>
              {['cash', 'card', 'upi'].map((tender) => {
                const t = figures[tender];
                const over = t.remaining !== null && Math.abs(t.remaining) >= 1;
                // **A figure that is not known is a dash, not a zero.** The UPI
                // has no variance until the actual UPI is in.
                const known = t.variance !== null;
                return (
                  <tr key={tender} className="border-t border-rule-soft">
                    <td className="table-cell font-medium">{TENDER_LABEL[tender]}</td>
                    <td className="table-cell text-right">{rupees(t.expected)}</td>
                    <td className="table-cell text-right">{rupees(t.actual)}</td>
                    <td className={`table-cell text-right tabular-nums ${t.variance < 0 ? 'text-warn font-medium' : ''}`}>
                      {signedRupees(t.variance)}
                    </td>
                    <td className="table-cell text-right">{known ? rupees(t.explained) : '—'}</td>
                    <td className={`table-cell text-right tabular-nums ${over ? 'text-warn font-medium' : ''}`}>
                      {signedRupees(t.remaining)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* The two card machines, and what they took. */}
      <EdcPanel
        closing={closing}
        mayCheck={powers.check}
        onCheck={checkMachines}
        busy={checking}
        waiting={waiting}
        message={edcMessage}
      />

      {/* The drawer money, and the owner's bills that come off it. */}
      <div className="panel bg-surface border border-rule rounded-card p-6 lg:p-8 mb-8">
        <h2 className="text-lg font-medium text-ink mb-4">The drawer</h2>
        <dl className="space-y-2 text-sm">
          <Line label="Opening float" value={rupees(closing.opening_cash)} />
          <Line label="Cash the system took" value={rupees(closing.cash_sales)} />
          <Line label="The drawer should have held" value={rupees(closing.expected_cash)} strong />
          <Line
            label={`Less the owner's own bills (${figures.ownerComplimentary.count} on this day)`}
            value={figures.ownerComplimentary.total ? `− ${rupees(figures.ownerComplimentary.total)}` : rupees(0)}
          />
          <Line label="So the drawer should have held" value={rupees(drawerExpected(closing, figures))} strong />
          <Line label="What was counted" value={rupees(closing.actual_cash)} />
          <Line label="The variance left over" value={signedRupees(figures.cash.remaining)} strong />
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

      {/* The administrator's own hand. */}
      {(powers.adjust || powers.verify) && (
        <div className="panel bg-surface border border-rule rounded-card p-6 lg:p-8 mb-8">
          <h2 className="text-lg font-medium text-ink mb-2">For an administrator</h2>
          <p className="text-xs text-ink-soft mb-5">
            Reduce a variance by hand when somebody has given a good reason — a bill entered in error, or
            something like that. <strong>Nothing is saved until you press Save</strong>, so a stray
            keystroke changes nothing.
          </p>

          {powers.adjust && (
            <div className="space-y-4">
              {['cash', 'card', 'upi'].map((tender) => (
                <div key={tender} className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                  <div>
                    <span className="field-label">{TENDER_LABEL[tender]}</span>
                    <p className="text-xs text-ink-muted">
                      Variance {signedRupees(figures[tender].variance)} · left over {signedRupees(figures[tender].remaining)}
                    </p>
                  </div>
                  <label className="block">
                    <span className="field-label">Reduce by (₹)</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={draft[tender].amount}
                      onChange={e => setDraft(d => ({ ...d, [tender]: { ...d[tender], amount: e.target.value } }))}
                      placeholder="0.00"
                      className="field text-sm w-full"
                    />
                  </label>
                  <label className="block">
                    <span className="field-label">The reason</span>
                    <input
                      type="text"
                      value={draft[tender].note}
                      onChange={e => setDraft(d => ({ ...d, [tender]: { ...d[tender], note: e.target.value } }))}
                      placeholder="Why this is right"
                      className="field text-sm w-full"
                    />
                  </label>
                </div>
              ))}

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={saveAdjustments}
                  disabled={saving}
                  className="btn-primary text-sm px-5 py-2.5 disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save'}
                </button>
                <p className="text-xs text-ink-muted">An empty figure takes the adjustment away again.</p>
              </div>
            </div>
          )}

          {powers.verify && (
            <div className="border-t border-rule-soft mt-6 pt-5">
              <h3 className="text-sm font-medium text-ink mb-2">Lift the flag</h3>
              <p className="text-xs text-ink-soft mb-3">
                <strong>A super administrator may mark a day as admin verified</strong> — it says the day
                has been looked at and accepted. The figures are not changed by it.
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <label className="block flex-1 min-w-[16rem]">
                  <span className="field-label">Why (optional)</span>
                  <input
                    type="text"
                    value={verifyNote}
                    onChange={e => setVerifyNote(e.target.value)}
                    placeholder="What was checked"
                    className="field text-sm w-full"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => markVerified(!closing.verified_at)}
                  disabled={verifying}
                  className={closing.verified_at ? 'btn-secondary text-sm px-5 py-2.5' : 'btn-primary text-sm px-5 py-2.5'}
                >
                  {verifying
                    ? 'Saving…'
                    : closing.verified_at
                      ? 'Take the mark away'
                      : 'Mark as admin verified'}
                </button>
              </div>
            </div>
          )}

          {message && <p className="text-sm text-ink-soft mt-4">{message}</p>}
        </div>
      )}

      {/* What was counted. */}
      {closing.denominations?.length > 0 && (
        <div className="panel bg-surface border border-rule rounded-card p-6 lg:p-8 mb-8">
          <h2 className="text-lg font-medium text-ink mb-2">What was counted</h2>
          <p className="text-xs text-ink-soft mb-4">
            The notes the cashier counted at the end of the day, as Petpooja recorded them.
          </p>
          <p className="text-sm">
            {closing.denominations.map((d) => (d.extra ? 'Extra cash' : `${d.note} × ${d.qty}`)).join(' · ')}
          </p>
          <p className="text-sm text-ink-muted mt-2">
            {rupees(denominationTotal(closing.denominations))} in the notes.
            {denominationTotal(closing.denominations) === Number(closing.actual_cash || 0)
              ? ' That is what was counted.'
              : ` The drawer was counted at ${rupees(closing.actual_cash)}.`}
          </p>
        </div>
      )}

      {/* The thread. */}
      <div className="panel bg-surface border border-rule rounded-card p-6 lg:p-8">
        <h2 className="text-lg font-medium text-ink mb-2">The notes</h2>
        <p className="text-xs text-ink-soft mb-4">
          What the billers saw. A correction says how much of the variance it accounts for, and for
          which tender.
        </p>

        {closing.notes?.length === 0 ? (
          <p className="text-sm text-ink-soft">
            Nothing has been written down about this day. A variance stays flagged until somebody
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

/**
 * The two card machines, and what they took on this day.
 *
 * **The card total is the money that came in on card, and the UPI total is the
 * money that came in by UPI** — the figure the system could not give. The
 * cashier's own card figure is kept and compared, and a difference is shown.
 *
 * **Money taken some other way is shown on its own** — a prepaid wallet is
 * money too, and it is never folded into the card or the UPI.
 */
function EdcPanel({ closing, mayCheck, onCheck, busy, waiting, message }) {
  const check = closing.edcCheck;
  const machines = Array.isArray(check?.machines) ? check.machines : [];
  const others = Array.isArray(check?.others) ? check.others : [];
  const difference = check?.card_difference;
  const apart = difference !== null && difference !== undefined && Math.abs(Number(difference)) >= 1;

  return (
    <div className="panel bg-surface border border-rule rounded-card p-6 lg:p-8 mb-8">
      <h2 className="text-lg font-medium text-ink mb-2">The card machines</h2>
      <p className="text-xs text-ink-soft mb-4">
        The two machines at the counter, and what they took on this day. Only the payments that went
        through are counted — a declined one never happened.
      </p>

      {!check ? (
        <p className="text-sm text-ink-soft">
          {closing.edcWaiting ? (
            <>A check has been asked for — the office machine reads the card machines, and it will be
              done there.</>
          ) : (
            <>
              The card machines have not been read for this day. Until they are, the card and the UPI
              here are the ones Petpooja and the cashier gave.
            </>
          )}
        </p>
      ) : (
        <>
          <dl className="space-y-2 text-sm">
            <Line label="Card, from both machines" value={rupees(check.card_total)} strong />
            <Line label="UPI, from both machines" value={rupees(check.upi_total)} strong />
            {Number(check.other_total) > 0 && (
              <Line label="Taken some other way" value={rupees(check.other_total)} />
            )}
          </dl>

          {machines.length > 0 && (
            <ul className="text-xs text-ink-muted mt-3 space-y-1">
              {machines.map((machine) => (
                <li key={machine.name}>
                  {machine.name} — card {rupees(machine.card)}, UPI {rupees(machine.upi)}
                </li>
              ))}
            </ul>
          )}

          {others.length > 0 && (
            <ul className="text-xs text-ink-soft mt-2 space-y-1">
              {others.map((row, index) => (
                <li key={`${row.at}-${index}`}>
                  {rupees(row.amount)} on {row.method} at {row.at} — neither card nor UPI, so it is
                  counted on its own.
                </li>
              ))}
            </ul>
          )}

          {apart ? (
            <p className="text-sm text-warn mt-3">
              <strong>The cashier entered {rupees(check.cashier_card)}</strong> at day end, and the
              machines took {rupees(check.card_total)} — {rupees(Math.abs(Number(difference)))} apart.
            </p>
          ) : (
            check?.cashier_card !== null &&
            check?.cashier_card !== undefined && (
              <p className="text-sm text-ink-soft mt-3">
                The cashier entered {rupees(check.cashier_card)} at day end — the same as the machines.
              </p>
            )
          )}

          <p className="text-xs text-ink-muted mt-2">
            Checked {whenWritten(check.checked_at)}
            {check.created_by_name ? ` by ${check.created_by_name}` : ''}.
          </p>
        </>
      )}

      {mayCheck && (
        <button
          type="button"
          onClick={onCheck}
          disabled={busy || waiting}
          className="btn-primary text-sm px-5 py-2.5 mt-4 disabled:opacity-50"
        >
          {busy
            ? 'Reading the card machines…'
            : waiting
              ? 'Waiting for the office machine…'
              : 'Check the card machines'}
        </button>
      )}

      {message && <p className="text-sm text-ink-soft mt-3">{message}</p>}
    </div>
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

/**
 * What the drawer should have held, once the owner's own bills come off it.
 *
 * **The owner's bills come off a short only** — a bill given away closes
 * under Cash, so it explains a drawer that came up short, never one that was
 * over.
 */
function drawerExpected(closing, figures) {
  const expected = Number(closing.expected_cash || 0);
  const owner = figures?.ownerComplimentary?.total || 0;
  const variance = figures?.cash?.variance;
  const short = variance !== null && variance !== undefined && variance < 0;
  return expected - (short ? owner : 0);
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
