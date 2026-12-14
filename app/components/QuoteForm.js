'use client';

/**
 * app/components/QuoteForm.js — the form a quote is typed on.
 *
 * One form, two uses: a **new quote** and a **revision** of one that already
 * exists. The revision is a new version of the same quote, so the form is the
 * same one with the quote's own details already filled in.
 *
 * **The prices are tax-inclusive**, the way an MRP is: what the customer pays
 * for one thing. The quote works out the rate before the tax and adds the
 * tax back at the bottom, so the total is exactly what was quoted.
 *
 * **The Discounted Rate column appears only when the quote has a discount.**
 * A column that is always there is a column that asks for a discount.
 *
 * On a revision, the company name is **locked**, because it says which quote
 * this is and not what is on it. The date is **not** locked: a further
 * discounted version may go out days after the first quote, so the date is
 * typed — and the number keeps the month the quote was raised in, whatever day
 * this version is dated.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '../../lib/supabaseClient';
import {
  DEFAULT_TAX_RATE, DISCOUNT_MODES, DISCOUNT_TYPES, LINE_TAX_RATES, DEFAULT_TERMS,
  hasDiscount, lineDiscountedPrice, money, quoteTotals, taxDivisor,
} from '../../lib/quotes.js';
import { GSTIN_LENGTH, GST_PORTAL_SEARCH, normaliseGstin, readGstin } from '../../lib/gstin.js';

const UNITS = ['NOS', 'PCS', 'KG', 'GMS', 'LTR', 'BOX', 'SET', 'DOZ', 'PACK'];

const emptyLine = () => ({
  description: '',
  quantity: '',
  unit: 'NOS',
  mrp: '',
  discount_type: null,
  discount_value: '',
  tax_rate: DEFAULT_TAX_RATE,
});

export default function QuoteForm({ mode = 'new', quoteId = null, initial = null, cancelHref = '/quotes', settings = null }) {
  const router = useRouter();
  const supabase = createClient();

  const isEdit = mode === 'edit' && Boolean(quoteId);

  // **The terms a new quote starts with** are the ones in the settings — the
  // owner can change them, and the form picks them up. A revision keeps the
  // terms its quote carries, whatever the settings say.
  const startTerms = settings?.defaultTerms || DEFAULT_TERMS;

  const [companyName, setCompanyName] = useState(initial?.company_name || '');
  const [address, setAddress] = useState(initial?.company_address || '');
  const [gst, setGst] = useState(initial?.company_gst || '');
  const [quoteDate, setQuoteDate] = useState(initial?.quote_date || new Date().toISOString().slice(0, 10));
  const [lines, setLines] = useState(
    initial?.lines?.length ? initial.lines.map(line => ({ ...emptyLine(), ...line })) : [emptyLine()],
  );
  const [terms, setTerms] = useState(initial?.terms ?? startTerms);
  const [notes, setNotes] = useState(initial?.notes || '');

  // The date the quote itself carries — shown on a revision, so the owner can
  // see what the first version was dated.
  const originalDate = initial?.original_date
    ? new Date(`${String(initial.original_date).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric',
    })
    : '';

  // **The discount.** Where it sits — on each line or on the bill — and how it
  // is written, as a percentage or as a value.
  const [discountMode, setDiscountMode] = useState(
    DISCOUNT_MODES.includes(initial?.discount_mode) ? initial.discount_mode : 'none',
  );
  const [discountType, setDiscountType] = useState(
    DISCOUNT_TYPES.includes(initial?.discount_type) ? initial.discount_type : 'percent',
  );
  const [discountValue, setDiscountValue] = useState(initial?.discount_value ?? '');

  const [suggestions, setSuggestions] = useState([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [filledFrom, setFilledFrom] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // **The GST number, read as it is typed.** The rules live in one place —
  // `lib/gstin.js` — so the form and the route that saves a quote cannot
  // disagree about whether a number is right.
  const gstRead = useMemo(() => readGstin(gst), [gst]);

  // **Whether the GST register can be asked.** Without a key there is no
  // automatic pull, and the form says so rather than offering a button that
  // does nothing.
  const [registerOn, setRegisterOn] = useState(false);
  const [looking, setLooking] = useState(false);
  const [pulled, setPulled] = useState(null);
  const [copied, setCopied] = useState(false);

  // **What is said under the GST box, and in what colour.** A number still
  // being typed is not an error — it is a number on its way. A number of the
  // right length that fails the check *is* an error.
  const gstNote = useMemo(() => {
    if (!gstRead.gstin) {
      return {
        tone: 'muted',
        text: `Fifteen characters. The last one is a check digit, so a wrong character anywhere changes it.`,
      };
    }
    if (!gstRead.ok) {
      return {
        tone: gstRead.gstin.length === GSTIN_LENGTH ? 'bad' : 'muted',
        text: gstRead.reason,
      };
    }
    // **A number of another kind** — a TAN, a UIN, a non-resident's — is let
    // through, and says so, because the check digit cannot be tested on it.
    if (gstRead.note) return { tone: 'warn', text: gstRead.note };
    return {
      tone: 'good',
      text: `${gstRead.stateName} · PAN ${gstRead.pan} · ${gstRead.holderName}`,
    };
  }, [gstRead]);

  // **Is the register there?** Asked once, when the form opens. It is a
  // question with no GST number in it, so it costs nothing and reaches
  // nobody's credits.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const res = await fetch('/api/quotes/gst', {
          headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {}
        });
        const d = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) setRegisterOn(Boolean(d.configured));
      } catch {
        // No answer means no automatic lookup. The portal link still works.
      }
    })();
    return () => { cancelled = true; };
  }, [supabase]);

  const suggestBox = useRef(null);

  // The companies we have quoted before, while the name is being typed. On a
  // revision the company is not being chosen — it is already decided.
  useEffect(() => {
    if (isEdit) return undefined;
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
  }, [companyName, supabase, isEdit]);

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
    // The discount belongs to the line only when the quote's discount is on
    // each item; on the bill, no line carries one.
    discount_type: discountMode === 'item' ? line.discount_type : null,
    discount_value: discountMode === 'item' ? line.discount_value : null,
    tax_rate: Number(line.tax_rate) || DEFAULT_TAX_RATE,
  })), [lines, discountMode]);

  const totals = useMemo(() => quoteTotals(
    pricedLines,
    DEFAULT_TAX_RATE,
    discountMode === 'invoice' ? { type: discountType, value: discountValue } : null,
  ), [pricedLines, discountMode, discountType, discountValue]);

  const discounted = useMemo(() => hasDiscount(pricedLines), [pricedLines]);

  /** The rate before the tax, worked out from the price and the line's rate. */
  const rateBeforeTax = (line) => {
    const mrp = Number(line.mrp);
    if (!Number.isFinite(mrp) || mrp <= 0) return null;
    // A line with a discount is sold at the discounted price, so that is the
    // rate that is billed.
    const price = discountMode === 'item' && line.discount_type
      ? lineDiscountedPrice(line)
      : mrp;
    return price / taxDivisor(Number(line.tax_rate) || DEFAULT_TAX_RATE);
  };

  /** Changing where the discount sits clears what was typed on the lines. */
  const chooseMode = (next) => {
    setDiscountMode(next);
    if (next !== 'item') {
      setLines(prev => prev.map(line => ({ ...line, discount_type: null, discount_value: '' })));
    }
  };

  /**
   * Changing how it is written clears it too — a percentage and a price are
   * not the same number, and carrying one over as the other would be wrong.
   */
  const chooseType = (next) => {
    setDiscountType(next);
    setDiscountValue('');
    setLines(prev => prev.map(line => ({ ...line, discount_type: null, discount_value: '' })));
  };

  const pickCompany = (company) => {
    setCompanyName(company.name || '');
    if (company.address) setAddress(company.address);
    if (company.gst) setGst(company.gst);
    setFilledFrom(company.name || '');
    setSuggestOpen(false);
  };

  /**
   * Pull the company's details from the GST register.
   *
   * **The address in the box is replaced** — the registered address is the
   * one on file with the tax department, and it is the one a quote has to use.
   * The company name is filled in only if it is empty: a name somebody typed
   * is theirs to keep.
   *
   * **Nothing is changed if the lookup fails.** The form says what happened
   * and leaves the boxes exactly as they were.
   */
  const pullFromRegister = async () => {
    if (!gstRead.ok) return;
    setLooking(true);
    setPulled(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/quotes/gst?gstin=${encodeURIComponent(gstRead.gstin)}`, {
        headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {}
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'The GST number could not be looked up.');
      setPulled(d);
      if (d.ok) {
        if (d.address) setAddress(d.address);
        if (d.legalName && !companyName.trim()) setCompanyName(d.legalName);
      }
    } catch (err) {
      setPulled({ ok: false, reason: err.message });
    } finally {
      setLooking(false);
    }
  };

  /** Copy the number, so it can be pasted into the GST portal. */
  const copyGstin = async () => {
    try {
      await navigator.clipboard.writeText(gstRead.gstin);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  const save = async () => {
    setError('');
    if (!isEdit && !companyName.trim()) {
      setError('Who is the quote for? A company name is needed.');
      return;
    }
    // **A GST number that is not written correctly is not saved.** A quote
    // goes out to a customer with it on, and a wrong number on a tax invoice
    // is worse than a quote that asks for the number again.
    if (gstRead.gstin && !gstRead.ok) {
      setError(`The GST number needs a look — ${gstRead.reason}`);
      return;
    }
    const usable = pricedLines.filter(line => line.description.trim());
    if (!usable.length) {
      setError('There is nothing on the quote yet — add at least one line with a description.');
      return;
    }
    if (discountMode === 'invoice' && (discountValue === '' || Number(discountValue) <= 0)) {
      setError('The discount needs an amount, or a percentage of more than zero.');
      return;
    }

    setSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      // A revision does not send the company name — it is locked to the quote
      // being revised, and the server keeps the master's.
      const body = {
        company_name: companyName.trim(),
        company_address: address,
        company_gst: gst,
        quote_date: quoteDate,
        discount_mode: discountMode,
        discount_type: discountType,
        discount_value: discountMode === 'invoice' ? discountValue : null,
        lines: usable,
        terms,
        notes,
      };
      const res = await fetch(isEdit ? `/api/quotes/${quoteId}/version` : '/api/quotes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session ? { 'Authorization': `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'The quote could not be saved.');
      router.push(`/quotes/${d.quote.id}`);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  const perItem = discountMode === 'item';
  const onTheBill = discountMode === 'invoice';

  return (
    <div className="space-y-8">
      {error ? <div className="note text-bad">{error}</div> : null}

      {/* Who it is for */}
      <div className="panel">
        <div className="panel-body border-b border-rule-soft">
          <h2 className="panel-title">Who it is for</h2>
          <p className="text-sm text-ink-muted mt-1.5">
            {isEdit
              ? 'The company stays the same on a revision — the address, the GST number, the date and the lines are the things that change.'
              : 'Start typing the company — the ones we have quoted before are offered, and choosing one fills in the rest.'}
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
              onFocus={() => !isEdit && setSuggestOpen(true)}
              className={`field ${isEdit ? 'bg-page text-ink-muted' : ''}`}
              placeholder="Guidehouse India Pvt Ltd"
              autoComplete="off"
              readOnly={isEdit}
              aria-label="Company name"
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
                  onChange={(e) => { setGst(normaliseGstin(e.target.value)); setPulled(null); }}
                  className={`field ${gstRead.gstin && gstRead.gstin.length === GSTIN_LENGTH && !gstRead.ok ? 'border-bad' : ''}`}
                  placeholder="32AACCR7900F1ZR"
                  aria-describedby="gst-note"
                />

                {/* **What the number says.** A correct one names its state, its
                    PAN and whether it belongs to a company or a person — which
                    is the sort of thing that is easy to get wrong when a
                    number is copied out of an old invoice. */}
                <p
                  id="gst-note"
                  className={`text-xs mt-1.5 ${
                    gstNote.tone === 'good' ? 'text-good'
                      : gstNote.tone === 'bad' ? 'text-bad'
                        : gstNote.tone === 'warn' ? 'text-warn'
                          : 'text-ink-muted'
                  }`}
                >
                  {gstNote.text}
                </p>

                {gstRead.ok ? (
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                    {registerOn ? (
                      <button
                        type="button"
                        onClick={pullFromRegister}
                        disabled={looking}
                        className="btn-secondary text-xs px-3 py-1.5"
                      >
                        {looking ? 'Looking…' : 'Pull the details from the GST register'}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={copyGstin}
                      className="text-xs text-ink-muted underline underline-offset-2 hover:text-ink"
                    >
                      {copied ? 'Copied ✓' : 'Copy the number'}
                    </button>
                    <a
                      href={GST_PORTAL_SEARCH}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-ink-muted underline underline-offset-2 hover:text-ink"
                    >
                      Look it up on the GST portal
                    </a>
                  </div>
                ) : null}

                {/* **What came back.** The address has been put in the box; the
                    line says where it came from, so nobody has to guess. */}
                {pulled ? (
                  pulled.ok ? (
                    <p className="text-xs text-good mt-2">
                      ✓ {pulled.source === 'our_records' ? 'Found on our own records' : 'From the GST register'}
                      {pulled.legalName ? ` — ${pulled.legalName}` : ''}
                      {pulled.address ? '. The address below is the registered one.' : ''}
                    </p>
                  ) : (
                    <p className="text-xs text-warn mt-2">{pulled.reason}</p>
                  )
                ) : null}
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
                {isEdit ? (
                  <p className="text-xs text-ink-muted mt-1.5">
                    The day this version goes out. It was dated {originalDate}.
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* The lines */}
      <div className="panel">
        <div className="panel-body border-b border-rule-soft flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-[14rem]">
            <h2 className="panel-title">What is on it</h2>
            <p className="text-sm text-ink-muted mt-1.5">
              Type the MRP — what the customer pays, tax included — and the tax type of the product.
              The rate before the tax is worked out for you.
            </p>
          </div>

          {/* The discount, on the same line as the button — on each item, or
              on the whole bill, written as a percentage or as an amount. */}
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-[11rem]">
              <label className="field-label" htmlFor="discount-mode">Discount</label>
              <select
                id="discount-mode"
                value={discountMode}
                onChange={(e) => chooseMode(e.target.value)}
                className="field"
                aria-label="Where the discount applies"
              >
                <option value="none">No discount</option>
                <option value="item">On each item</option>
                <option value="invoice">On the total bill</option>
              </select>
            </div>

            {discountMode !== 'none' ? (
              <div className="w-[10rem]">
                <label className="field-label" htmlFor="discount-type">How is it written</label>
                <select
                  id="discount-type"
                  value={discountType}
                  onChange={(e) => chooseType(e.target.value)}
                  className="field"
                  aria-label="How the discount is written"
                >
                  <option value="percent">As a percentage</option>
                  <option value="value">As an amount</option>
                </select>
              </div>
            ) : null}

            {onTheBill ? (
              <div className="w-[9.5rem]">
                <label className="field-label" htmlFor="discount-value">
                  {discountType === 'percent' ? 'Percentage off the bill' : 'Amount off the bill'}
                </label>
                <input
                  id="discount-value"
                  type="number"
                  min="0"
                  step="any"
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                  className="field tnum"
                  placeholder={discountType === 'percent' ? '10' : '1000'}
                  aria-label="The discount on the bill"
                />
              </div>
            ) : null}
          </div>
        </div>

        <div className="panel-body">
          {/* What the discount does, said in a line under the controls. */}
          {onTheBill ? (
            <p className="text-xs text-ink-muted mb-3">
              {discountType === 'percent'
                ? `A percentage is worked out on the before-tax amount (${money(totals.subtotal)}), and comes off the bill after the tax — so the GST is charged on the full value.`
                : `The amount comes off the bill after the tax — so the GST is charged on the full value.`}
              {totals.discount > 0 ? (
                <> {' '}{money(totals.discount)} off the bill. The customer pays{' '}
                  <span className="font-medium">{money(totals.total)}</span>.</>
              ) : null}
            </p>
          ) : null}

          {perItem ? (
            <p className="text-xs text-ink-muted mb-3">
              {discountType === 'percent'
                ? 'Type the percentage off on each line, below. The tax is charged on what the item is sold at.'
                : 'Type the price each item is being sold at, below. The tax is charged on what the item is sold at.'}
            </p>
          ) : null}

          <div className="overflow-x-auto -mx-6 px-6">
            <table className="w-full table-fixed min-w-[760px]">
              <thead>
                <tr>
                  <th className="table-head w-[3%]">#</th>
                  <th className="table-head">Description</th>
                  <th className="table-head w-[8%]">Quantity</th>
                  <th className="table-head w-[9%]">Unit</th>
                  <th className="table-head w-[11%]">MRP (incl. tax)</th>
                  <th className="table-head w-[8%]">Tax</th>
                  <th className="table-head w-[12%]">Rate (before GST)</th>
                  {perItem ? (
                    <th className="table-head w-[12%]">
                      {discountType === 'percent' ? 'Discount %' : 'Discounted price'}
                    </th>
                  ) : null}
                  <th className="table-head w-[8%]" />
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
                        aria-label={`Description for line ${index + 1}`}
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
                        aria-label={`Quantity for line ${index + 1}`}
                      />
                    </td>
                    <td className="table-cell !px-2 align-top">
                      <select
                        value={line.unit}
                        onChange={(e) => setLine(index, { unit: e.target.value })}
                        className="field !px-2"
                        aria-label={`Unit for line ${index + 1}`}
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
                        aria-label={`MRP for line ${index + 1}`}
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
                      {/* Worked out from the price and the tax type — not
                          typed, because there is only one right answer. */}
                      <div className="field bg-page text-ink-muted tnum flex items-center !px-2" aria-label={`Rate before GST for line ${index + 1}`}>
                        {rateBeforeTax(line) === null ? '—' : money(rateBeforeTax(line))}
                      </div>
                    </td>
                    {perItem ? (
                      <td className="table-cell !px-2 align-top">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={line.discount_value ?? ''}
                          onChange={(e) => setLine(index, {
                            discount_type: discountType,
                            discount_value: e.target.value,
                          })}
                          className="field tnum !px-2"
                          placeholder={discountType === 'percent' ? '10' : 'No discount'}
                          aria-label={`Discount for line ${index + 1}`}
                        />
                        {discountType === 'percent' && Number(line.discount_value) > 0 ? (
                          <p className="text-xs text-ink-muted mt-1">
                            Sells at {money(lineDiscountedPrice(line))}
                          </p>
                        ) : null}
                      </td>
                    ) : null}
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

              {/* The next line goes on here — the button sits under the last
                  line, so a quote can be built in sequence without reaching
                  back up to the panel's head. */}
              <tfoot>
                <tr>
                  <td className="py-2.5" />
                  <td className="py-2.5 !pl-2">
                    <button
                      type="button"
                      onClick={addLine}
                      className="inline-flex items-center justify-center w-7 h-7 rounded-full border border-rule text-ink-muted hover:text-accent hover:border-accent transition-colors"
                      aria-label="Add a line"
                      title="Add a line"
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        className="w-3.5 h-3.5"
                      >
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                    </button>
                  </td>
                  <td className="py-2.5" />
                  <td className="py-2.5" />
                  <td className="py-2.5" />
                  <td className="py-2.5" />
                  <td className="py-2.5" />
                  {perItem ? <td className="py-2.5" /> : null}
                  <td className="py-2.5" />
                </tr>
              </tfoot>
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
                {totals.discount > 0 ? (
                  <div className="flex justify-between py-2">
                    <dt className="text-ink-muted">
                      Discount{discountType === 'percent' && onTheBill ? ` (${discountType === 'percent' ? discountValue : ''}%)` : ''}
                    </dt>
                    <dd className="tnum">− {money(totals.discount)}</dd>
                  </div>
                ) : null}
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
              {onTheBill ? (
                <p className="text-sm text-ink-muted">
                  The discount is on the bill, so it prints as a line under the tax — and the total is
                  rounded off to the nearest rupee.
                </p>
              ) : perItem ? (
                <p className="text-sm text-ink-muted">
                  The discount is on each item, so the Discounted Rate column appears on the document.
                </p>
              ) : (
                <p className="text-sm text-ink-muted">
                  {discounted
                    ? 'This quote carries a discount, so the Discounted Rate column will appear on it.'
                    : 'No discount on this quote, so the Discounted Rate column will not appear on it.'}
                </p>
              )}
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

      {/* The saving */}
      <div className="panel">
        <div className="panel-body flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-ink-muted max-w-prose">
            {isEdit
              ? 'Saving writes a new version of this quote. The number it carries is the one it was raised with, with the revision after it.'
              : 'Saving takes the next number from the book and writes the quote down. The number it carries cannot be used again.'}
          </p>
          <div className="flex items-center gap-3">
            <Link href={cancelHref} className="btn-quiet">Cancel</Link>
            <button type="button" onClick={save} disabled={saving} className="btn-primary">
              {saving ? 'Saving…' : (isEdit ? 'Save the revision' : 'Save the quote')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
