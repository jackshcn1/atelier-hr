'use client';

import Link from 'next/link';
import MonthOnMonth from '../../components/MonthOnMonth';

export default function MonthOnMonthPage() {
  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/finance" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Back to Finance
          </Link>
          <span className="text-ink-muted text-sm">Finance / Month on Month</span>
        </div>

        <div className="page-head mb-10">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">Month on Month</h1>
            <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
              What the month cost against the month before, and which supplier moved the money
            </p>
          </div>
        </div>

        <MonthOnMonth />
      </div>
    </main>
  );
}
