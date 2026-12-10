'use client';

import Link from 'next/link';
import { useState } from 'react';
import SalesRange, { useSales } from '../../components/SalesRange.js';
import { count, money, percent } from '../../../lib/customerFormat.js';

/**
 * app/sales/channels/page.js — where the money comes from.
 *
 * Two readings of the same trade:
 *
 *   **By channel** — the counter, the pick-up counter and the delivery boy.
 *   **By listing** — the three pages we are on: Zomato, Swiggy — Atelier and
 *     Swiggy — Ambrosia, against the counter.
 *
 * A Swiggy order with no brand on it — Petpooja wrote plain "Swiggy" for 98
 * orders in March and April 2026 — is counted as the marketplace and not
 * against one of our pages, and the page says so.
 *
 * The figures are **gross** — what the customer paid.
 */
export default function SalesChannelsPage() {
  const [window, setWindow] = useState({ range: 'last_90_days', from: '', to: '' });
  const { data, error, loading } = useSales('channels', window);

  return (
    <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812]">
      <div className="max-w-shell mx-auto px-6 py-12 lg:py-16">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/sales" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Sales
          </Link>
          <span className="text-[#8b6f4e] text-sm">Sales / Channels</span>
        </div>

        <div className="page-head mb-8">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">Channels</h1>
            <p className="page-purpose text-[#6b635c] text-base lg:text-lg mt-3">
              Where the money came in through — the counter against the three apps.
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
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8">
            <div className="panel overflow-hidden">
              <div className="panel-body pb-4">
                <h2 className="panel-title">By channel</h2>
                <p className="text-sm text-ink-muted mt-1">How the order reached us.</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className="table-head">Channel</th>
                      <th className="table-head text-right">Orders</th>
                      <th className="table-head text-right">Takings</th>
                      <th className="table-head text-right">Share</th>
                      <th className="table-head text-right">Average</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.channels.map((channel) => (
                      <tr key={channel.key}>
                        <td className="table-cell font-medium">{channel.label}</td>
                        <td className="table-cell text-right tnum">{count(channel.orders)}</td>
                        <td className="table-cell text-right tnum font-medium">{money(channel.gross)}</td>
                        <td className="table-cell text-right tnum text-ink-muted">{percent(channel.share)}</td>
                        <td className="table-cell text-right tnum">{money(channel.average)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="panel overflow-hidden">
              <div className="panel-body pb-4">
                <h2 className="panel-title">By listing</h2>
                <p className="text-sm text-ink-muted mt-1">
                  The three pages we are on, against the counter.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className="table-head">Listing</th>
                      <th className="table-head text-right">Orders</th>
                      <th className="table-head text-right">Takings</th>
                      <th className="table-head text-right">Share</th>
                      <th className="table-head text-right">Average</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.listings.map((listing) => (
                      <tr key={listing.key || 'counter'}>
                        <td className="table-cell font-medium">{listing.label}</td>
                        <td className="table-cell text-right tnum">{count(listing.orders)}</td>
                        <td className="table-cell text-right tnum font-medium">{money(listing.gross)}</td>
                        <td className="table-cell text-right tnum text-ink-muted">{percent(listing.share)}</td>
                        <td className="table-cell text-right tnum">{money(listing.average)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </main>
  );
}
