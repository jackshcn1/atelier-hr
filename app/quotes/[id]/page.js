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

export default function QuotePage() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/quotes/${id}`, {
        headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {}
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'That quote could not be read.');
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

  const mailto = quote
    ? `mailto:?subject=${encodeURIComponent(`Proforma ${quote.quote_number} — Atelier`)}&body=${encodeURIComponent(
      `Dear Sir/Madam,\n\nPlease find our proforma ${quote.quote_number} for ${quote.company_name}, dated ${quote.quote_date}, for a total of ${money(quote.total)}.\n\nThe proforma is attached.\n\nRegards,\nAtelier`,
    )}`
    : '#';

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="no-print">
          <div className="flex items-center gap-3 mb-6">
            <Link href="/quotes" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
              ← Quotes
            </Link>
            <span className="text-ink-muted text-sm">
              {quote ? quote.quote_number : 'Quote'}
            </span>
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
              <a href={mailto} className="btn-secondary">
                Email it
              </a>
              <button type="button" onClick={() => window.print()} className="btn-primary">
                Print / Save as PDF
              </button>
            </div>
          </div>
        </div>

        {error ? <div className="note mb-8 text-bad">{error}</div> : null}

        {loading ? (
          <div className="note">Reading the quote…</div>
        ) : quote ? (
          <div className="panel p-6 lg:p-12 print:p-0 print:border-0 print:shadow-none shadow-sm">
            <QuoteDocument quote={quote} lines={lines} />
          </div>
        ) : null}
      </div>

      <style jsx global>{`
        @media print {
          nav, header, aside, .no-print { display: none !important; }
          body { background: white !important; }
          main { padding: 0 !important; }
        }
      `}</style>
    </main>
  );
}
