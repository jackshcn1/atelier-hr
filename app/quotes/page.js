'use client';

import { useState, useEffect, useCallback, useMemo, Fragment } from 'react';
import Link from 'next/link';
import { createClient } from '../../lib/supabaseClient';
import {
  money, quoteFigures, QUOTE_PERIODS, periodBounds, dateInPeriod,
} from '../../lib/quotes.js';
import { todayInIST } from '../../lib/financePeriod.js';
import MonthPicker from '../components/MonthPicker.js';
import QuoteSettingsForm from '../components/QuoteSettingsForm.js';

// The quote book.
//
// Every proforma raised for B2B sales, with its number, the company it was
// for and what it came to. The next quote's number is shown at the top,
// because the number is what a customer asks about first.
//
// **Only the quotes are on the book.** A quote that has been edited is one
// quote with a few versions of it: the row carries the master's number, and
// clicking it opens the versions underneath.
//
// **The figures are the latest version's total** — a quote revised twice has
// not been sold twice, so adding its versions up would count the same money
// twice.

function prettyDate(iso) {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function QuotesPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState({});
  // Whether the quote settings are open right here on the quotes page.
  const [showSettings, setShowSettings] = useState(false);

  // **The period being looked at.** The month is the plain one, and the quick
  // options are the ones an owner actually asks for.
  const [mode, setMode] = useState('month');
  const [month, setMonth] = useState(() => todayInIST().slice(0, 7));
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const load = useCallback(async () => {
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/quotes', {
        headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {}
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'The quote book could not be read.');
      setData(d);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const quotes = data?.quotes || [];
  const thisMonth = todayInIST().slice(0, 7);

  /** The window the period covers, and the words that name it. */
  const periodWindow = useMemo(
    () => periodBounds(mode, { month, from, to, today: todayInIST() }),
    [mode, month, from, to],
  );

  const filtered = useMemo(
    () => quotes.filter(q => dateInPeriod(q.quote_date, periodWindow)),
    [quotes, periodWindow],
  );

  const figures = useMemo(() => quoteFigures(filtered), [filtered]);

  // The cancelled ones are on the book but out of the figures — so say so.
  const cancelledCount = filtered.filter(q => q.status === 'cancelled').length;

  const searched = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return filtered;
    return filtered.filter(q =>
      String(q.quote_number || '').toLowerCase().includes(term)
      || String(q.company_name || '').toLowerCase().includes(term),
    );
  }, [filtered, search]);

  // The months worth offering: every month a quote was raised in.
  const availableMonths = useMemo(() => {
    const set = new Set();
    for (const quote of quotes) {
      const key = String(quote.quote_date || '').slice(0, 7);
      if (key) set.add(key);
    }
    return [...set].sort().reverse();
  }, [quotes]);

  const toggle = (id) => setOpen(prev => ({ ...prev, [id]: !prev[id] }));

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Home
          </Link>
          <span className="text-ink-muted text-sm">Module / Quotes</span>
        </div>

        <div className="page-head">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">Quotes</h1>
            <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3">
              Every proforma raised for B2B sales — the number it carries, the company it was for, and what it came to.
            </p>
          </div>
          <Link href="/quotes/new" className="btn-primary">
            New quote
          </Link>
        </div>

        {error ? (
          <div className="note mb-8 text-bad">{error}</div>
        ) : null}

        {/* The settings every quote carries — ours to change, from here. */}
        <div className="panel mb-10">
          <div className="panel-body flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-prose">
              <h2 className="panel-title">Quote settings</h2>
              <p className="text-sm text-ink-muted mt-1.5">
                What every proforma prints about us — the billing address, the bank
                details, the default terms and conditions, and the email and number
                on the footer.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowSettings(s => !s)}
                className="btn-secondary text-xs"
                aria-expanded={showSettings}
              >
                {showSettings ? 'Close' : 'Change these'}
              </button>
              <Link href="/settings?tab=quotes" className="btn-quiet text-xs">
                Open in Settings
              </Link>
            </div>
          </div>

          {showSettings ? (
            <div className="panel-body border-t border-rule pt-6">
              <QuoteSettingsForm />
            </div>
          ) : null}
        </div>

        {loading ? (
          <div className="note">Reading the quote book…</div>
        ) : (
          <>
            {/* What is being looked at: a month, or a range of days. */}
            <div className="panel mb-10">
              <div className="panel-body flex flex-wrap items-end justify-between gap-6">
                <div>
                  <h2 className="panel-title">What to show</h2>
                  <p className="text-sm text-ink-muted mt-1.5">
                    A month, a stretch of days, or a range you choose.
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="field-label" htmlFor="period">Period</label>
                    <select
                      id="period"
                      value={mode}
                      onChange={(e) => setMode(e.target.value)}
                      className="field w-auto min-w-[10rem] text-sm py-1.5 px-2.5"
                      aria-label="Which quotes to show"
                    >
                      {QUOTE_PERIODS.map(period => (
                        <option key={period.value} value={period.value}>{period.label}</option>
                      ))}
                    </select>
                  </div>

                  {/* The month, when a month is what is being looked at. */}
                  {mode === 'month' ? (
                    <MonthPicker
                      month={month}
                      currentMonth={thisMonth}
                      onChange={setMonth}
                      available={availableMonths}
                    />
                  ) : null}

                  {/* The range, when the range is the owner's own. */}
                  {mode === 'custom' ? (
                    <>
                      <div>
                        <label className="field-label" htmlFor="from">From</label>
                        <input
                          id="from"
                          type="date"
                          className="field w-[9.5rem]"
                          value={from}
                          max={to || undefined}
                          onChange={(e) => setFrom(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="field-label" htmlFor="to">To</label>
                        <input
                          id="to"
                          type="date"
                          className="field w-[9.5rem]"
                          value={to}
                          min={from || undefined}
                          onChange={(e) => setTo(e.target.value)}
                        />
                      </div>
                    </>
                  ) : null}
                </div>
              </div>
            </div>

            {/* The figures for the period, and the number the next quote carries. */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mb-10">
              <div className="panel panel-body figure-tile">
                <div className="figure">{figures.count}</div>
                <div className="figure-label">
                  Quotes {periodWindow.phrase}
                </div>
              </div>
              <div className="panel panel-body figure-tile">
                <div className="figure">{money(figures.value)}</div>
                <div className="figure-label">
                  Quoted {periodWindow.phrase}
                </div>
              </div>
              <div className="panel panel-body figure-tile">
                <div className="figure">{figures.companies}</div>
                <div className="figure-label">
                  Companies quoted
                </div>
              </div>
              <div className="panel panel-body figure-tile">
                <div className="figure text-[1.6rem] leading-tight pt-2">{data?.next?.number || '—'}</div>
                <div className="figure-label">
                  The next quote&rsquo;s number
                </div>
              </div>
            </div>

            {/* The book itself */}
            <div className="panel">
              <div className="panel-body border-b border-rule-soft flex flex-wrap items-center justify-between gap-4">
                <h2 className="panel-title">The book</h2>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by number or company"
                  className="field max-w-xs"
                  aria-label="Search the quote book"
                />
              </div>

              {cancelledCount ? (
                <div className="panel-body border-b border-rule-soft">
                  <p className="note">
                    {cancelledCount} cancelled quote{cancelledCount === 1 ? '' : 's'} on the book
                    {cancelledCount === 1 ? ' is' : ' are'} marked below, and
                    {cancelledCount === 1 ? ' is' : ' are'} not counted in the figures.
                  </p>
                </div>
              ) : null}

              {searched.length === 0 ? (
                <div className="panel-body">
                  <p className="note">
                    {quotes.length === 0
                      ? 'No quotes yet. Raise the first one and it will be here, with its number.'
                      : filtered.length === 0
                        ? `No quotes ${periodWindow.phrase}. Choose another period, or “All time”.`
                        : 'No quote matches that search.'}
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className="table-head">Quote No.</th>
                        <th className="table-head">Dated</th>
                        <th className="table-head">Company</th>
                        <th className="table-head">Lines</th>
                        <th className="table-head">Discount</th>
                        <th className="table-head">Status</th>
                        <th className="table-head text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {searched.map(q => {
                        const expanded = Boolean(open[q.id]);
                        return (
                          <Fragment key={q.id}>
                            <tr className="hover:bg-page/60">
                              <td className="table-cell">
                                {/* The number opens the versions of the quote. */}
                                <button
                                  type="button"
                                  onClick={() => toggle(q.id)}
                                  aria-expanded={expanded}
                                  className="font-medium text-accent hover:underline text-left"
                                >
                                  <span aria-hidden="true" className="inline-block w-3">{expanded ? '▾' : '▸'}</span>
                                  {q.quote_number}
                                </button>
                              </td>
                              <td className="table-cell text-ink-muted">{prettyDate(q.quote_date)}</td>
                              <td className="table-cell">{q.company_name}</td>
                              <td className="table-cell text-ink-muted">{q.line_count}</td>
                              <td className="table-cell">
                                {q.has_discount
                                  ? <span className="pill-warn">{q.discount_mode === 'invoice' ? 'On the bill' : 'Per item'}</span>
                                  : <span className="pill-quiet">List price</span>}
                              </td>
                              <td className="table-cell">
                                {q.status === 'cancelled'
                                  ? <span className="pill-bad">Cancelled</span>
                                  : <span className="pill-good">Active</span>}
                              </td>
                              <td className="table-cell text-right tnum font-medium">{money(q.total)}</td>
                            </tr>

                            {/* The versions, when the number is opened. */}
                            {expanded ? [...q.versions].reverse().map(v => (
                              <tr key={v.id} className="bg-page/50">
                                <td className="table-cell pl-8">
                                  <Link href={`/quotes/${v.id}`} className="font-medium text-accent hover:underline">
                                    {v.quote_number}
                                  </Link>
                                  {v.id === q.latest_id ? <span className="pill-quiet ml-2">Latest</span> : null}
                                </td>
                                <td className="table-cell text-ink-muted">{prettyDate(v.quote_date)}</td>
                                <td className="table-cell text-ink-muted">
                                  {Number(v.version) === 0 ? 'The quote itself' : `Revision ${v.version}`}
                                </td>
                                <td className="table-cell text-ink-muted">{v.line_count ?? ''}</td>
                                <td className="table-cell">
                                  {v.has_discount
                                    ? <span className="pill-warn">{v.discount_mode === 'invoice' ? 'On the bill' : 'Per item'}</span>
                                    : <span className="pill-quiet">List price</span>}
                                </td>
                                <td className="table-cell">
                                  {v.status === 'cancelled'
                                    ? <span className="pill-bad">Cancelled</span>
                                    : <span className="pill-good">Active</span>}
                                </td>
                                <td className="table-cell text-right tnum">{money(v.total)}</td>
                              </tr>
                            )) : null}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
