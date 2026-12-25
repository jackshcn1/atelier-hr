'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import MonthPicker, { monthFromLocation, setMonthInLocation } from '../../components/MonthPicker';
import { monthKeyOf, monthLabel } from '../../../lib/financePeriod.js';

// What Zomato and Swiggy take from the orders sold on them.
//
// The rule lives in `lib/platformCharges.js`:
//
//     what was sold on the platform  -  what the platform paid us  =  the cost
//
// The first half is the app's own — the order ledger knows what was sold on
// each platform, and to the month. The second half is the platform's own
// settlement statement, and that statement is the record: it says what it
// deducted and what it paid. So the amount typed here is the platform's own
// figure, and the app works out the rest.
//
// **The cost is a cost**, so it is written into the books with the month it
// belongs to — the month the orders were sold, not the month the money
// arrived. Every Finance page reads it from there.

const formatINR = (num) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(
    Number(num || 0),
  );

export default function PlatformChargesPage() {
  const [data, setData] = useState(null);
  const [period, setPeriod] = useState(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState('');
  const [drafts, setDrafts] = useState({});

  const load = useCallback(async (month) => {
    setLoading(true);
    try {
      const query = month ? `?month=${encodeURIComponent(month)}` : '';
      const res = await fetch(`/api/finance/platform-charges${query}`);
      const json = await res.json();
      if (json.success) {
        setData(json.data);
        setPeriod({ key: json.data.month, label: json.data.label });
        setMonthInLocation(json.data.month);
        setDrafts({});
      } else {
        setMessage(json.error || 'Could not load the platform charges.');
      }
    } catch (error) {
      setMessage('Could not load the platform charges.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(monthFromLocation());
  }, [load]);

  async function save(platform) {
    const draft = drafts[platform] || {};
    const amount = Number(draft.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setMessage('Type what the platform took.');
      return;
    }
    setSaving(platform);
    setMessage('');
    try {
      const res = await fetch('/api/finance/platform-charges', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform,
          month: period.key,
          amount,
          note: draft.note || '',
          invoiceNumber: draft.invoiceNumber || '',
        }),
      });
      const json = await res.json();
      if (json.success) {
        await load(period.key);
        setMessage('Written into the books.');
      } else {
        setMessage(`Could not save: ${json.error}`);
      }
    } catch (error) {
      setMessage('Could not save the charge.');
    } finally {
      setSaving('');
    }
  }

  const readiness = data?.readiness;
  const platforms = readiness?.platforms || [];
  const history = data?.history || [];
  const typical = data?.typical || {};

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-4xl mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/finance" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Back to Finance
          </Link>
          <span className="text-ink-muted text-sm">Finance / Platform charges</span>
        </div>

        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Platform charges</h1>
          <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
            What Zomato and Swiggy keep from the orders sold on them — the commission, the tax on it, and
            the delivery the customer paid. It was never entered as a cost, so the profit on the Finance
            pages was higher than the money that reached the bank by the whole of it.
          </p>
        </div>

        {period && (
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <p className="text-sm text-ink-soft">
              {period.label}
              {readiness?.state !== 'ok' && (
                <span className="text-ink-muted"> · {readiness?.detail}</span>
              )}
            </p>
            <MonthPicker
              month={period.key}
              currentMonth={monthKeyOf()}
              available={data?.months || []}
              onChange={(key) => load(key)}
            />
          </div>
        )}

        {readiness?.missing && (
          <div className="panel border border-warn rounded-card p-5 mb-8 bg-warn-soft">
            <p className="text-ink text-sm">{readiness.missing}</p>
            <p className="text-ink-muted text-xs mt-2">
              The figure on the Finance pages for this month is too high by whatever the platform took. Enter
              it below from the platform&rsquo;s own settlement statement.
            </p>
          </div>
        )}

        {message && !loading && (
          <div className="panel border border-rule rounded-card p-4 mb-6">
            <p className="text-sm text-ink">{message}</p>
          </div>
        )}

        {loading && <p className="text-ink-muted text-sm">Loading…</p>}

        {!loading && platforms.length === 0 && (
          <div className="panel bg-surface border border-rule rounded-card p-6 mb-8">
            <p className="text-ink text-sm">
              Nothing was sold on the platforms in this month, so there is nothing for them to take.
            </p>
          </div>
        )}

        {!loading &&
          platforms.map((row) => {
            const draft = drafts[row.platform] || {};
            const typed = Number(draft.amount);
            const gross = row.gross || 0;
            const rate = typed > 0 && gross ? (typed / gross) * 100 : null;
            const seen = typical[row.platform];
            return (
              <div key={row.platform} className="panel bg-surface border border-rule rounded-card p-6 mb-6">
                <div className="flex flex-wrap items-baseline justify-between gap-3 mb-4">
                  <h2 className="text-lg font-semibold">{row.name}</h2>
                  <p className="text-ink-muted text-sm">
                    Sold in {monthLabel(period.key)}: <strong className="text-ink">{formatINR(gross)}</strong>{' '}
                    ({row.orders} orders)
                  </p>
                </div>

                {row.onFile ? (
                  <div className="mb-4">
                    <p className="text-ink text-2xl font-medium">{formatINR(row.taken)}</p>
                    <p className="text-xs text-ink-soft mt-1">
                      {row.rate !== null ? `${row.rate.toFixed(1)}% of what was sold` : ''}
                      {row.invoiceNumber ? ` · statement ${row.invoiceNumber}` : ''}
                    </p>
                    {row.note && <p className="text-xs text-ink-muted mt-1">{row.note}</p>}
                  </div>
                ) : (
                  <p className="text-ink-soft text-sm mb-4">
                    <strong className="text-ink">Nothing on file for this month.</strong> Until the platform&rsquo;s
                    share is entered here, the profit shown for this month is too high.
                  </p>
                )}

                <div className="grid gap-4 sm:grid-cols-2 mb-4">
                  <label className="block">
                    <span className="text-xs uppercase tracking-wide text-ink-muted">What {row.name} took</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      inputMode="numeric"
                      className="w-full mt-1 rounded border border-rule px-3 py-2 bg-surface"
                      placeholder={row.onFile ? String(row.taken) : '0'}
                      value={draft.amount ?? ''}
                      onChange={(e) =>
                        setDrafts((old) => ({ ...old, [row.platform]: { ...old[row.platform], amount: e.target.value } }))
                      }
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs uppercase tracking-wide text-ink-muted">Statement reference</span>
                    <input
                      type="text"
                      className="w-full mt-1 rounded border border-rule px-3 py-2 bg-surface"
                      placeholder="optional"
                      value={draft.invoiceNumber ?? (row.invoiceNumber || '')}
                      onChange={(e) =>
                        setDrafts((old) => ({
                          ...old,
                          [row.platform]: { ...old[row.platform], invoiceNumber: e.target.value },
                        }))
                      }
                    />
                  </label>
                </div>

                <label className="block mb-4">
                  <span className="text-xs uppercase tracking-wide text-ink-muted">Note</span>
                  <input
                    type="text"
                    className="w-full mt-1 rounded border border-rule px-3 py-2 bg-surface"
                    placeholder="optional — where the figure came from"
                    value={draft.note ?? (row.note || '')}
                    onChange={(e) =>
                      setDrafts((old) => ({ ...old, [row.platform]: { ...old[row.platform], note: e.target.value } }))
                    }
                  />
                </label>

                <div className="flex flex-wrap items-center gap-4">
                  <button
                    onClick={() => save(row.platform)}
                    disabled={saving === row.platform}
                    className="btn-primary text-sm px-4 py-2 disabled:opacity-50"
                  >
                    {saving === row.platform ? 'Saving…' : row.onFile ? 'Replace this figure' : 'Write it into the books'}
                  </button>
                  {rate !== null && (
                    <p className="text-xs text-ink-soft">
                      That is {rate.toFixed(1)}% of what was sold on {row.name}.
                      {seen?.median != null && (
                        <>
                          {' '}
                          The rate on file for {row.name} is {seen.median.toFixed(1)}% across {seen.count} month
                          {seen.count === 1 ? '' : 's'}.
                        </>
                      )}
                    </p>
                  )}
                </div>
              </div>
            );
          })}

        {history.length > 0 && (
          <div className="panel bg-surface border border-rule rounded-card p-6 mb-8">
            <h2 className="text-lg font-semibold mb-1">Every month on file</h2>
            <p className="text-sm text-ink-soft mb-4">
              What each platform took, against what the order ledger says was sold on it.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-ink-muted">
                    <th className="py-2 pr-4 font-medium">Month</th>
                    <th className="py-2 pr-4 font-medium">Platform</th>
                    <th className="py-2 pr-4 font-medium text-right">Sold</th>
                    <th className="py-2 pr-4 font-medium text-right">Took</th>
                    <th className="py-2 font-medium text-right">Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((row) => (
                    <tr key={`${row.month}-${row.platform}`} className="border-t border-rule">
                      <td className="py-2 pr-4">{monthLabel(row.month)}</td>
                      <td className="py-2 pr-4">{row.name}</td>
                      <td className="py-2 pr-4 text-right">{formatINR(row.gross)}</td>
                      <td className="py-2 pr-4 text-right">{formatINR(row.taken)}</td>
                      <td className="py-2 text-right">{row.rate !== null ? `${row.rate.toFixed(1)}%` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
