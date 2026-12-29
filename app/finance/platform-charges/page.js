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
// deducted and what it paid.
//
// **So the statement is the only way in.** The rows are pasted in at the foot
// of the page, they are read and checked, and the month's charge is worked out
// from them — so the charge cannot be mistyped, and the figure on the page and
// the figure in the books are the same figure.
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

  // The platform's own settlement statement, pasted in.
  const [statement, setStatement] = useState('');
  const [writingStatement, setWritingStatement] = useState(false);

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

  const readiness = data?.readiness;
  const platforms = readiness?.platforms || [];
  const history = data?.history || [];
  const typical = data?.typical || {};

  /**
   * Write the platform's own settlement statement.
   *
   * **The statement is the record, so the charge is worked out from it** — the
   * rows are read and checked (what was sold, less the deductions, must be
   * what the platform paid), and the charge is written from the result.
   */
  async function saveStatement() {
    if (!statement.trim()) {
      setMessage('There is nothing in there to read.');
      return;
    }
    setWritingStatement(true);
    setMessage('');
    try {
      const res = await fetch('/api/finance/platform-charges/settlement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: statement }),
      });
      const json = await res.json();
      if (!json.success) {
        setMessage(json.error || 'The statement could not be read.');
        return;
      }
      setStatement('');
      await load(data?.month);
      const skipped = (json.data?.skipped || []).length;
      setMessage(
        `The statement is written in — ${json.data.saved} row(s), and the month's charge worked out from it.` +
          (skipped ? ` ${skipped} row(s) were left out.` : ''),
      );
    } catch (error) {
      setMessage(error.message || 'The statement could not be read.');
    } finally {
      setWritingStatement(false);
    }
  }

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
            const gross = row.gross || 0;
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

                {row.statement ? (
                  /* The platform's own settlement statement. */
                  <div className="mb-5">
                    <h3 className="text-sm font-semibold mb-2">The platform&rsquo;s own statement</h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="text-left text-ink-muted">
                            <th className="py-2 pr-4 font-medium">Listing</th>
                            <th className="py-2 pr-4 font-medium text-right">Sold</th>
                            <th className="py-2 pr-4 font-medium text-right">Fees</th>
                            <th className="py-2 pr-4 font-medium text-right">Discounts</th>
                            <th className="py-2 pr-4 font-medium text-right">Ads</th>
                            <th className="py-2 pr-4 font-medium text-right">Took</th>
                            <th className="py-2 pr-4 font-medium text-right">Paid us</th>
                            <th className="py-2 font-medium text-right">Rate</th>
                          </tr>
                        </thead>
                        <tbody>
                          {row.statement.avenues.map((avenue) => (
                            <tr key={avenue.key} className="border-t border-rule">
                              <td className="py-2 pr-4">{avenue.name}</td>
                              <td className="py-2 pr-4 text-right">{formatINR(avenue.sales)}</td>
                              <td className="py-2 pr-4 text-right text-ink-soft">{formatINR(avenue.fees)}</td>
                              <td className="py-2 pr-4 text-right text-ink-soft">{formatINR(avenue.discounts)}</td>
                              <td className="py-2 pr-4 text-right text-ink-soft">{formatINR(avenue.ads)}</td>
                              <td className="py-2 pr-4 text-right font-medium">{formatINR(avenue.totalDeductions)}</td>
                              <td className="py-2 pr-4 text-right">{formatINR(avenue.weReceive)}</td>
                              <td className="py-2 text-right">{avenue.rate !== null ? `${avenue.rate.toFixed(1)}%` : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="text-xs text-ink-soft mt-2">
                      The platform says it sold {formatINR(row.statement.sales)}, took{' '}
                      {formatINR(row.statement.totalDeductions)} and paid {formatINR(row.statement.weReceive)} for
                      the month&rsquo;s orders.
                      {row.salesDifference !== null && row.salesDifference !== 0 && (
                        <>
                          {' '}
                          <strong className="text-ink">
                            Our order ledger says {formatINR(row.gross)} was sold on it — {formatINR(Math.abs(row.salesDifference))}{' '}
                            {row.salesDifference > 0 ? 'less' : 'more'} than the platform&rsquo;s own figure.
                          </strong>
                        </>
                      )}
                    </p>
                  </div>
                ) : null}

                {row.onFile ? (
                  <div className="mb-4">
                    <p className="text-ink text-2xl font-medium">{formatINR(row.taken)}</p>
                    <p className="text-xs text-ink-soft mt-1">
                      {row.rate !== null
                        ? `${row.rate.toFixed(1)}% of ${
                            row.statement ? 'what the platform says was sold' : 'what was sold'
                          }`
                        : ''}
                      {row.invoiceNumber ? ` · statement ${row.invoiceNumber}` : ''}
                    </p>
                    {row.note && <p className="text-xs text-ink-muted mt-1">{row.note}</p>}
                  </div>
                ) : (
                  <p className="text-ink-soft text-sm mb-4">
                    <strong className="text-ink">Nothing on file for this month.</strong> Until the platform&rsquo;s
                    settlement statement is pasted in below, the profit shown for this month is too high.
                  </p>
                )}

                {seen?.median != null && (
                  <p className="text-xs text-ink-soft">
                    The rate on file for {row.name} is {seen.median.toFixed(1)}% across {seen.count} month
                    {seen.count === 1 ? '' : 's'}.
                  </p>
                )}
              </div>
            );
          })}

        {/* The platform's own settlement statement, pasted in. */}
        <div className="panel bg-surface border border-rule rounded-card p-6 mb-8">
          <h2 className="text-lg font-semibold mb-1">The platform&rsquo;s own settlement statement</h2>
          <p className="text-sm text-ink-soft mb-4">
            Paste the rows off the platform&rsquo;s settlement sheet. They are read and checked — what was sold,
            less the deductions, must be what the platform paid — and the month&rsquo;s charge is worked out from
            them, so it cannot be mistyped.
          </p>
          <textarea
            className="w-full rounded border border-rule px-3 py-2 bg-surface font-mono text-xs"
            rows={6}
            placeholder={'month,avenue,orders,cancelled,sales,fees_commission_taxes,discounts,ads,total_deductions,we_receive\n2026-11,Zomato,700,12,380000,90000,40000,15000,145000,235000'}
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-4 mt-3">
            <button
              onClick={saveStatement}
              disabled={writingStatement}
              className="btn-primary text-sm px-4 py-2 disabled:opacity-50"
            >
              {writingStatement ? 'Reading it…' : 'Write it in and work out the charge'}
            </button>
            <p className="text-xs text-ink-muted">
              The platform&rsquo;s own total row is left out — the totals are worked out from the avenues beneath it.
            </p>
          </div>
        </div>

        {history.length > 0 && (
          <div className="panel bg-surface border border-rule rounded-card p-6 mb-8">
            <h2 className="text-lg font-semibold mb-1">Every month on file</h2>
            <p className="text-sm text-ink-soft mb-4">
              What each platform took, against what was sold on it. Where the platform&rsquo;s own statement is on
              file, the rate is worked out against the platform&rsquo;s own figure — that is the figure its
              percentages are of.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-ink-muted">
                    <th className="py-2 pr-4 font-medium">Month</th>
                    <th className="py-2 pr-4 font-medium">Platform</th>
                    <th className="py-2 pr-4 font-medium text-right">The platform says</th>
                    <th className="py-2 pr-4 font-medium text-right">Our ledger says</th>
                    <th className="py-2 pr-4 font-medium text-right">Took</th>
                    <th className="py-2 font-medium text-right">Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((row) => (
                    <tr key={`${row.month}-${row.platform}`} className="border-t border-rule">
                      <td className="py-2 pr-4">{monthLabel(row.month)}</td>
                      <td className="py-2 pr-4">{row.name}</td>
                      <td className="py-2 pr-4 text-right">
                        {row.sold !== null && row.sold !== undefined ? formatINR(row.sold) : '—'}
                      </td>
                      <td className="py-2 pr-4 text-right text-ink-soft">{formatINR(row.gross)}</td>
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
