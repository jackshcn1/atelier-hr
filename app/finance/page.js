'use client';

import Link from 'next/link';

export default function FinanceOverviewPage() {
  const financeModules = [
    {
      title: 'Invoice Entry',
      subtitle: 'Bills & Expenses',
      description: 'Enter a bill or an expense. The one page a biller needs — nothing else in Finance is shown on it.',
      href: '/finance/invoice-entry',
    },
    {
      title: 'Petty Cash',
      subtitle: 'The Cash Float',
      description: 'The money in the drawer. A cash entry loads it, an expense takes from it, and the balance is what is actually there.',
      href: '/finance/invoice-entry/petty',
    },
    {
      title: 'Costs & Expenses',
      subtitle: 'Cost Tracking',
      description: 'How the month is going against what it was forecast to be.',
      href: '/finance/costs',
    },
    {
      title: 'Month on Month',
      subtitle: 'Costs vs Last Month',
      description: 'What the month cost against the month before, and which supplier moved the money.',
      href: '/finance/month-on-month',
    },
    {
      title: 'Cash record',
      subtitle: 'Where The Money Was',
      description: 'The opening balance, what came in, what went out, and what the bank says at the end of the month.',
      href: '/finance/cash-record',
    },
    {
      title: 'Platform charges',
      subtitle: 'What Zomato & Swiggy Take',
      description: "What the platforms keep from the orders sold on them, worked out from their own settlement statement.",
      href: '/finance/platform-charges',
    },
    {
      title: 'Bills',
      subtitle: 'Money Owed to Suppliers',
      description: 'What the restaurant owes its suppliers, bill by bill, and what is still unpaid.',
      href: '/finance/bills',
    },
    {
      title: 'Suppliers',
      subtitle: 'Who You Buy From',
      description: 'The supplier list, filled from the bills, with what is owed to each one.',
      href: '/finance/vendors',
    },
    {
      title: 'P&L Statement',
      subtitle: 'Profitability',
      description: 'View consolidated profit and loss statements, margins, and financial health.',
      href: '/finance/pnl',
    },
    {
      title: 'Day Closing',
      subtitle: 'The Daily Close',
      description: 'Each day the outlet closed in Petpooja: the cash, card and UPI against what was counted, and what is still unexplained.',
      href: '/finance/day-closing',
    },
  ];

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Home
          </Link>
          <span className="text-ink-muted text-sm">Module / Finance</span>
        </div>

        <div className="page-head mb-12">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Finance</h1>
          <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
            Financial management, cost tracking, the cash record, and P&amp;L analytics
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">          {financeModules.map((item) => (
            <Link
              key={item.title}
              href={item.href}
              className="panel bg-surface border border-rule rounded-card transition-colors duration-200 block hover:border-accent/40"
            >
              <div className="panel-body p-8 lg:p-10 flex flex-col h-full">
                <h2 className="font-serif text-2xl text-ink mb-2">{item.title}</h2>
                <p className="text-ink-muted text-sm font-medium mb-3 tracking-wide uppercase">
                  {item.subtitle}
                </p>
                <p className="text-ink-soft text-sm leading-relaxed mb-6">
                  {item.description}
                </p>
                <span className="mt-auto text-sm font-medium text-accent inline-flex items-center gap-1">
                  Open Sub-module →
                </span>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
