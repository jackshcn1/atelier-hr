'use client';

import { useState, useEffect, useCallback } from 'react';
import MonthPicker, { monthFromLocation, setMonthInLocation } from './MonthPicker';

/**
 * Month on Month — one month against the month before it.
 *
 * The question this page answers is not "how is this month going against what
 * we expected" — that is the Costs & Expenses page. This is the other one,
 * the one an owner asks after a month is over: **what changed since last
 * month, and where did the money go?**
 *
 * Three things are on the page, and they are the three the owner asked for:
 *
 *   - the headline: what the month cost against what it earned, and how that
 *     compares with the month before;
 *   - the big movers: the suppliers whose cost moved enough to be worth
 *     chasing, ranked by how much money moved;
 *   - the whole table: every supplier, so nothing is hidden.
 *
 * The months compared are the ones that have **ended**. A month still running
 * would be measured against a full one, and the numbers would say nothing.
 *
 * Every figure here comes from the books. A supplier whose bill has not
 * arrived yet is still carried at what it is expected to cost — so a late
 * bill never looks like a saving.
 */

const inr = (n) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(n || 0));

/** A figure with its sign: +₹1,11,616, −₹22,339. */
const signed = (n) => {
  const value = Number(n || 0);
  // A change that rounds away is no change. A bill of ₹943 against an
  // expected ₹942.82 is not a saving of eighteen paise.
  if (!value || Math.abs(value) < 0.5) return '₹0';
  return `${value > 0 ? '+' : '−'}${inr(Math.abs(value))}`;
};

/** A percentage with its sign. */
const signedPercent = (n) => {
  if (n === null || n === undefined) return '';
  const value = Number(n);
  if (!value || Math.abs(value) < 0.05) return 'no change';
  return `${value > 0 ? '+' : '−'}${Math.abs(value).toFixed(1)}%`;
};

/** More money is bad for a cost, good for a sale. */
const costTone = (change) => (change > 0 ? 'text-bad' : change < 0 ? 'text-good' : 'text-ink-soft');
const saleTone = (change) => (change > 0 ? 'text-good' : change < 0 ? 'text-bad' : 'text-ink-soft');

/** What the note column says about a supplier's movement. */
function noteFor(row) {
  if (row.kind === 'new') return 'new this month';
  if (row.kind === 'stopped') return 'nothing this month';
  return null;
}

export default function MonthOnMonth() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState('');

  const load = useCallback(async (target) => {
    setLoading(true);
    setFailed('');
    try {
      const params = new URLSearchParams();
      if (target) params.set('month', target);
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await fetch(`/api/finance/month-on-month${query}`);
      const json = await res.json();

      if (json.success) {
        setData(json.data);
        if (json.data.period?.key) setMonthInLocation(json.data.period.key);
      } else {
        setFailed(json.error || 'The comparison could not be read.');
      }
    } catch {
      setFailed('The comparison could not be read.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(monthFromLocation());
  }, [load]);

  if (loading) {
    return <p className="py-12 text-center text-ink-soft">Reading the month…</p>;
  }

  // A page that could not load shows no figure at all. A figure that is
  // unknown must never look like a figure.
  if (failed) {
    return (
      <div className="bg-bad-wash border border-bad/40 rounded-card p-6 max-w-2xl">
        <p className="text-ink font-medium mb-1">The comparison could not be read</p>
        <p className="text-sm text-ink-soft mb-5">{failed}</p>
        <button type="button" onClick={() => load(monthFromLocation())} className="btn-secondary text-sm px-4 py-2">
          Try again
        </button>
      </div>
    );
  }

  if (!data) {
    return <p className="py-12 text-center text-ink-soft">The comparison could not be read.</p>;
  }

  const { period, previous, costs, revenue, salary, withSalary, costShare, suppliers, flags } = data;

  const month = period?.label;
  const lastMonth = previous?.label;

  // Nothing on record for a month is not the same as a month that cost
  // nothing, so the page says which of the two it is looking at.
  if (data.empty) {
    return (
      <div className="panel bg-surface border border-rule rounded-card p-12 text-center">
        <p className="text-ink font-medium mb-2">Nothing on record for {month}</p>
        <p className="text-sm text-ink-soft">
          There are no bills and no sales figures for {month} yet, so there is nothing to compare.
        </p>
      </div>
    );
  }

  const movers = suppliers?.movers || [];
  const rows = suppliers?.rows || [];

  const moveNote = (row) => {
    const bits = [];
    const note = noteFor(row);
    if (note) bits.push(note);
    if (row.notInvoiced?.length) {
      const sum = row.notInvoiced.reduce((s, n) => s + Number(n.amount || 0), 0);
      bits.push(`${inr(sum)} expected, not invoiced yet`);
    }
    return bits.join(' · ');
  };

  return (
    <div>
      {/* The month, and the month it is measured against. */}
      <div className="flex items-end justify-between gap-6 flex-wrap mb-8">
        <div>
          <h2 className="font-serif text-3xl text-ink">{month}</h2>
          <p className="text-sm text-ink-soft mt-1">against {lastMonth}</p>
        </div>
        <MonthPicker
          month={period?.key}
          onChange={(key) => load(key)}
          available={data.availableMonths || []}
        />
      </div>

      {/* The headline: what the month cost, what it earned, and what the
          staff cost. */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        <div className="panel bg-surface border border-rule rounded-card p-6">
          <p className="text-ink-muted text-sm font-medium mb-2 uppercase tracking-wide">Costs</p>
          <p className="text-ink text-3xl font-medium">{inr(costs.current.total)}</p>
          <p className={`text-xs mt-1 ${costTone(costs.change)}`}>
            {signed(costs.change)} ({signedPercent(costs.percent)}) against {lastMonth}
          </p>
          <p className="text-xs text-ink-soft mt-2">
            Supplier bills {inr(costs.current.billed)}
            {costs.current.expected > 0 && ` · ${inr(costs.current.expected)} expected, not invoiced yet`}
            {costs.current.petty > 0 && ` · cash float ${inr(costs.current.petty)}`}
          </p>
        </div>

        <div className="panel bg-surface border border-rule rounded-card p-6">
          <p className="text-ink-muted text-sm font-medium mb-2 uppercase tracking-wide">Sales</p>
          <p className="text-ink text-3xl font-medium">
            {revenue.current.onRecord ? inr(revenue.current.total) : '—'}
          </p>
          {revenue.current.onRecord ? (
            <p className={`text-xs mt-1 ${saleTone(revenue.change)}`}>
              {signed(revenue.change)} ({signedPercent(revenue.percent)}) against {lastMonth}
            </p>
          ) : (
            <p className="text-xs text-ink-soft mt-1">Not pulled from Petpooja yet</p>
          )}
          <p className="text-xs text-ink-soft mt-2">Net sales, the same figure the P&amp;L uses</p>
        </div>

        <div className="panel bg-surface border border-rule rounded-card p-6">
          <p className="text-ink-muted text-sm font-medium mb-2 uppercase tracking-wide">Staff salary</p>
          <p className="text-ink text-3xl font-medium">
            {salary.current.onRecord ? inr(salary.current.amount) : '—'}
          </p>
          {salary.current.onRecord ? (
            <p className={`text-xs mt-1 ${costTone(salary.change)}`}>
              {signed(salary.change)} ({signedPercent(salary.percent)}) against {lastMonth}
            </p>
          ) : (
            <p className="text-xs text-ink-soft mt-1">The payroll for this cycle was never run</p>
          )}
          <p className="text-xs text-ink-soft mt-2">
            {salary.current.onRecord && salary.current.cycle
              ? `The payroll for ${salary.current.cycle.start} to ${salary.current.cycle.end}`
              : ''}
          </p>
        </div>
      </div>

      {/* The one line that says whether the month earned its keep. */}
      <div className="panel bg-surface border border-rule rounded-card p-6 mb-8">
        <p className="text-ink text-base">{data.verdict}</p>
        <div className="flex flex-wrap gap-x-8 gap-y-2 mt-4 text-sm text-ink-soft">
          {withSalary && (
            <p>
              Costs and salary together <strong className="font-medium text-ink">{inr(withSalary.current)}</strong>
              {' '}against {inr(withSalary.previous)} — {signed(withSalary.change)} ({signedPercent(withSalary.percentChange)})
            </p>
          )}
          {costShare.current !== null && costShare.previous !== null && (
            <p>
              Costs, not counting salary, were{' '}
              <strong className="font-medium text-ink">{costShare.current.toFixed(1)}%</strong> of sales,
              against {costShare.previous.toFixed(1)}% the month before
            </p>
          )}
        </div>
        {!withSalary && (
          <p className="text-xs text-ink-soft mt-3">
            The two months are not added up with the salary in them, because the payroll was not run for one of them.
          </p>
        )}
      </div>

      {/* The big movers. */}
      <div className="panel bg-surface border border-rule rounded-card mb-8 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 p-6 pb-4">
          <h3 className="panel-title">The big movers</h3>
          <p className="text-xs text-ink-soft">
            A supplier whose cost moved by more than {flags.percent}% and more than {inr(flags.amount)} — the
            biggest movements first
          </p>
        </div>

        {movers.length === 0 ? (
          <div className="px-6 pb-8">
            <p className="text-sm text-ink-soft">
              No supplier moved more than {flags.percent}% and {inr(flags.amount)} this month.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[46rem]">
              <thead>
                <tr className="table-head">
                  <th className="table-cell text-left">Supplier</th>
                  <th className="table-cell text-right whitespace-nowrap">{lastMonth}</th>
                  <th className="table-cell text-right whitespace-nowrap">{month}</th>
                  <th className="table-cell text-right whitespace-nowrap">Change</th>
                  <th className="table-cell text-right whitespace-nowrap">Change %</th>
                  <th className="table-cell text-left">Note</th>
                </tr>
              </thead>
              <tbody>
                {movers.map((row) => (
                  <tr key={row.key} className="border-t border-rule-soft">
                    <td className="table-cell font-medium text-ink">{row.name}</td>
                    <td className="table-cell text-right text-ink-soft whitespace-nowrap">{inr(row.previous)}</td>
                    <td className="table-cell text-right whitespace-nowrap">{inr(row.current)}</td>
                    <td className={`table-cell text-right whitespace-nowrap ${costTone(row.change)}`}>{signed(row.change)}</td>
                    <td className={`table-cell text-right whitespace-nowrap ${costTone(row.change)}`}>
                      {row.percentChange === null ? '—' : signedPercent(row.percentChange)}
                    </td>
                    <td className="table-cell text-ink-soft">{moveNote(row)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Every supplier. */}
      <div className="panel bg-surface border border-rule rounded-card mb-8 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 p-6 pb-4">
          <h3 className="panel-title">Every supplier</h3>
          <p className="text-xs text-ink-soft">
            {rows.length} supplier{rows.length === 1 ? '' : 's'} · the biggest movement first
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[46rem]">
            <thead>
              <tr className="table-head">
                <th className="table-cell text-left">Supplier</th>
                <th className="table-cell text-right whitespace-nowrap">{lastMonth}</th>
                <th className="table-cell text-right whitespace-nowrap">{month}</th>
                <th className="table-cell text-right whitespace-nowrap">Change</th>
                <th className="table-cell text-right whitespace-nowrap">Change %</th>
                <th className="table-cell text-left">Note</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-t border-rule-soft">
                  <td className="table-cell font-medium text-ink">{row.name}</td>
                  <td className="table-cell text-right text-ink-soft whitespace-nowrap">{inr(row.previous)}</td>
                  <td className="table-cell text-right whitespace-nowrap">{inr(row.current)}</td>
                  <td className={`table-cell text-right whitespace-nowrap ${costTone(row.change)}`}>{signed(row.change)}</td>
                  <td className={`table-cell text-right whitespace-nowrap ${costTone(row.change)}`}>
                    {row.percentChange === null ? '—' : signedPercent(row.percentChange)}
                  </td>
                  <td className="table-cell text-ink-soft">{moveNote(row)}</td>
                </tr>
              ))}
              {/* The month itself, so the table adds up to what the cards say. */}
              <tr className="border-t border-rule">
                <td className="table-cell font-medium text-ink">All suppliers</td>
                <td className="table-cell text-right text-ink-soft whitespace-nowrap">
                  {inr(costs.previous.billed + costs.previous.expected)}
                </td>
                <td className="table-cell text-right font-medium whitespace-nowrap">
                  {inr(costs.current.billed + costs.current.expected)}
                </td>
                <td
                  className={`table-cell text-right whitespace-nowrap ${costTone(
                    costs.current.billed +
                      costs.current.expected -
                      costs.previous.billed -
                      costs.previous.expected
                  )}`}
                >
                  {signed(
                    costs.current.billed +
                      costs.current.expected -
                      costs.previous.billed -
                      costs.previous.expected
                  )}
                </td>
                <td className="table-cell text-right whitespace-nowrap" />
                <td className="table-cell text-ink-soft" />
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <p className="text-xs text-ink-soft max-w-3xl">
        A supplier&apos;s cost is what they billed, plus any standing cost of theirs that has not been invoiced
        yet — the rent is ₹2,62,663 a month whether or not the bill has arrived, and the books carry it either way.
        The months compared are whole months; a month still running is on the Costs &amp; Expenses page.
      </p>
    </div>
  );
}
