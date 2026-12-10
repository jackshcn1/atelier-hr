'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useSales } from '../components/SalesRange.js';
import { count, money } from '../../lib/customerFormat.js';

/**
 * app/sales/page.js — the Sales module's landing page.
 *
 * The module is one question — **how did we trade?** — seen five ways:
 *
 *   Trading   day by day: how many orders, how much, and which channel
 *   Products  what was ordered, and how often
 *   Channels  where the money comes from — the counter and the three apps
 *   Bulk      the orders that are too big to be a retail bill
 *   CEO       the month, the week and today, on the real books
 *
 * **Every figure here is the real books.** The module used to show made-up
 * numbers — a day's takings of ₹2,84,500 that no bill had ever come to —
 * and it is the order ledger that answers these questions now.
 */
export default function SalesOverviewPage() {
  const [window] = useState({ range: 'this_month', from: '', to: '' });
  const { data } = useSales('trading', window);

  const modules = [
    {
      title: 'Trading',
      subtitle: 'Day by Day',
      description: 'How many orders, how much money, and which channel it came in through — day by day, with a running total down the side.',
      href: '/sales/trading',
    },
    {
      title: 'Products',
      subtitle: 'What We Sell',
      description: 'Every dish that went out, and how many orders it was in. The books know what an order was worth, not what each dish was worth.',
      href: '/sales/products',
    },
    {
      title: 'Channels',
      subtitle: 'Where The Money Comes From',
      description: 'The counter against the three apps — Zomato, Swiggy Atelier and Swiggy Ambrosia — with what each of them brought in.',
      href: '/sales/channels',
    },
    {
      title: 'Bulk',
      subtitle: 'The Big Bills',
      description: 'The orders too big to be a retail bill, and which of them were taken on credit.',
      href: '/sales/bulk',
    },
    {
      title: 'CEO Dashboard',
      subtitle: 'The Month, The Week, Today',
      description: 'The business at a glance: the month against the same days of the month before, the week, today, and the best day so far.',
      href: '/sales/ceo',
    },
  ];

  return (
    <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812]">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Home
          </Link>
          <span className="text-[#8b6f4e] text-sm">Module / Sales</span>
        </div>

        <div className="page-head mb-10">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">Sales</h1>
            <p className="page-purpose text-[#6b635c] text-base lg:text-lg mt-3">
              How we have traded, from the real bills — what we sold, where it came in through, and what is still owed.
            </p>
          </div>
          {data ? (
            <div className="text-right">
              <p className="text-2xs uppercase tracking-wide text-ink-muted">This month</p>
              <p className="figure text-3xl mt-1">{money(data.gross)}</p>
              <p className="text-sm text-ink-muted mt-1">
                {count(data.orders)} orders · {money(data.average)} a bill
              </p>
            </div>
          ) : null}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-8">
          {modules.map((item) => (
            <Link
              key={item.title}
              href={item.href}
              className="panel bg-white border border-[#ebe8e4] rounded-card shadow-sm hover:shadow-md transition-all duration-300 block hover:-translate-y-0.5"
            >
              <div className="panel-body p-8 lg:p-10 flex flex-col h-full">
                <h2 className="font-serif text-2xl text-[#1e1812] mb-2">{item.title}</h2>
                <p className="text-[#8b6f4e] text-sm font-medium mb-3 tracking-wide uppercase">
                  {item.subtitle}
                </p>
                <p className="text-[#6b635c] text-sm leading-relaxed mb-6">{item.description}</p>
                <span className="mt-auto text-sm font-medium text-[#8b6f4e] inline-flex items-center gap-1">
                  Open →
                </span>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
