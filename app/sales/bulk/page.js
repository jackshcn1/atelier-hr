'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import SalesRange, { useSales } from '../../components/SalesRange.js';
import { channelLabel, count, money } from '../../../lib/customerFormat.js';

/**
 * app/sales/bulk/page.js — the orders that are too big to be a retail bill.
 *
 * The line is the owner's to move; it is ₹10,000 to begin with. Only the
 * orders at or above it are listed, in date order with a running total down
 * the side — the way a ledger reads.
 *
 * **A bill taken on credit is marked, not counted as money owed.** Petpooja
 * writes the payment type as it stood at the moment of sale, and a bill that
 * was part-paid has been paid since. What is owed is the Due Payment
 * Report's own figure, and that lives on the Cashflow page.
 */
export default function SalesBulkPage() {
  const [window, setWindow] = useState({ range: 'last_90_days', from: '', to: '' });
  const [line, setLine] = useState('');
  const { data, error, loading } = useSales('bulk', { ...window, line });

  // Date order, with the running total down the side.
  const rows = useMemo(() => {
    const orders = [...(data?.orders || [])].sort((a, b) => (
      String(a.date).localeCompare(String(b.date)) || b.amount - a.amount
    ));
    let running = 0;
    return orders.map((order) => {
      running += order.amount;
      return { ...order, running };
    });
  }, [data]);

  return (
    <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812]">
      <div className="max-w-shell mx-auto px-6 py-12 lg:py-16">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/sales" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Sales
          </Link>
          <span className="text-[#8b6f4e] text-sm">Sales / Bulk</span>
        </div>

        <div className="page-head mb-8">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">Bulk</h1>
            <p className="page-purpose text-[#6b635c] text-base lg:text-lg mt-3">
              The orders too big to be a retail bill — and which of them were taken on credit.
            </p>
          </div>
          {data ? (
            <div className="text-right">
              <p className="text-2xs uppercase tracking-wide text-ink-muted">{data.range.label}</p>
              <p className="figure text-3xl mt-1">{money(data.total)}</p>
              <p className="text-sm text-ink-muted mt-1">
                {count(data.shown)} orders at or above {money(data.threshold)}
              </p>
            </div>
          ) : null}
        </div>

        <SalesRange value={window} onChange={setWindow} busy={loading} />

        <div className="panel mb-6">
          <div className="panel-body flex flex-wrap items-end gap-4">
            <div>
              <label className="field-label" htmlFor="bulk-line">The line — an order at or above</label>
              <input
                id="bulk-line"
                type="number"
                min="0"
                step="500"
                className="field w-44"
                placeholder="10000"
                value={line}
                onChange={(e) => setLine(e.target.value)}
              />
            </div>
            <p className="text-sm text-ink-muted">
              ₹10,000 to begin with. Leave it empty for the default.
            </p>
          </div>
        </div>

        {error ? <div className="note mb-6">{error}</div> : null}

        {data ? (
          <>
            {data.credit.count ? (
              <div className="note mb-6">
                <strong>{count(data.credit.count)} of these were taken on credit</strong>, worth{' '}
                {money(data.credit.amount)}. What is still owed is the Due Payment Report&apos;s own
                figure, which is on the Cashflow page — a bill that was part-paid has been paid since.
              </div>
            ) : null}

            <div className="panel overflow-hidden">
              <div className="panel-body pb-4">
                <h2 className="panel-title">The big bills</h2>
                <p className="text-sm text-ink-muted mt-1">
                  In date order, with the running total down the side — the last line is the period&apos;s whole.
                </p>
              </div>

              {rows.length === 0 ? (
                <div className="px-6 pb-6">
                  <div className="note">
                    No order reached the line in this period. Lower the line to see the smaller bills.
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className="table-head">Day</th>
                        <th className="table-head">Bill</th>
                        <th className="table-head">Who</th>
                        <th className="table-head">What</th>
                        <th className="table-head">Channel</th>
                        <th className="table-head text-right">Amount</th>
                        <th className="table-head text-right">Running total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((order) => (
                        <tr key={`${order.order_no}-${order.date}`}>
                          <td className="table-cell">{order.date}</td>
                          <td className="table-cell">
                            {order.order_no}
                            {order.credit ? <span className="pill-warn ml-2">On credit</span> : null}
                          </td>
                          <td className="table-cell">{order.customer || '—'}</td>
                          <td className="table-cell max-w-md truncate">{order.items || '—'}</td>
                          <td className="table-cell">{channelLabel(order.channel)}</td>
                          <td className="table-cell text-right tnum font-medium">{money(order.amount)}</td>
                          <td className="table-cell text-right tnum text-ink-muted">{money(order.running)}</td>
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
