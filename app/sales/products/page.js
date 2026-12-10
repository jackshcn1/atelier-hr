'use client';

import Link from 'next/link';
import { useState } from 'react';
import SalesRange, { useSales } from '../../components/SalesRange.js';
import { count, percent } from '../../../lib/customerFormat.js';

/**
 * app/sales/products/page.js — what we sell.
 *
 * **The books know what an order was worth, not what each dish was worth.**
 * An order carries the names of what was ordered and the whole of the
 * order's value; it does not carry a price for each dish. So the page counts
 * the orders each dish was in, and says so rather than implying a figure it
 * does not have.
 *
 * **One dish is one dish, however it is spelled.** The same dish written
 * "Bbq Chicken Pizza [7 Inches]" and "BBQ Chicken Pizza [7 Inches]" is
 * counted once, and the spelling shown is the one written most often —
 * the one on the menu.
 */
export default function SalesProductsPage() {
  const [window, setWindow] = useState({ range: 'last_90_days', from: '', to: '' });
  const { data, error, loading } = useSales('products', window);

  const dishes = data?.dishes || [];

  return (
    <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812]">
      <div className="max-w-shell mx-auto px-6 py-12 lg:py-16">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/sales" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Sales
          </Link>
          <span className="text-[#8b6f4e] text-sm">Sales / Products</span>
        </div>

        <div className="page-head mb-8">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">Products</h1>
            <p className="page-purpose text-[#6b635c] text-base lg:text-lg mt-3">
              Every dish that went out, and how many orders it was in.
            </p>
          </div>
          {data ? (
            <div className="text-right">
              <p className="text-2xs uppercase tracking-wide text-ink-muted">{data.range.label}</p>
              <p className="figure text-3xl mt-1">{count(dishes.length)}</p>
              <p className="text-sm text-ink-muted mt-1">dishes, over {count(data.orders)} orders</p>
            </div>
          ) : null}
        </div>

        <SalesRange value={window} onChange={setWindow} busy={loading} />

        {error ? <div className="note mb-6">{error}</div> : null}

        {data ? (
          <div className="panel overflow-hidden">
            <div className="panel-body pb-4">
              <h2 className="panel-title">What was ordered</h2>
              <p className="text-sm text-ink-muted mt-1">
                How many orders each dish was in, most wanted first.
                {data.spellings ? ` ${count(data.spellings)} of these were written more than one way and are counted once.` : ''}
              </p>
            </div>

            {dishes.length === 0 ? (
              <div className="px-6 pb-6">
                <div className="note">Nothing was ordered in this period.</div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className="table-head">Dish</th>
                      <th className="table-head text-right">Orders it was in</th>
                      <th className="table-head text-right">Of all the orders</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dishes.map((dish) => (
                      <tr key={dish.key}>
                        <td className="table-cell">
                          {dish.name}
                          {dish.spellings > 1 ? (
                            <span className="pill-quiet ml-2">{dish.spellings} spellings</span>
                          ) : null}
                        </td>
                        <td className="table-cell text-right tnum font-medium">{count(dish.orders)}</td>
                        <td className="table-cell text-right tnum text-ink-muted">
                          {percent(data.orders ? (dish.orders / data.orders) * 100 : 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="px-6 pb-6">
              <div className="note">
                <strong>What this page cannot say.</strong> The books hold what an order was worth,
                not what each dish in it was worth — so there is no revenue per dish here. To get it,
                Petpooja&apos;s item-sales report would have to be pulled in as well.
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </main>
  );
}
