'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '../../../lib/supabaseClient';
import { DEFAULT_TAX_RATE, LINE_TAX_RATES, DEFAULT_TERMS, hasDiscount, money, quoteTotals, taxDivisor } from '../../../lib/quotes.js';

// The quote form.
//
// The company is suggested from the quotes we have already raised, and
// choosing one fills in its address and GST number — so the second quote for
// a company is a matter of typing the lines.
//
// **The prices are tax-inclusive**, the way an MRP is: what the customer pays
// for one thing. The quote works out the rate before the tax and adds the
// tax back at the bottom, so the total is exactly what was quoted.
//
// **The Discounted Rate column appears only when a line carries a discount.**
// A column that is always there is a column that asks for a discount.

const UNITS = ['NOS', 'PCS', 'KG', 'GMS', 'LTR', 'BOX', 'SET', 'DOZ', 'PACK'];

const emptyLine = () => ({
  description: '',
  quantity: '',
  unit: 'NOS',
  mrp: '',
  discounted: '',
  tax_rate: DEFAULT_TAX_RATE,
});

export default function NewQuotePage() {
  const router = useRouter();
  const supabase = createClient();

  const [companyName, setCompanyName] = useState('');
  const [address, setAddress] = useState('');
  const [gst, setGst] = useState('');
  const [quoteDate, setQuoteDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [lines, setLines] = useState([emptyLine()]);
  const [terms, setTerms] = useState(DEFAULT_TERMS);
  const [notes, setNotes] = useState('');

  const [suggestions, setSuggestions] = useState([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [filledFrom, setFilledFrom] = useState('');
  const [nextNumber, setNextNumber] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const suggestBox = useRef(null);

  // The number the next quote will carry — a preview, not a promise. The
  // number itself is taken by the database when the quote is saved.
  useEffect(() => {
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const res = await fetch('/api/quotes', {
          headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {}
        });
        const d = await res.json().catch(() => ({}));
        if (res.ok) setNextNumber(d.next?.number || '');
      } catch {
        // A missing preview is not worth stopping for — the number appears
        // when the quote is saved.
      }
    })();
  }, [supabase]);

  // The companies we have quoted before, while the name is being typed.
  useEffect(() => {
    const term = companyName.trim();
    const timer = setTimeout(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const res = await fetch(`/api/quotes/companies?q=${encodeURIComponent(term)}`, {
          headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {}
        });
        const d = await res.json().catch(() => ({}));
        if (res.ok) {
          setSuggestions(d.companies || []);
          setSuggestOpen(true);
        }
      } catch {
        // No suggestions is a quiet failure, not an error.
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [companyName, supabase]);

  // Clicking away from the box closes the suggestions.
  useEffect(() => {
    function onClickAway(event) {
      if (suggestBox.current && !suggestBox.current.contains(event.target)) setSuggestOpen(false);
    }
    document.addEventListener('mousedown', onClickAway);
    return () => document.removeEventListener('mousedown', onClickAway);
  }, []);

  const setLine = useCallback((index, patch) => {
    setLines(prev => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }, []);

  const addLine = useCallback(() => {
    setLines(prev => [...prev, emptyLine()]);
  }, []);

  const removeLine = useCallback((index) => {
    setLines(prev => (prev.length === 1 ? prev : prev.filter((_, i) => i !== index)));
  }, []);

  /** The number a line carries, so the form can show what it will come to. */
  const pricedLines = useMemo(() => lines.map(line => ({
    description: line.description,
    quantity: Number(line.quantity) || 0,
    unit: line.unit,
    mrp: Number(line.mrp) || 0,
    discounted: line.discounted === '' || line.discounted === null || line.discounted === undefined
      ? null
      : Number(line.discounted),
    tax_rate: Number(line.tax_rate) || DEFAULT_TAX_RATE,
  })), [lines]);

  const totals = useMemo(() => quoteTotals(pricedLines), [pricedLines]);
  const discounted = useMemo(() => hasDiscount(pricedLines), [pricedLines]);

  /** The rate before the tax, worked out from the MRP and the line's rate. */
  const rateBeforeTax = (line) => {
    const mrp = Number(line.mrp);
    if (!Number.isFinite(mrp) || mrp <= 0) return null;
    return mrp / taxDivisor(Number(line.tax_rate) || DEFAULT_TAX_RATE);
  };

  const pickCompany = (company) => {
    setCompanyName(company.name || '');
    if (company.address) setAddress(company.address);
    if (company.gst) setGst(company.gst);
    setFilledFrom(company.name || '');
    setSuggestOpen(false);
  };

  const save = async () => {
    setError('');
    if (!companyName.trim()) {
      setError('Who is the quote for? A company name is needed.');
      return;
    }
    const usable = pricedLines.filter(line => line.description.trim());
    if (!usable.length) {
      setError('There is nothing on the quote yet — add at least one line with a description.');
      return;
    }

    setSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/quotes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session ? { 'Authorization': `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          company_name: companyName.trim(),
          company_address: address,
          company_gst: gst,
          quote_date: quoteDate,
          lines: usable,
          terms,
          notes,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'The quote could not be saved.');
      router.push(`/quotes/${d.quote.id}`);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/quotes" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Quotes
          </Link>
          <span className="text-ink-muted text-sm">New quote</span>
        </div>

        <div className="page-head">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">New quote</h1>
            <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3">
              Type the company, the lines and the prices. The number and the tax are worked out for you.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-6">
            {nextNumber ? (
              <div className="text-right">
                <div className="text-xs uppercase tracking-wide text-ink-muted">The next quote will carry</div>
                <div className="font-serif text-2xl text-ink tnum mt-1">{nextNumber}</div>
              </div>
            ) : null}
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="btn-primary"
            >
              {saving ? 'Saving…' : 'Save the quote'}
            </button>
          </div>
        </div>

        {error ? <div className="note mb-8 text-bad">{error}</div> : null}

        <div className="space-y-8">
          {/* Who it is for */}
          <div className="panel">
            <div className="panel-body border-b border-rule-soft">
              <h2 className="panel-title">Who it is for</h2>
              <p className="text-sm text-ink-muted mt-1.5">
                Start typing the company — the ones we have quoted before are offered, and choosing one fills in the rest.
              </p>
            </div>
            <div className="panel-body space-y-4">
              <div ref={suggestBox} className="relative">
                <label className="field-label" htmlFor="company">Company name</label>
                <input
                  id="company"
                  type="text"
                  value={companyName}
                  onChange={(e) => { setCompanyName(e.target.value); setFilledFrom(''); }}
                  onFocus={() => setSuggestOpen(true)}
                  className="field"
                  placeholder="Guidehouse India Pvt Ltd"
                  autoComplete="off"
                />
                {suggestOpen && suggestions.length ? (
                  <ul className="absolute z-20 mt-1 w-full bg-surface border border-rule rounded-card shadow-float max-h-64 overflow-auto">
                    {suggestions.map(company => (
                      <li key={company.id}>
                        <button
                          type="button"
                          onClick={() => pickCompany(company)}
                          className="w-full text-left px-3.5 py-2.5 hover:bg-page border-b border-rule-soft last:border-b-0"
                        >
                          <span className="block text-sm text-ink font-medium">{company.name}</span>
                          <span className="block text-xs text-ink-muted mt-0.5">
                            {company.gst ? `GSTIN: ${company.gst}` : 'No GST number on file'}
                            {company.quote_count > 1 ? ` · quoted ${company.quote_count} times` : ''}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {filledFrom ? (
                  <p className="text-xs text-ink-muted mt-2">
                    Address and GST number filled in from the last quote for {filledFrom}.
                  </p>
                ) : null}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div>
                  <label className="field-label" htmlFor="address">Company address</label>
                  <textarea
                    id="address"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    rows={3}
                    className="field"
                    placeholder={'3rd Floor, Bhavani Building\nTechnopark, Kazhakoottam\nThiruvananthapuram'}
                  />
                  <p className="text-xs text-ink-muted mt-1.5">One line per line — it prints the way it is written here.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 content-start">
                  <div>
                    <label className="field-label" htmlFor="gst">GST number <span className="text-ink-muted font-normal">(if any)</span></label>
                    <input
                      id="gst"
                      type="text"
                      value={gst}
                      onChange={(e) => setGst(e.target.value.toUpperCase())}
                      className="field"
                      placeholder="32AACCR7900F1ZR"
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="date">Dated</label>
                    <input
                      id="date"
                      type="date"
                      value={quoteDate}
                      onChange={(e) => setQuoteDate(e.target.value)}
                      className="field"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* The lines */}
            <div className="panel">
              <div className="panel-body border-b border-rule-soft flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="panel-title">What is on it</h2>
                  <p className="text-sm text-ink-muted mt-1.5">
                    Type the MRP — what the customer pays, tax included — and the tax type of the product.
                    The rate before the tax is worked out for you.
                  </p>
                </div>
                <button type="button" onClick={addLine} className="btn-secondary text-xs">
                  Add a line
                </button>
              </div>

              <div className="panel-body">
                <div className="overflow-x-auto -mx-6 px-6">
                  <table className="w-full min-w-[1000px] table-fixed">
                    <thead>
                      <tr>
                        <th className="table-head w-[3%]">#</th>
                        <th className="table-head">Description</th>
                        <th className="table-head w-[9%]">Quantity</th>
                        <th className="table-head w-[8%]">Unit</th>
                        <th className="table-head w-[12%]">MRP (incl. tax)</th>
                        <th className="table-head w-[9%]">Tax</th>
                        <th className="table-head w-[13%]">Rate (before GST)</th>
                        <th className="table-head w-[11%]">Discounted price</th>
                        <th className="table-head w-[10%]" />
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((line, index) => (
                        <tr key={index}>
                          <td className="table-cell !px-2 text-ink-muted align-top pt-3">{index + 1}</td>
                          <td className="table-cell !px-2 align-top">
                            <input
                              type="text"
                              value={line.description}
                              onChange={(e) => setLine(index, { description: e.target.value })}
                              className="field !px-2"
                              placeholder="PLAIN MUFFINS"
                            />
                          </td>
                          <td className="table-cell !px-2 align-top">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={line.quantity}
                              onChange={(e) => setLine(index, { quantity: e.target.value })}
                              className="field tnum !px-2"
                              placeholder="100"
                            />
                          </td>
                          <td className="table-cell !px-2 align-top">
                            <select
                              value={line.unit}
                              onChange={(e) => setLine(index, { unit: e.target.value })}
                              className="field !px-2"
                            >
                              {UNITS.map(unit => <option key={unit} value={unit}>{unit}</option>)}
                            </select>
                          </td>
                          <td className="table-cell !px-2 align-top">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={line.mrp}
                              onChange={(e) => setLine(index, { mrp: e.target.value })}
                              className="field tnum !px-2"
                              placeholder="25.00"
                            />
                          </td>
                          <td className="table-cell !px-2 align-top">
                            <select
                              value={line.tax_rate}
                              onChange={(e) => setLine(index, { tax_rate: Number(e.target.value) })}
                              className="field !px-2"
                              aria-label={`Tax type for line ${index + 1}`}
                            >
                              {LINE_TAX_RATES.map(rate => (
                                <option key={rate} value={rate}>{rate}%</option>
                              ))}
                            </select>
                          </td>
                          <td className="table-cell !px-2 align-top">
                            {/* Worked out from the MRP and the tax type — not
                                typed, because there is only one right answer. */}
                            <div className="field bg-page text-ink-muted tnum flex items-center !px-2" aria-label={`Rate before GST for line ${index + 1}`}>
                              {rateBeforeTax(line) === null ? '—' : money(rateBeforeTax(line))}
                            </div>
                          </td>
                          <td className="table-cell !px-2 align-top">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={line.discounted}
                              onChange={(e) => setLine(index, { discounted: e.target.value })}
                              className="field tnum !px-2"
                              placeholder="No discount"
                            />
                          </td>
                          <td className="table-cell !px-2 align-top pt-2">
                            <button
                              type="button"
                              onClick={() => removeLine(index)}
                              disabled={lines.length === 1}
                              className="btn-quiet text-xs px-2 py-1"
                              aria-label={`Remove line ${index + 1}`}
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* What it will come to, and what the quote will look like. */}
                <div className="mt-6 pt-5 border-t border-rule-soft grid grid-cols-1 sm:grid-cols-2 gap-6">
                  <div>
                    <h3 className="text-xs font-medium uppercase tracking-wide text-ink-muted mb-3">What it comes to</h3>
                    <dl className="hairline-list text-sm">
                      <div className="flex justify-between py-2">
                        <dt className="text-ink-muted">Subtotal</dt>
                        <dd className="tnum">{money(totals.subtotal)}</dd>
                      </div>
                      {/* One set of tax rows for each rate on the quote. */}
                      {totals.taxRows.map(row => (
                        <div key={`tax-${row.rate}`} className="flex justify-between py-2">
                          <dt className="text-ink-muted">
                            CGST &amp; SGST ({row.rate}%)
                          </dt>
                          <dd className="tnum">{money(row.cgst + row.sgst)}</dd>
                        </div>
                      ))}
                      {totals.roundOff !== 0 ? (
                        <div className="flex justify-between py-2">
                          <dt className="text-ink-muted">Round-off</dt>
                          <dd className="tnum">{money(totals.roundOff)}</dd>
                        </div>
                      ) : null}
                      <div className="flex justify-between py-2 font-medium">
                        <dt>Total</dt>
                        <dd className="tnum">{money(totals.total)}</dd>
                      </div>
                    </dl>
                  </div>

                  <div>
                    <h3 className="text-xs font-medium uppercase tracking-wide text-ink-muted mb-3">How it will print</h3>
                    <p className="text-sm text-ink-muted">
                      {discounted
                        ? 'This quote carries a discount, so the Discounted Rate column will appear on it.'
                        : 'No discount on this quote, so the Discounted Rate column will not appear on it.'}
                    </p>
                    {totals.taxRows.length > 1 ? (
                      <p className="text-sm text-ink-muted mt-2">
                        This quote carries {totals.taxRows.length} tax rates, so each line says which one it is
                        charged at, and the tax at the bottom is worked out rate by rate.
                      </p>
                    ) : null}
                    <p className="text-sm text-ink-muted mt-2">
                      The GST is added at the bottom, so the total is exactly the price that was quoted.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* The terms */}
            <div className="panel">
              <div className="panel-body space-y-4">
                <div>
                  <label className="field-label" htmlFor="terms">Terms and Conditions</label>
                  <textarea
                    id="terms"
                    value={terms}
                    onChange={(e) => setTerms(e.target.value)}
                    rows={3}
                    className="field"
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="notes">Note <span className="text-ink-muted font-normal">(optional)</span></label>
                  <textarea
                    id="notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={2}
                    className="field"
                    placeholder="Anything else that should be on the quote"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* The saving */}
          <div className="panel">
            <div className="panel-body flex flex-wrap items-center justify-between gap-4">
              <p className="text-sm text-ink-muted max-w-prose">
                Saving takes the next number from the book and writes the quote down. The number it carries
                cannot be used again.
              </p>
              <div className="flex items-center gap-3">
                <Link href="/quotes" className="btn-quiet">Cancel</Link>
                <button type="button" onClick={save} disabled={saving} className="btn-primary">
                  {saving ? 'Saving…' : 'Save the quote'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
