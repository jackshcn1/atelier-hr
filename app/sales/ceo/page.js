'use client';

import Link from 'next/link';
import { useSales } from '../../components/SalesRange.js';
import { count, money, percent } from '../../../lib/customerFormat.js';

/**
 * app/sales/ceo/page.js — the business at a glance.
 *
 * **Two revenue figures, each saying what it is.**
 *
 *   The **gross** is what the customers paid — tax and charges included —
 *   and it is what the order ledger holds, bill for bill.
 *   The **net sales** are what the business earned before the tax, and they
 *   come from the Executive Sales Summary.
 *
 * They are the same trade seen two ways, they are never added together, and
 * a page that shows revenue says which one it is. The old page here showed
 * ₹8.42L and a "92% employee productivity" that no bill had ever been
 * measured against.
 *
 * The month is compared with the **same days** of the month before, so the
 * two are like for like.
 */
export default function SalesCeoPage() {
  const { data, error, loading } = useSales('ceo', { range: 'this_month', from: '', to: '' });

  const change = (now, before) => {
    if (!before) return null;
    return ((now - before) / before) * 100;
  };

  return (
    <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812]">
      <div className="max-w-shell mx-auto px-6 py-12 lg:py-16">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/sales" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Sales
          </Link>
          <span className="text-[#8b6f4e] text-sm">Sales / CEO Dashboard</span>
        </div>

        <div className="page-head mb-8">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">CEO Dashboard</h1>
            <p className="page-purpose text-[#6b635c] text-base lg:text-lg mt-3">
              The month, the week and today — on the real books.
            </p>
          </div>
          {loading ? <span className="text-sm text-ink-muted">Reading…</span> : null}
        </div>

        {error ? <div className="note mb-6">{error}</div> : null}

        {data ? (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-6 mb-8">
              <div className="panel figure-tile">
                <div className="panel-body">
                  <p className="text-2xs uppercase tracking-wide text-ink-muted">This month — gross</p>
                  <p className="figure mt-2">{money(data.month.gross)}</p>
                  <p className="figure-label">
                    What the customers paid
                    {data.lastMonth.gross
                      ? ` · ${change(data.month.gross, data.lastMonth.gross) >= 0 ? '+' : '−'}${percent(Math.abs(change(data.month.gross, data.lastMonth.gross)))} on the same days of ${data.lastMonth.key}`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="panel figure-tile">
                <div className="panel-body">
                  <p className="text-2xs uppercase tracking-wide text-ink-muted">This month — net sales</p>
                  <p className="figure mt-2">{data.month.net === null ? '—' : money(data.month.net)}</p>
                  <p className="figure-label">What the business earned, before the tax</p>
                </div>
              </div>

              <div className="panel figure-tile">
                <div className="panel-body">
                  <p className="text-2xs uppercase tracking-wide text-ink-muted">Today</p>
                  <p className="figure mt-2">{money(data.today.gross)}</p>
                  <p className="figure-label">{count(data.today.orders)} orders so far</p>
                </div>
              </div>

              <div className="panel figure-tile">
                <div className="panel-body">
                  <p className="text-2xs uppercase tracking-wide text-ink-muted">This week</p>
                  <p className="figure mt-2">{money(data.week.gross)}</p>
                  <p className="figure-label">{count(data.week.orders)} orders, from {data.week.from}</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8 mb-8">
              <div className="panel">
                <div className="panel-body">
                  <h2 className="panel-title">The month so far</h2>
                  <ul className="hairline-list mt-4 text-sm">
                    <li className="py-2 flex justify-between">
                      <span className="text-ink-muted">Orders</span>
                      <span className="tnum font-medium">{count(data.month.orders)}</span>
                    </li>
                    <li className="py-2 flex justify-between">
                      <span className="text-ink-muted">Average bill</span>
                      <span className="tnum font-medium">{money(data.month.average)}</span>
                    </li>
                    {data.month.channels.map((channel) => (
                      <li key={channel.key} className="py-2 flex justify-between">
                        <span className="text-ink-muted">{channel.label}</span>
                        <span className="tnum font-medium">{money(channel.gross)}</span>
                      </li>
                    ))}
                    <li className="py-2 flex justify-between">
                      <span className="text-ink-muted">New customers</span>
                      <span className="tnum font-medium">{count(data.newCustomers)}</span>
                    </li>
                    {data.bestDay ? (
                      <li className="py-2 flex justify-between">
                        <span className="text-ink-muted">Best day</span>
                        <span className="tnum font-medium">
                          {money(data.bestDay.gross)} · {data.bestDay.date}
                        </span>
                      </li>
                    ) : null}
                  </ul>
                  <p className="text-xs text-ink-muted mt-3">
                    New customers are the phone numbers whose first order on record is this month.
                  </p>
                </div>
              </div>

              <div className="panel lg:col-span-2 overflow-hidden">
                <div className="panel-body pb-4">
                  <h2 className="panel-title">Month by month</h2>
                  <p className="text-sm text-ink-muted mt-1">
                    The gross takings against the net sales.
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className="table-head">Month</th>
                        <th className="table-head text-right">Orders</th>
                        <th className="table-head text-right">Gross</th>
                        <th className="table-head text-right">Net sales</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...(data.trend || [])].reverse().map((row) => (
                        <tr key={row.month}>
                          <td className="table-cell font-medium">{row.month}</td>
                          <td className="table-cell text-right tnum">{count(row.orders)}</td>
                          <td className="table-cell text-right tnum font-medium">{money(row.gross)}</td>
                          <td className="table-cell text-right tnum text-ink-muted">
                            {row.net === null ? '—' : money(row.net)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="px-6 pb-6">
                  <div className="note">{data.trendNote}</div>
                </div>
              </div>
            </div>

            <div className="note">{data.netNote}</div>
          </>
        ) : null}
      </div>
    </main>
  );
}
