'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { createClient } from '../../../lib/supabaseClient';
import { money } from '../../../lib/quotes.js';
import QuoteDocument from '../../components/QuoteDocument.js';

// One quote.
//
// The page is the document: it prints as it stands, with the toolbar and the
// navigation taken out. The button says "Print / Save as PDF" because that is
// what happens — the browser's print dialog, and "Save as PDF" as the
// destination.
//
// **The browser's own headers and footers are off.** Chrome puts the page's
// URL and the date in the margin unless it is told otherwise, and that has no
// business on a quote a customer is meant to read. `@page { margin: 0 }` is
// what turns it off: with no margin, Chrome has nowhere to put a header and
// greys the option out in the print dialog.

function prettyDate(iso) {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function QuotePage() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const headers = session ? { 'Authorization': `Bearer ${session.access_token}` } : {};
      // The quote and our own details, together — the document prints the
      // billing address, the bank and the contact details from the settings.
      const [res, settingsRes] = await Promise.all([
        fetch(`/api/quotes/${id}`, { headers }),
        fetch('/api/quote-settings', { headers }),
      ]);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'That quote could not be read.');
      const s = await settingsRes.json().catch(() => ({}));
      setSettings(s?.settings || null);
      setData(d);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const quote = data?.quote;
  const lines = data?.lines || [];
  const versions = data?.versions || [];
  const cancelled = quote?.status === 'cancelled';

  const mailto = quote
    ? `mailto:?subject=${encodeURIComponent(`Proforma ${quote.quote_number} — Atelier`)}&body=${encodeURIComponent(
      `Dear Sir/Madam,\n\nPlease find our proforma ${quote.quote_number} for ${quote.company_name}, dated ${quote.quote_date}, for a total of ${money(quote.total)}.\n\nThe proforma is attached.\n\nRegards,\nAtelier`,
    )}`
    : '#';

  /** Cancel the quote, or bring it back. It stays on the book either way. */
  const setStatus = async (status) => {
    setWorking(true);
    setError('');
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/quotes/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(session ? { 'Authorization': `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ status }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'The quote could not be changed.');
      setData(d);
      setConfirming(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setWorking(false);
    }
  };

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24 print:max-w-none print:px-0 print:py-0">
        <div className="no-print">
          <div className="flex items-center gap-3 mb-6">
            <Link href="/quotes" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
              ← Quotes
            </Link>
            <span className="text-ink-muted text-sm">
              {quote ? quote.quote_number : 'Quote'}
            </span>
            {cancelled ? <span className="pill-bad">Cancelled</span> : null}
          </div>

          <div className="page-head">
            <div>
              <h1 className="page-title font-serif text-4xl lg:text-5xl">
                {quote ? quote.quote_number : 'Quote'}
              </h1>
              <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3">
                {quote
                  ? `${quote.company_name} · ${money(quote.total)}`
                  : 'The quote as it will be sent.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {quote && !cancelled ? (
                <Link href={`/quotes/${quote.id}/edit`} className="btn-secondary">
                  Edit
                </Link>
              ) : null}
              <a href={mailto} className="btn-secondary">
                Email it
              </a>
              <button type="button" onClick={() => window.print()} className="btn-primary">
                Print / Save as PDF
              </button>
            </div>
          </div>

          {/* Cancel, or bring it back. */}
          {quote ? (
            <div className="panel mt-8">
              <div className="panel-body flex flex-wrap items-center justify-between gap-4">
                <div className="max-w-prose">
                  <p className="text-sm font-medium text-ink">
                    {cancelled ? 'This quote has been cancelled.' : 'Was this quote entered in error?'}
                  </p>
                  <p className="text-sm text-ink-muted mt-1">
                    {cancelled
                      ? 'It stays on the book with its status showing, and it is left out of the figures. Bring it back if it was cancelled by mistake.'
                      : 'Cancelling keeps the quote on the book with its status showing, and leaves it out of the figures. The number it carries is not used again.'}
                  </p>
                </div>
                {cancelled ? (
                  <button
                    type="button"
                    onClick={() => setStatus('active')}
                    disabled={working}
                    className="btn-secondary"
                  >
                    {working ? 'Working…' : 'Bring it back'}
                  </button>
                ) : confirming ? (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setStatus('cancelled')}
                      disabled={working}
                      className="btn-danger"
                    >
                      {working ? 'Working…' : 'Yes, cancel it'}
                    </button>
                    <button type="button" onClick={() => setConfirming(false)} className="btn-quiet">
                      No, leave it
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirming(true)} className="btn-secondary">
                    Cancel the quote
                  </button>
                )}
              </div>
            </div>
          ) : null}

          {/* The versions of this quote. */}
          {versions.length > 1 ? (
            <div className="panel mt-8">
              <div className="panel-body border-b border-rule-soft">
                <h2 className="panel-title">The versions of this quote</h2>
                <p className="text-sm text-ink-muted mt-1.5">
                  Every edit made a new version. The number it carries keeps the month it was raised in,
                  and the revision goes after the serial.
                </p>
              </div>
              <div className="panel-body overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className="table-head">Number</th>
                      <th className="table-head">Dated</th>
                      <th className="table-head text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {versions.map(v => (
                      <tr key={v.id} className={v.id === quote?.id ? 'bg-page/60' : 'hover:bg-page/60'}>
                        <td className="table-cell">
                          {v.id === quote?.id ? (
                            <span className="font-medium">{v.quote_number}</span>
                          ) : (
                            <Link href={`/quotes/${v.id}`} className="font-medium text-accent hover:underline">
                              {v.quote_number}
                            </Link>
                          )}
                          {v.id === quote?.id ? <span className="pill-quiet ml-2">This one</span> : null}
                        </td>
                        <td className="table-cell text-ink-muted">{prettyDate(v.quote_date)}</td>
                        <td className="table-cell text-right tnum font-medium">{money(v.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>

        {error ? <div className="note mb-8 text-bad">{error}</div> : null}

        {loading ? (
          <div className="note">Reading the quote…</div>
        ) : quote ? (
          <>
            {cancelled ? (
              <div className="no-print note mb-6 text-bad">
                This quote has been cancelled. It is on the book, marked cancelled, and it is not counted in
                the figures.
              </div>
            ) : null}
            <div className="quote-sheet">
              <QuoteDocument quote={quote} lines={lines} settings={settings} />
            </div>
          </>
        ) : null}
      </div>

      <style jsx global>{`
        /* The sheet: one A4 page, on the screen as it will print. */
        .quote-sheet {
          background: #ffffff;
          border: 1px solid rgba(26, 22, 19, 0.12);
          border-radius: 2px;
          box-shadow: 0 1px 2px rgba(26, 22, 19, 0.05), 0 12px 32px rgba(26, 22, 19, 0.06);
          overflow: hidden;
        }

        /* **A4, with no margin on the page.** The rule sits here, at the top
           level and not inside @media print, because that is where the
           browser's print dialog looks for it — this is what makes A4 the
           paper it offers by default. Chrome has nowhere to put a header or
           a footer with no margin, so the browser's own headers and footers
           are off too, and the sheet is the whole page. */
        @page { size: A4; margin: 0; }

        @media print {
          nav, header, aside, .no-print { display: none !important; }
          html, body { margin: 0 !important; padding: 0 !important; }
          body { background: white !important; }
          /* Nothing may add to the height of the sheet, or the printer sends
             the foot onto a second page. */
          main { padding: 0 !important; min-height: 0 !important; }
          .quote-sheet {
            border: 0 !important;
            border-radius: 0 !important;
            box-shadow: none !important;
          }
        }
      `}</style>
    </main>
  );
}
