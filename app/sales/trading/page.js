'use client';

import Link from 'next/link';
import { useState } from 'react';
import SalesRange, { useSales } from '../../components/SalesRange.js';
import { count, money } from '../../../lib/customerFormat.js';

/**
 * app/sales/trading/page.js — how we traded, day by day.
 *
 * **The figures are gross** — what the customer paid, tax and charges
 * included — because that is what the order ledger holds, bill for bill.
 * Cancelled bills are left out, the way the Executive Sales Summary leaves
 * them out, so the ledger and the report count the same trade.
 *
 * The days run oldest first with a running total down the side, the way a
 * ledger reads: the last line is the period's whole.
 */
export default function SalesTradingPage() {
  const [window, setWindow] = useState({ range: 'this_month', from: '', to: '' });
  const { data, error, loading } = useSales('trading', window);

  const days = data?.days || [];

  return (
    <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812]">
      <div className="max-w-shell mx-auto px-6 py-12 lg:py-16">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/sales" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Sales
          </Link>
          <span className="text-[#8b6f4e] text-sm">Sales / Trading</span>
        </div>

        <div className="page-head mb-8">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">Trading</h1>
            <p className="page-purpose text-[#6b635c] text-base lg:text-lg mt-3">
              Day by day: how many orders, how much money, and which channel it came in through.
            </p>
          </div>
          {data ? (
            <div className="text-right">
              <p className="text-2xs uppercase tracking-wide text-ink-muted">{data.range.label}</p>
              <p className="figure text-3xl mt-1">{money(data.gross)}</p>
              <p className="text-sm text-ink-muted mt-1">
                {count(data.orders)} orders · {money(data.average)} a bill
              </p>
            </div>
          ) : null}
        </div>

        <SalesRange value={window} onChange={setWindow} busy={loading} />

        {error ? <div className="note mb-6">{error}</div> : null}

        {data ? (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 lg:gap-6 mb-8">
              {data.channels.map((channel) => (
                <div key={channel.key} className="panel figure-tile">
                  <div className="panel-body">
                    <p className="text-2xs uppercase tracking-wide text-ink-muted">{channel.label}</p>
                    <p className="figure mt-2">{money(channel.gross)}</p>
                    <p className="figure-label">
                      {count(channel.orders)} orders · {channel.share}% of the takings · {money(channel.average)} a bill
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <div className="panel overflow-hidden">
              <div className="panel-body pb-4">
                <h2 className="panel-title">The days</h2>
                <p className="text-sm text-ink-muted mt-1">
                  Oldest first, with the running total down the side — the last line is the period&apos;s whole.
                  These are the gross takings, what the customers paid.
                </p>
              </div>

              {days.length === 0 ? (
                <div className="px-6 pb-6">
                  <div className="note">No orders in this period.</div>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className="table-head">Day</th>
                        <th className="table-head text-right">Orders</th>
                        <th className="table-head text-right">Dine In</th>
                        <th className="table-head text-right">Pick Up</th>
                        <th className="table-head text-right">Delivery</th>
                        <th className="table-head text-right">Takings</th>
                        <th className="table-head text-right">Average</th>
                        <th className="table-head text-right">Running total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {days.map((day) => (
                        <tr key={day.date}>
                          <td className="table-cell">{day.date}</td>
                          <td className="table-cell text-right tnum">{count(day.orders)}</td>
                          {day.channels.map((channel) => (
                            <td key={channel.key} className="table-cell text-right tnum">
                              {money(channel.gross)}
                            </td>
                          ))}
                          <td className="table-cell text-right tnum font-medium">{money(day.gross)}</td>
                          <td className="table-cell text-right tnum">{money(day.average)}</td>
                          <td className="table-cell text-right tnum text-ink-muted">{money(day.running)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </main>
  );
}
