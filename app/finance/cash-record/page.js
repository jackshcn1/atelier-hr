'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import MonthPicker, { monthFromLocation, setMonthInLocation } from '../../components/MonthPicker';
import { monthLabel, monthKeyOf, previousMonthKey } from '../../../lib/financePeriod.js';

// The cash record — where the money was in the month, and what the bank says.
//
// The rule lives in `lib/cashRecord.js`:
//
//     opening balance  +  money in  −  money out  =  the closing balance
//
// **The closing balance is the books' figure and the bank balance is the
// owner's.** He reads the closing balance off his statement for the month and
// writes the one number here; the statement itself never comes into the app.
//
// The difference between the two is this month's difference and not this
// year's, because the opening balance is the bank's own figure — the balance
// at the end of the month before is the balance at the start of this one. A
// month that is wrong does not make the next month wrong too.
//
// **What the books cannot put a date on is not counted, and is named.** A bill
// marked paid with no date on the payment is in no month, and the cash in the
// till is in the drawer rather than the bank. Both are on the page under
// "what this record does not know", so the difference can be read for what it
// is.

const formatINR = (value) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(value || 0));

const dayOf = (value) => {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  return new Date(`${text}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
};

const EMPTY_LINE = {
  type: 'inflow',
  description: '',
  category: '',
  amount: '',
  date: '',
  mode: 'UPI',
  reference: '',
};

export default function CashRecordPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');

  // The bank balance, and the line the owner is typing.
  const [balance, setBalance] = useState('');
  const [balanceNote, setBalanceNote] = useState('');
  const [savingBalance, setSavingBalance] = useState(false);

  // The owner's own lines.
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState(EMPTY_LINE);
  const [savingLine, setSavingLine] = useState(false);

  // The money owed by customers — the check, asked for by hand.
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState(null);

  const load = useCallback(async (month) => {
    setLoading(true);
    try {
      const query = month ? `?month=${encodeURIComponent(month)}` : '';
      const res = await fetch(`/api/finance/cash-record${query}`);
      const json = await res.json();
      if (json.success) {
        setData(json.data);
        setMonthInLocation(json.data.period.key);
        // The form starts on what is already on file, so writing the month
        // again is how a wrong number is put right.
        setBalance(json.data.bank ? String(json.data.bank.amount) : '');
        setBalanceNote(json.data.bank?.note || '');
      } else {
        setMessage(json.error || 'Could not load the cash record.');
      }
    } catch (error) {
      setMessage('Could not load the cash record.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(monthFromLocation());
  }, [load]);

  const saveBalance = async (event) => {
    event.preventDefault();
    const amount = Number(balance);
    if (!Number.isFinite(amount)) {
      setMessage('Give the balance as a number.');
      return;
    }
    setSavingBalance(true);
    setMessage('');
    try {
      const res = await fetch('/api/finance/cash-record/balance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          month: data?.period?.key,
          balance: amount,
          note: balanceNote,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setMessage(json.error || 'Could not save the balance.');
        return;
      }
      await load(data?.period?.key);
      setMessage('The balance is written in.');
    } catch (error) {
      setMessage(error.message || 'Could not save the balance.');
    } finally {
      setSavingBalance(false);
    }
  };

  const removeBalance = async () => {
    setSavingBalance(true);
    setMessage('');
    try {
      const res = await fetch(
        `/api/finance/cash-record/balance?month=${encodeURIComponent(data?.period?.key || '')}`,
        { method: 'DELETE' },
      );
      const json = await res.json();
      if (!json.success) {
        setMessage(json.error || 'Could not take the balance out.');
        return;
      }
      await load(data?.period?.key);
      setMessage('The balance is taken out.');
    } catch (error) {
      setMessage(error.message || 'Could not take the balance out.');
    } finally {
      setSavingBalance(false);
    }
  };

  const startAdding = () => {
    setEditing(null);
    setDraft({ ...EMPTY_LINE, date: data?.period?.key ? `${data.period.key}-01` : '' });
    setAdding(true);
    setMessage('');
  };

  const startEditing = (row) => {
    setEditing(row.id);
    setDraft({
      type: row.direction === 'out' ? 'outflow' : 'inflow',
      description: row.label,
      category: row.detail || '',
      amount: String(row.amount),
      date: row.date,
      mode: row.mode || 'UPI',
      reference: row.reference || '',
    });
    setAdding(true);
    setMessage('');
  };

  const saveLine = async (event) => {
    event.preventDefault();
    const amount = Number(draft.amount);
    if (!draft.description || !Number.isFinite(amount) || amount <= 0) {
      setMessage('Say what the money was for, and give an amount above zero.');
      return;
    }
    setSavingLine(true);
    setMessage('');
    try {
      const res = await fetch('/api/finance/cash-record', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft, amount, id: editing || undefined }),
      });
      const json = await res.json();
      if (!json.success) {
        setMessage(json.error || 'Could not save the line.');
        return;
      }
      setAdding(false);
      setEditing(null);
      setDraft(EMPTY_LINE);
      await load(data?.period?.key);
      setMessage('The line is written in.');
    } catch (error) {
      setMessage(error.message || 'Could not save the line.');
    } finally {
      setSavingLine(false);
    }
  };

  const removeLine = async (id) => {
    setMessage('');
    try {
      const res = await fetch(`/api/finance/cash-record?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!json.success) {
        setMessage(json.error || 'Could not take the line out.');
        return;
      }
      await load(data?.period?.key);
      setMessage('The line is taken out.');
    } catch (error) {
      setMessage(error.message || 'Could not take the line out.');
    }
  };

  // The money owed by customers, brought up to date on the spot.
  const checkReceivables = async () => {
    setChecking(true);
    setCheckResult(null);
    try {
      const res = await fetch('/api/finance/sync/receivables', { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setCheckResult({ ok: false, error: json.error || 'Petpooja could not be read.' });
        return;
      }
      setCheckResult({ ok: true, lines: json.data?.lines || [] });
      await load(data?.period?.key);
    } catch (error) {
      setCheckResult({ ok: false, error: error.message || 'Petpooja could not be read.' });
    } finally {
      setChecking(false);
    }
  };

  if (loading && !data) {
    return (
      <main className="min-h-screen bg-page text-ink">
        <div className="max-w-6xl mx-auto px-6 py-16 lg:py-24">
          <p className="text-ink-muted text-sm">Loading the cash record…</p>
        </div>
      </main>
    );
  }

  const period = data?.period;
  const totals = data?.totals || { inflow: 0, outflow: 0, net: 0 };
  const opening = data?.opening || { amount: null, source: 'none', fromMonth: null };
  const closing = data?.closing?.amount ?? null;
  const bank = data?.bank || null;
  const difference = data?.difference ?? null;
  const notes = data?.notes || [];
  const receivables = data?.receivables || { customers: [], totals: null };
  const canEdit = Boolean(data?.canEdit);
  const ownLines = (data?.movements || []).filter((row) => row.kind === 'own');
  const suggestions =
    draft.type === 'outflow'
      ? data?.categories?.outflow || []
      : data?.categories?.inflow || [];

  const previousKey = period ? previousMonthKey(period.key) : null;
  const previousLabel = previousKey ? monthLabel(previousKey) : null;

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-6xl mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/finance" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Back to Finance
          </Link>
          <span className="text-ink-muted text-sm">Finance / Cash record</span>
        </div>

        <div className="page-head mb-6 flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">Cash record</h1>
            <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
              Where the money was in the month, and what the bank says. The books know the bills that were
              paid, the salary that went out and the day&rsquo;s card and UPI takings; the rest are your own
              lines.
            </p>
          </div>
          {period && (
            <MonthPicker month={period.key} currentMonth={monthKeyOf()} onChange={(key) => load(key)} />
          )}
        </div>

        {period && (
          <p className="text-sm text-ink-soft mb-8">
            {period.label} — calendar month
            {period.isCurrentMonth ? `, month so far (1 – ${period.through})` : ''}
          </p>
        )}

        {message && (
          <div className="panel border border-rule rounded-card p-4 mb-6">
            <p className="text-sm text-ink">{message}</p>
          </div>
        )}

        {/* The record itself. */}
        <section className="mb-10">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="panel bg-surface border border-rule rounded-card p-5">
              <p className="text-ink-muted text-xs font-medium mb-2 uppercase tracking-wide">Opening balance</p>
              <p className="text-2xl font-medium">{opening.amount === null ? '—' : formatINR(opening.amount)}</p>
              <p className="text-xs text-ink-soft mt-1">
                {opening.amount === null
                  ? `The bank's balance at the end of ${previousLabel || 'the month before'} is not on file.`
                  : `The bank's balance at the end of ${previousLabel}.`}
              </p>
            </div>

            <div className="panel bg-surface border border-rule rounded-card p-5">
              <p className="text-ink-muted text-xs font-medium mb-2 uppercase tracking-wide">Money in</p>
              <p className="text-2xl font-medium">{formatINR(totals.inflow)}</p>
              <p className="text-xs text-ink-soft mt-1">
                {data.inflows.length} movement{data.inflows.length === 1 ? '' : 's'} the books know, and your own
                lines.
              </p>
            </div>

            <div className="panel bg-surface border border-rule rounded-card p-5">
              <p className="text-ink-muted text-xs font-medium mb-2 uppercase tracking-wide">Money out</p>
              <p className="text-2xl font-medium">{formatINR(totals.outflow)}</p>
              <p className="text-xs text-ink-soft mt-1">
                {data.outflows.length} movement{data.outflows.length === 1 ? '' : 's'} — the bills paid, the
                salary, and your own lines.
              </p>
            </div>

            <div className="panel bg-surface border border-rule rounded-card p-5">
              <p className="text-ink-muted text-xs font-medium mb-2 uppercase tracking-wide">Closing balance</p>
              <p className="text-2xl font-medium">{closing === null ? '—' : formatINR(closing)}</p>
              <p className="text-xs text-ink-soft mt-1">
                {closing === null
                  ? 'The opening balance is not on file, so this cannot be worked out.'
                  : 'Opening + money in − money out.'}
              </p>
            </div>
          </div>
        </section>

        {/* The bank side — the balance the owner enters, and the difference. */}
        <section className="mb-10">
          <div className="panel bg-surface border border-rule rounded-card p-6">
            <div className="flex flex-wrap items-start justify-between gap-6">
              <div>
                <h2 className="text-lg font-semibold">What the bank says</h2>
                <p className="text-sm text-ink-soft mt-1">
                  The closing balance off your statement for {period?.label}. The statement itself stays out of
                  the app — only this one number is kept.
                </p>
              </div>
              <div className="text-right">
                <p className="text-ink-muted text-xs font-medium mb-2 uppercase tracking-wide">Balance at the bank</p>
                <p className="text-3xl font-medium">{bank ? formatINR(bank.amount) : '—'}</p>
                {bank?.enteredAt && (
                  <p className="text-xs text-ink-soft mt-1">
                    Written in on {new Date(bank.enteredAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}
                  </p>
                )}
                {!bank && (
                  <p className="text-xs text-ink-soft mt-1">
                    Write it in below and the difference against the record appears here.
                  </p>
                )}
              </div>
            </div>

            {difference !== null && (
              <div
                className={`mt-6 rounded-card border p-5 ${
                  Math.abs(difference) < 1
                    ? 'border-accent bg-surface'
                    : difference > 0
                      ? 'border-warn bg-warn-soft'
                      : 'border-warn bg-warn-soft'
                }`}
              >
                <p className="text-ink-muted text-xs font-medium mb-2 uppercase tracking-wide">The difference</p>
                <p className="text-3xl font-medium">{formatINR(difference)}</p>
                <p className="text-sm text-ink-soft mt-2">
                  {Math.abs(difference) < 1
                    ? 'The bank and the record agree.'
                    : difference > 0
                      ? 'The bank has more than the record says. The record is short by this much.'
                      : 'The bank has less than the record says. The record is over by this much.'}
                </p>
                <p className="text-xs text-ink-muted mt-1">
                  {formatINR(bank.amount)} − {formatINR(closing)} = {formatINR(difference)}
                </p>
              </div>
            )}

            {difference === null && bank && (
              <div className="mt-6 rounded-card border border-rule bg-surface p-5">
                <p className="text-ink-muted text-xs font-medium mb-2 uppercase tracking-wide">The difference</p>
                <p className="text-sm text-ink-soft">
                  The opening balance is not on file, so there is nothing for the bank to be compared against.
                  Write in the balance for {previousLabel} and it appears.
                </p>
              </div>
            )}

            {canEdit ? (
              <form onSubmit={saveBalance} className="mt-6 grid gap-4 sm:grid-cols-3 items-end">
                <label className="block">
                  <span className="text-xs uppercase tracking-wide text-ink-muted">The balance</span>
                  <input
                    type="number"
                    step="1"
                    inputMode="numeric"
                    className="field mt-1"
                    placeholder="0"
                    value={balance}
                    onChange={(e) => setBalance(e.target.value)}
                  />
                </label>
                <label className="block sm:col-span-2">
                  <span className="text-xs uppercase tracking-wide text-ink-muted">Note</span>
                  <input
                    type="text"
                    className="field mt-1"
                    placeholder="optional — where the figure came from"
                    value={balanceNote}
                    onChange={(e) => setBalanceNote(e.target.value)}
                  />
                </label>
                <div className="flex items-center gap-4 sm:col-span-3">
                  <button type="submit" className="btn-primary text-sm px-5 py-2 disabled:opacity-50" disabled={savingBalance}>
                    {savingBalance ? 'Saving…' : bank ? 'Replace this figure' : 'Write the balance in'}
                  </button>
                  {bank && (
                    <button type="button" className="btn-secondary text-sm px-4 py-2" onClick={removeBalance} disabled={savingBalance}>
                      Take it out
                    </button>
                  )}
                </div>
              </form>
            ) : (
              <p className="text-sm text-ink-soft mt-6">
                You may read the cash record, but not write on it.
              </p>
            )}
          </div>
        </section>

        {/* What the record does not know. */}
        {notes.length > 0 && (
          <section className="mb-10">
            <h2 className="text-lg font-semibold mb-1">What this record does not know</h2>
            <p className="text-sm text-ink-soft mb-4">
              Each of these is something the books cannot put a date on. They are left out of the count rather
              than spread across the months, and named here so the difference can be read for what it is.
            </p>
            <ul className="space-y-2">
              {notes.map((note) => (
                <li key={note.key} className="panel bg-surface border border-rule rounded-card px-4 py-3">
                  <p className="text-sm text-ink-soft">{note.text}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* The movements. */}
        <section className="mb-12">
          <h2 className="text-lg font-semibold mb-1">Where the money came in</h2>
          <p className="text-sm text-ink-soft mb-4">
            {data.inflows.length === 0
              ? 'Nothing came in that the books know about.'
              : 'What reached the bank, and when.'}
          </p>
          <MovementTable rows={data.inflows} direction="in" canEdit={canEdit} onEdit={startEditing} onRemove={removeLine} />
        </section>

        <section className="mb-12">
          <h2 className="text-lg font-semibold mb-1">Where the money went</h2>
          <p className="text-sm text-ink-soft mb-4">
            {data.outflows.length === 0
              ? 'Nothing went out that the books know about.'
              : 'What left the bank, and when.'}
          </p>
          <MovementTable rows={data.outflows} direction="out" canEdit={canEdit} onEdit={startEditing} onRemove={removeLine} />
        </section>

        {/* The owner's own lines. */}
        <section className="mb-12">
          <div className="flex items-center justify-between flex-wrap gap-3 mb-1">
            <h2 className="text-lg font-semibold">Your own lines</h2>
            {canEdit && !adding && (
              <button type="button" className="btn-secondary text-sm px-4 py-2" onClick={startAdding}>
                + Add a line
              </button>
            )}
          </div>
          <p className="text-sm text-ink-soft mb-4">
            The movements the books cannot know about — a platform&rsquo;s payout, a transfer, the money that
            came through for somebody else. They are counted like any other movement.
          </p>

          {ownLines.length > 0 ? (
            <div className="panel bg-surface border border-rule rounded-card overflow-hidden mb-4">
              <table className="w-full text-sm">
                <thead>
                  <tr className="table-head">
                    <th className="table-cell text-left">Day</th>
                    <th className="table-cell text-left">What it was</th>
                    <th className="table-cell text-left">Kind</th>
                    <th className="table-cell text-left">How</th>
                    <th className="table-cell text-right">Amount</th>
                    {canEdit && <th className="table-cell" />}
                  </tr>
                </thead>
                <tbody>
                  {ownLines.map((row) => (
                    <tr key={row.key} className="border-t border-rule-soft">
                      <td className="table-cell">{dayOf(row.date)}</td>
                      <td className="table-cell">{row.label}</td>
                      <td className="table-cell text-ink-soft">{row.detail || '—'}</td>
                      <td className="table-cell text-ink-soft">{row.mode || '—'}</td>
                      <td className="table-cell text-right font-medium">
                        {row.direction === 'in' ? '+' : '–'} {formatINR(row.amount)}
                      </td>
                      {canEdit && (
                        <td className="table-cell text-right whitespace-nowrap">
                          <button type="button" className="text-xs text-accent hover:underline" onClick={() => startEditing(row)}>
                            Edit
                          </button>
                          <button type="button" className="text-xs text-bad hover:underline ml-3" onClick={() => removeLine(row.id)}>
                            Take out
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-ink-soft mb-4">You have not added a line for this month yet.</p>
          )}

          {canEdit && adding && (
            <form onSubmit={saveLine} className="panel bg-surface border border-rule rounded-card p-6 space-y-4">
              <h3 className="text-base font-medium">
                {editing ? 'Correcting a line' : 'Add a line'}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="field-label" htmlFor="cr-type">Which way</label>
                  <select
                    id="cr-type"
                    className="field"
                    value={draft.type}
                    onChange={(e) => setDraft({ ...draft, type: e.target.value })}
                  >
                    <option value="inflow">Money in</option>
                    <option value="outflow">Money out</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="field-label" htmlFor="cr-description">What it was</label>
                  <input
                    id="cr-description"
                    className="field"
                    placeholder="e.g. Swiggy payout for November"
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <label className="field-label" htmlFor="cr-amount">Amount (₹)</label>
                  <input
                    id="cr-amount"
                    className="field"
                    inputMode="decimal"
                    placeholder="0"
                    value={draft.amount}
                    onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="cr-date">Day</label>
                  <input
                    id="cr-date"
                    type="date"
                    className="field"
                    value={draft.date}
                    onChange={(e) => setDraft({ ...draft, date: e.target.value })}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="cr-mode">How</label>
                  <select
                    id="cr-mode"
                    className="field"
                    value={draft.mode}
                    onChange={(e) => setDraft({ ...draft, mode: e.target.value })}
                  >
                    {(data?.modes || []).map((mode) => (
                      <option key={mode} value={mode}>{mode}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label" htmlFor="cr-category">Kind</label>
                  <input
                    id="cr-category"
                    className="field"
                    list="cr-categories"
                    placeholder="e.g. Platform payout"
                    value={draft.category}
                    onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                  />
                  <datalist id="cr-categories">
                    {suggestions.map((row) => (
                      <option key={row.value} value={row.value} />
                    ))}
                  </datalist>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <label className="field-label" htmlFor="cr-reference">Reference</label>
                  <input
                    id="cr-reference"
                    className="field"
                    placeholder="optional — the bank's reference"
                    value={draft.reference}
                    onChange={(e) => setDraft({ ...draft, reference: e.target.value })}
                  />
                </div>
              </div>
              {suggestions.length > 0 && (
                <p className="text-xs text-ink-muted">
                  The kinds you have used before are offered as you type:{' '}
                  {suggestions.slice(0, 6).map((row) => row.value).join(', ')}.
                </p>
              )}
              <div className="flex items-center gap-4">
                <button type="submit" className="btn-primary text-sm px-5 py-2 disabled:opacity-50" disabled={savingLine}>
                  {savingLine ? 'Saving…' : editing ? 'Save the correction' : 'Save the line'}
                </button>
                <button
                  type="button"
                  className="btn-secondary text-sm px-4 py-2"
                  onClick={() => {
                    setAdding(false);
                    setEditing(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>

        {/* The money owed by customers — expected to come in, not cash in hand. */}
        <section className="mb-12">
          <div className="flex items-baseline justify-between flex-wrap gap-3 mb-4">
            <h2 className="text-lg font-semibold">Money owed by customers</h2>
            <div className="flex items-center gap-4 flex-wrap">
              {receivables.totals?.asOf && (
                <p className="text-xs text-ink-soft">
                  As of {new Date(receivables.totals.asOf).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                </p>
              )}
              <button onClick={checkReceivables} disabled={checking} className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-50">
                {checking ? 'Checking Petpooja…' : 'Check Petpooja for what’s owed'}
              </button>
            </div>
          </div>

          {checkResult && (
            <div
              className={`mb-4 panel border rounded-card px-5 py-4 ${
                checkResult.ok ? 'bg-surface border-rule' : 'bg-bad-wash border-bad/40'
              }`}
            >
              {checkResult.ok ? (
                <>
                  <p className="text-sm text-ink">Checked Petpooja. The figure above is up to date.</p>
                  {checkResult.lines.map((line) => (
                    <p key={line} className="text-xs text-ink-soft mt-1">{line}</p>
                  ))}
                </>
              ) : (
                <p className="text-sm text-bad">Petpooja could not be read: {checkResult.error}</p>
              )}
            </div>
          )}

          {receivables.totals?.customerCount > 0 ? (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
                <div className="panel bg-surface border border-rule rounded-card p-5">
                  <p className="text-ink-muted text-xs font-medium mb-2 uppercase tracking-wide">Outstanding</p>
                  <p className="text-2xl font-medium">{formatINR(receivables.totals.outstanding)}</p>
                  <p className="text-xs text-ink-soft mt-1">
                    {receivables.totals.invoiceCount} invoice(s) across {receivables.totals.customerCount} customer(s)
                  </p>
                </div>
                <div className="panel bg-surface border border-rule rounded-card p-5">
                  <p className="text-ink-muted text-xs font-medium mb-2 uppercase tracking-wide">Overdue</p>
                  <p className="text-2xl font-medium">{formatINR(receivables.totals.overdue)}</p>
                  <p className="text-xs text-ink-soft mt-1">Older than 30 days</p>
                </div>
                <div className="panel bg-surface border border-rule rounded-card p-5">
                  <p className="text-ink-muted text-xs font-medium mb-2 uppercase tracking-wide">Customers</p>
                  <p className="text-2xl font-medium">{receivables.totals.customerCount}</p>
                  <p className="text-xs text-ink-soft mt-1">With an open invoice</p>
                </div>
              </div>

              <div className="panel bg-surface border border-rule rounded-card overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="table-head">
                      <th className="table-cell text-left">Customer</th>
                      <th className="table-cell text-right">Invoices</th>
                      <th className="table-cell text-right">Outstanding</th>
                      <th className="table-cell text-right">Overdue</th>
                      <th className="table-cell text-right">Oldest</th>
                    </tr>
                  </thead>
                  <tbody>
                    {receivables.customers.map((row) => (
                      <tr key={row.customer} className="border-t border-rule-soft">
                        <td className="table-cell">{row.customer}</td>
                        <td className="table-cell text-right">{row.invoices}</td>
                        <td className="table-cell text-right font-medium">{formatINR(row.amount)}</td>
                        <td className={`table-cell text-right ${row.overdueAmount > 0 ? 'text-bad' : 'text-ink-soft'}`}>
                          {row.overdueAmount > 0 ? formatINR(row.overdueAmount) : '—'}
                        </td>
                        <td className="table-cell text-right text-ink-soft">{row.oldestDays}d</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="panel bg-surface border border-rule rounded-card p-6">
              <p className="text-ink-soft text-sm">No money is owed by customers right now.</p>
              <p className="text-xs text-ink-muted mt-2">
                It comes from the Petpooja Due Payment report, which the finance sync pulls once a day — or ask
                for it now, with the button above.
              </p>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

/**
 * The movements of one direction, as a table.
 *
 * The running balance is carried along the movements in the order they
 * happened, so the column reads as a cash book does.
 */
function MovementTable({ rows, direction, canEdit, onEdit, onRemove }) {
  if (!rows || rows.length === 0) return null;

  return (
    <div className="panel bg-surface border border-rule rounded-card overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="table-head">
            <th className="table-cell text-left">Day</th>
            <th className="table-cell text-left">What it was</th>
            <th className="table-cell text-left">How</th>
            <th className="table-cell text-right">{direction === 'in' ? 'In' : 'Out'}</th>
            <th className="table-cell text-right">Balance</th>
            {canEdit && <th className="table-cell" />}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-t border-rule-soft">
              <td className="table-cell whitespace-nowrap">{dayOf(row.date)}</td>
              <td className="table-cell">
                <span className="text-ink">{row.label}</span>
                {row.detail && <span className="text-ink-soft"> · {row.detail}</span>}
              </td>
              <td className="table-cell text-ink-soft whitespace-nowrap">{row.mode || '—'}</td>
              <td className="table-cell text-right font-medium whitespace-nowrap">
                {direction === 'in' ? '+' : '–'} {formatINR(row.amount)}
              </td>
              <td className="table-cell text-right text-ink-soft whitespace-nowrap">
                {row.balance === null || row.balance === undefined ? '—' : formatINR(row.balance)}
              </td>
              {canEdit && row.editable && (
                <td className="table-cell text-right whitespace-nowrap">
                  <button type="button" className="text-xs text-accent hover:underline" onClick={() => onEdit(row)}>
                    Edit
                  </button>
                  <button type="button" className="text-xs text-bad hover:underline ml-3" onClick={() => onRemove(row.id)}>
                    Take out
                  </button>
                </td>
              )}
              {canEdit && !row.editable && <td className="table-cell" />}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
