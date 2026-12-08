'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { createClient } from '../../../lib/supabaseClient';
import QuoteForm from '../../components/QuoteForm.js';

// The quote form, for a quote that has not been raised yet.
//
// The form itself lives in `app/components/QuoteForm.js`, because a revision
// is typed on the very same form with the quote's details already filled in.

export default function NewQuotePage() {
  const [nextNumber, setNextNumber] = useState('');
  const [settings, setSettings] = useState(null);

  // The number the next quote will carry — a preview, not a promise. The
  // number itself is taken by the database when the quote is saved. And the
  // terms a new quote starts with, which the owner can change in the settings.
  useEffect(() => {
    (async () => {
      try {
        const supabase = createClient();
        const { data: { session } } = await supabase.auth.getSession();
        const headers = session ? { 'Authorization': `Bearer ${session.access_token}` } : {};
        const [res, settingsRes] = await Promise.all([
          fetch('/api/quotes', { headers }),
          fetch('/api/quote-settings', { headers }),
        ]);
        const d = await res.json().catch(() => ({}));
        if (res.ok) setNextNumber(d.next?.number || '');
        const s = await settingsRes.json().catch(() => ({}));
        if (s?.settings) setSettings(s.settings);
      } catch {
        // A missing preview is not worth stopping for — the number appears
        // when the quote is saved.
      }
    })();
  }, []);

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/tools" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Tools
          </Link>
          <span className="text-ink-muted text-sm">Tools / New Quote</span>
        </div>

        <div className="page-head">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">New quote</h1>
            <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3">
              Type the company, the lines and the prices. The number and the tax are worked out for you.
            </p>
          </div>
          {nextNumber ? (
            <div className="text-right">
              <div className="text-xs uppercase tracking-wide text-ink-muted">The next quote will carry</div>
              <div className="font-serif text-2xl text-ink tnum mt-1">{nextNumber}</div>
            </div>
          ) : null}
        </div>

        <QuoteForm settings={settings} />
      </div>
    </main>
  );
}
