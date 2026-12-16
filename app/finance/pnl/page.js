'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import MonthPicker, { monthFromLocation, setMonthInLocation } from '../../components/MonthPicker';

/**
 * Money, the way the rest of Finance shows it — whole rupees.
 *
 * A bill that covers several months carries a share of each, so a month's costs
 * can work out to a third of a rupee. A page that printed three decimals
 * ("₹17,61,695.333") read like a mistake, so the statement rounds, and it shows
 * the same figure for a month as the Costs page does.
 */
const money = (value) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);

/**
 * The P&L statement, for a plain calendar month.
 *
 * The figures used to be placeholders — a hardcoded revenue of 50 lakh and
 * profit multipliers applied to it — so the page showed a confident profit
 * that was never measured. Everything here is now a real number:
 *
 *   gross profit     revenue - the variable costs of the month
 *   operating profit gross profit - the month's standing costs
 *   net profit       operating profit (there is no interest, depreciation or
 *                    tax in the books yet, so there is nothing between them)
 */
export default function PnLPage() {
  const [data, setData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  const load = useCallback(async (target) => {
    setIsLoading(true);
    try {
      const query = target ? `?month=${encodeURIComponent(target)}` : '';
      const response = await fetch(`/api/finance/pnl${query}`);
      const payload = await response.json();
      if (payload.success) {
        setData(payload.data);
        setMonthInLocation(payload.data.period.key);
      }
    } catch (error) {
      console.error('Error fetching P&L:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load(monthFromLocation());
  }, [load]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <div className="text-center py-12">
            <p className="text-ink-muted text-sm">Loading P&L...</p>
          </div>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <div className="text-center py-12">
            <p className="text-ink-muted text-sm">No P&L data available</p>
          </div>
        </div>
      </div>
    );
  }

  const {
    revenue, revenue_synced, revenue_as_of, total_expenses, cost_of_revenue,
    operating_costs, gross_profit, operating_profit, net_profit, profit_margin, period,
    missing, salary, revenue_covers_days, month_days,
  } = data;

  const isProfit = net_profit >= 0;

  // A month in progress does not have a real profit yet: the revenue covers
  // only the days that have happened, while the salary and the standing
  // costs are for the whole month. Rent for November is paid for November
  // whichever day you look at it.
  const monthInProgress = period.isCurrentMonth && revenue_covers_days > 0 && revenue_covers_days < month_days;

  // The health note used to be a fixed sentence. It now says what the month
  // actually did.
  const health = !revenue_synced
    ? { tone: 'warn', label: 'Waiting', text: 'Revenue for this month has not been pulled from Petpooja yet' }
    : monthInProgress
      ? { tone: 'warn', label: 'Still running', text: `Only ${revenue_covers_days} of ${month_days} days have been sold, against the whole month's costs — the profit settles at month end` }
      : isProfit
        ? { tone: 'good', label: 'In profit', text: `Revenue covers the month's costs, leaving ${profit_margin.toFixed(1)}% margin` }
        : { tone: 'bad', label: 'At a loss', text: `The month's costs are above its revenue by ${Math.abs(profit_margin).toFixed(1)}% of revenue` };

  const toneClass = {
    good: 'pill-good',
    warn: 'pill-warn',
    bad: 'pill-bad',
  }[health.tone];

  // A profit that has not had its fixed costs subtracted is not a profit
  // yet, so the net line says so in words rather than only in colour.
  const netLine = isProfit
    ? { label: 'Net Profit', tone: 'good', border: 'border-good/40', text: 'text-good' }
    : { label: 'Net Loss', tone: 'bad', border: 'border-bad/40', text: 'text-bad' };

  return (
    <div className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/finance" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Back to Finance
          </Link>
          <span className="text-ink-muted text-sm">Finance / P&L</span>
        </div>

        <div className="page-head mb-8 flex flex-wrap items-end justify-between gap-6">
          <div className="min-w-0 flex-1">
            <h1 className="page-title font-serif text-4xl lg:text-5xl">P&L Statement</h1>
            <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
              {period.label} — calendar month
              {period.isCurrentMonth ? `, month so far (1 – ${period.through})` : ''}
            </p>
          </div>
          <MonthPicker month={period.key} currentMonth={period.key} onChange={(key) => load(key)} />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
          <div className="panel bg-surface border border-rule rounded-card p-6">
            <p className="text-ink-muted text-sm font-medium mb-2 uppercase tracking-wide">Revenue</p>
            <p className="text-ink text-3xl font-medium">₹{money(revenue)}</p>
            <p className="text-xs text-ink-muted mt-2">
              {revenue_synced ? `Petpooja sales to ${revenue_as_of}` : 'Not synced yet for this month'}
            </p>
          </div>
          <div className="panel bg-surface border border-rule rounded-card p-6">
            <p className="text-ink-muted text-sm font-medium mb-2 uppercase tracking-wide">Total Expenses</p>
            <p className="text-ink text-3xl font-medium">₹{money(total_expenses)}</p>
            <p className="text-xs text-ink-muted mt-2">
              Cost of revenue ₹{money(cost_of_revenue)} + operating ₹{money(operating_costs)}
            </p>
          </div>
          <div className="panel bg-surface border border-rule rounded-card p-6">
            <p className="text-ink-muted text-sm font-medium mb-2 uppercase tracking-wide">Gross Profit</p>
            <p className="text-ink text-3xl font-medium">₹{money(gross_profit)}</p>
            <p className="text-xs text-ink-muted mt-2">Revenue minus the variable costs of the month</p>
          </div>
          <div className="panel bg-surface border border-accent rounded-card p-6">
            <p className="text-ink text-sm font-medium mb-2 uppercase tracking-wide">Operating Profit</p>
            <p className="text-ink text-3xl font-medium">₹{money(operating_profit)}</p>
            <p className="text-xs text-ink-muted mt-2">After the month's standing costs</p>
          </div>
          <div className="panel bg-surface border border-rule rounded-card p-6">
            <p className="text-ink-muted text-sm font-medium mb-2 uppercase tracking-wide">Operating Costs</p>
            <p className="text-ink text-3xl font-medium">₹{money(operating_costs)}</p>
            <p className="text-xs text-ink-muted mt-2">
              Staff salary ₹{money(salary?.amount)} · fixed costs and petty cash
            </p>
          </div>
          <div className="panel bg-surface border border-rule rounded-card p-6">
            <p className="text-ink-muted text-sm font-medium mb-2 uppercase tracking-wide">Staff Salary</p>
            <p className="text-ink text-3xl font-medium">₹{money(salary?.amount)}</p>
            <p className="text-xs text-ink-muted mt-2">
              {salary?.state === 'actual'
                ? `Actual — the payroll for ${salary.cycle.start} → ${salary.cycle.end} has been processed`
                : `Forecast — every active employee a full month, for ${salary?.cycle?.start} → ${salary?.cycle?.end}`}
            </p>
          </div>
          <div className={`panel bg-surface border ${netLine.border} rounded-card p-6`}>
            <p className={`${netLine.text} text-sm font-medium mb-2 uppercase tracking-wide`}>{netLine.label}</p>
            <p className={`${netLine.text} text-3xl font-medium`}>₹{money(Math.abs(net_profit))}</p>
            <p className="text-xs text-ink-muted mt-2">
              {isProfit ? 'Operating profit' : 'Operating loss'} — no interest, depreciation or tax is on the books yet
            </p>
          </div>
          <div className="panel bg-surface border border-rule rounded-card p-6">
            <p className="text-ink-soft text-sm font-medium mb-2 uppercase tracking-wide">Profit Margin</p>
            <p className="text-ink-soft text-2xl font-medium">{profit_margin.toFixed(1)}%</p>
            <p className="text-xs text-ink-muted mt-2">Net profit as a share of the month's revenue</p>
          </div>
        </div>

        <div className="space-y-4">
          <h2 className="text-lg font-medium text-ink mb-4">Financial Health</h2>
          <div className="flex items-center justify-between space-x-6">
            <div className="flex items-center">
              <div className={toneClass}>
                {health.label}
              </div>
              <p className="ml-2 text-ink">{health.text}</p>
            </div>
          </div>
        </div>

        {/* What is still missing from the month.
            A profit shown without its fixed costs is not the real profit, so
            the missing parts are named here rather than left for the owner
            to work out. */}
        {missing?.length > 0 && (
          <div className="mt-8 px-5 py-4 rounded-card bg-warn-wash border border-warn/40">
            <p className="text-warn text-sm font-medium mb-2">
              This month is not fully on the books yet
            </p>
            <ul className="space-y-1">
              {missing.map((item) => (
                <li key={item.label} className="text-warn text-sm">
                  <span className="font-medium">{item.label}:</span> {item.message}
                </li>
              ))}
            </ul>
            <Link href="/finance/costs/fixed" className="inline-block mt-3 text-xs text-warn underline">
              Enter the fixed costs →
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
