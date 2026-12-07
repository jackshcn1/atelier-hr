'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { createClient } from '../../../../lib/supabaseClient';
import { todayInIST } from '../../../../lib/financePeriod.js';
import QuoteForm from '../../../components/QuoteForm.js';

// Editing a quote.
//
// **An edit makes a new version.** The quote itself does not change: it gains
// a revision, `PI/ATL-054-1/Dec26`, and the master keeps the number it was
// raised with. The company name stays as it was — it says which quote it is,
// not what is on it.
//
// **The date is the revision's own**, and it starts on today: a further
// discounted version may go out days after the first quote. The number keeps
// the month the quote was raised in, whatever day this version is dated.
//
// The form is the very same one a new quote is typed on, with the quote's
// details already filled in.

export default function EditQuotePage() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;
    (async () => {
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
    })();
  }, [id]);

  const quote = data?.quote;
  const lines = data?.lines || [];

  // **Where the discount sits.** A quote saved before the discounts were
  // written this way carries the price on the line itself — so the discount
  // is on the items, and the form has to open that way or the discount would
  // be lost the next time the quote is revised.
  const carriesLineDiscount = lines.some(line => (
    line.discounted !== null && line.discounted !== undefined
    && Math.abs(Number(line.discounted) - Number(line.mrp)) > 0.005
  ));
  const explicitMode = quote?.discount_mode && quote.discount_mode !== 'none'
    ? quote.discount_mode
    : null;
  const discountMode = explicitMode || (carriesLineDiscount ? 'item' : 'none');
  // A discount on a line saved the old way is a price, so it is a value; a
  // quote with no discount at all opens on the percentage, as a new one does.
  const discountType = explicitMode
    ? (quote.discount_type || 'percent')
    : (carriesLineDiscount ? 'value' : 'percent');

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href={quote ? `/quotes/${quote.id}` : '/quotes'} className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Quote
          </Link>
          <span className="text-ink-muted text-sm">
            {quote ? `Revise ${quote.quote_number}` : 'Revise the quote'}
          </span>
        </div>

        <div className="page-head">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">Revise the quote</h1>
            <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3">
              {quote
                ? `Saving writes a new version of ${quote.quote_number}. The number it carries keeps the month it was raised in.`
                : 'Saving writes a new version of the quote.'}
            </p>
          </div>
        </div>

        {error ? <div className="note mb-8 text-bad">{error}</div> : null}

        {loading ? (
          <div className="note">Reading the quote…</div>
        ) : quote ? (
          <QuoteForm
            mode="edit"
            quoteId={quote.id}
            cancelHref={`/quotes/${quote.id}`}
            initial={{
              company_name: quote.company_name,
              company_address: quote.company_address || '',
              company_gst: quote.company_gst || '',
              // **The version goes out today**, unless the owner says otherwise.
              quote_date: todayInIST(),
              original_date: quote.quote_date,
              terms: quote.terms ?? undefined,
              notes: quote.notes || '',
              discount_mode: discountMode,
              discount_type: discountType,
              discount_value: quote.discount_value ?? '',
              lines: lines.map(line => ({
                description: line.description,
                quantity: line.quantity,
                unit: line.unit,
                mrp: line.mrp,
                // A line saved before the discounts were written this way
                // carries the price it is sold at, which is a value discount.
                discount_type: line.discount_type
                  || (line.discounted === null || line.discounted === undefined ? null : 'value'),
                discount_value: line.discount_type === 'percent'
                  ? line.discount_value
                  : (line.discounted ?? ''),
                tax_rate: line.tax_rate,
              })),
            }}
          />
        ) : null}
      </div>
    </main>
  );
}
