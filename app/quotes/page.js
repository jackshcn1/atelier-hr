'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { createClient } from '../../lib/supabaseClient';
import { money } from '../../lib/quotes.js';

// The quote book.
//
// Every proforma raised for B2B sales, with its number, the company it was
// for and what it came to. The next quote's number is shown at the top,
// because the number is what a customer asks about first.

function prettyDate(iso) {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function monthName(month) {
  return ['January','February','March','April','May','June','July','August','September','October','November','December'][month - 1];
}

export default function QuotesPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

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
  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const figures = useMemo(() => {
    const inMonth = quotes.filter(q => String(q.quote_date || '').startsWith(thisMonth));
    const value = inMonth.reduce((sum, q) => sum + (Number(q.total) || 0), 0);
    const companies = new Set(inMonth.map(q => q.company_key || q.company_name)).size;
    return { count: inMonth.length, value, companies };
  }, [quotes, thisMonth]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return quotes;
    return quotes.filter(q =>
      String(q.quote_number || '').toLowerCase().includes(term)
      || String(q.company_name || '').toLowerCase().includes(term),
    );
  }, [quotes, search]);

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

        {loading ? (
          <div className="note">Reading the quote book…</div>
        ) : (
          <>
            {/* The figures for this month, and the number the next quote carries. */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mb-10">
              <div className="panel panel-body figure-tile">
                <div className="figure">{figures.count}</div>
                <div className="figure-label">
                  Quotes in {monthName(now.getMonth() + 1)}
                </div>
              </div>
              <div className="panel panel-body figure-tile">
                <div className="figure">{money(figures.value)}</div>
                <div className="figure-label">
                  Quoted in {monthName(now.getMonth() + 1)}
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

              {filtered.length === 0 ? (
                <div className="panel-body">
                  <p className="note">
                    {quotes.length === 0
                      ? 'No quotes yet. Raise the first one and it will be here, with its number.'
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
                        <th className="table-head text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map(q => (
                        <tr key={q.id} className="hover:bg-page/60">
                          <td className="table-cell">
                            <Link href={`/quotes/${q.id}`} className="font-medium text-accent hover:underline">
                              {q.quote_number}
                            </Link>
                          </td>
                          <td className="table-cell text-ink-muted">{prettyDate(q.quote_date)}</td>
                          <td className="table-cell">{q.company_name}</td>
                          <td className="table-cell text-ink-muted">{q.line_count}</td>
                          <td className="table-cell">
                            {q.has_discount
                              ? <span className="pill-warn">Discounted</span>
                              : <span className="pill-quiet">List price</span>}
                          </td>
                          <td className="table-cell text-right tnum font-medium">{money(q.total)}</td>
                        </tr>
                      ))}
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
