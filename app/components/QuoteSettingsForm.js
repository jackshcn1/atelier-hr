'use client';

/**
 * app/components/QuoteSettingsForm.js — our own details, as the proforma
 * carries them.
 *
 * The billing address, the bank details, the default terms and the contact
 * details on the letterhead: what every quote prints, and the owner's to
 * change. It is written to one row of `quote_settings`, and the document, the
 * form and the route that raises a quote all read it from there.
 *
 * The address is a **list of lines**, so the seller block on the sheet breaks
 * the way it is written here — one line per line, and the last line is the
 * one that sits on the sheet's line.
 */

import { useEffect, useState } from 'react';
import { createClient } from '../../lib/supabaseClient';
import { DEFAULT_QUOTE_SETTINGS } from '../../lib/quoteSettings.js';

const blank = () => ({
  sellerName: '',
  bandName: '',
  address: [''],
  gstin: '',
  bankName: '',
  bankAccount: '',
  bankIfsc: '',
  contactEmail: '',
  contactPhone: '',
  contactAddress: '',
  defaultTerms: '',
});

export default function QuoteSettingsForm() {
  const supabase = createClient();

  const [form, setForm] = useState(blank());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Read them.
  useEffect(() => {
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const res = await fetch('/api/quote-settings', {
          headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {},
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || 'The settings could not be read.');
        const s = { ...DEFAULT_QUOTE_SETTINGS, ...(d.settings || {}) };
        setForm({ ...blank(), ...s, address: s.address?.length ? s.address : [''] });
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  // The address is a list of lines — one box per line of the seller block.
  const setAddressLine = (index, value) => setForm(f => {
    const address = [...f.address];
    address[index] = value;
    return { ...f, address };
  });
  const addAddressLine = () => setForm(f => ({ ...f, address: [...f.address, ''] }));
  const removeAddressLine = (index) => setForm(f => ({
    ...f,
    address: f.address.filter((_, i) => i !== index),
  }));

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/quote-settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(session ? { 'Authorization': `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          settings: {
            ...form,
            address: form.address.map(line => line.trim()).filter(Boolean),
          },
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'The settings could not be saved.');
      setMessage('✓ Saved. Every new quote will carry these.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="note">Reading the settings…</div>;

  return (
    <form onSubmit={save}>
      {error ? <div className="note text-bad mb-4">{error}</div> : null}

      {/* The billing address. */}
      <section className="panel panel-body mb-5">
        <h3 className="panel-title mb-1">The billing address</h3>
        <p className="text-sm text-ink-muted mb-4">
          The seller block on the sheet — the name we bill under, the address,
          and the GSTIN the customer quotes us back.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="field-label">Name on the invoice
            <input type="text" value={form.sellerName} onChange={set('sellerName')} className="field" />
          </label>
          <label className="field-label">GSTIN
            <input type="text" value={form.gstin} onChange={set('gstin')} className="field" />
          </label>
        </div>

        <div className="mt-4">
          <span className="field-label">The address — one line per line</span>
          <div className="space-y-2">
            {form.address.map((line, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  type="text"
                  value={line}
                  onChange={(e) => setAddressLine(i, e.target.value)}
                  placeholder="Ground Floor, Koluthara Towers,"
                  className="field flex-1"
                />
                {form.address.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => removeAddressLine(i)}
                    className="btn-quiet text-xs shrink-0"
                    title="Take this line away"
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          <button type="button" onClick={addAddressLine} className="btn-secondary text-xs mt-3">
            + Add a line
          </button>
        </div>

        <label className="field-label mt-4 block">The name on the gold band
          <input type="text" value={form.bandName} onChange={set('bandName')} className="field" />
        </label>
      </section>

      {/* The bank. */}
      <section className="panel panel-body mb-5">
        <h3 className="panel-title mb-1">The bank details</h3>
        <p className="text-sm text-ink-muted mb-4">
          Where the customer is told to pay.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="field-label">Bank name
            <input type="text" value={form.bankName} onChange={set('bankName')} className="field" />
          </label>
          <label className="field-label">Account number
            <input type="text" value={form.bankAccount} onChange={set('bankAccount')} className="field" />
          </label>
          <label className="field-label">Branch &amp; IFSC
            <input type="text" value={form.bankIfsc} onChange={set('bankIfsc')} className="field" />
          </label>
        </div>
      </section>

      {/* The terms. */}
      <section className="panel panel-body mb-5">
        <h3 className="panel-title mb-1">The default terms and conditions</h3>
        <p className="text-sm text-ink-muted mb-4">
          The terms a new quote starts with. One per line.
        </p>
        <textarea
          value={form.defaultTerms}
          onChange={set('defaultTerms')}
          rows={4}
          className="field"
        />
      </section>

      {/* The contact details on the foot. */}
      <section className="panel panel-body mb-5">
        <h3 className="panel-title mb-1">The contact details on the foot</h3>
        <p className="text-sm text-ink-muted mb-4">
          The email, the number and the short address that sit above the gold
          band on every sheet.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="field-label">Email
            <input type="email" value={form.contactEmail} onChange={set('contactEmail')} className="field" />
          </label>
          <label className="field-label">Contact number
            <input type="text" value={form.contactPhone} onChange={set('contactPhone')} className="field" />
          </label>
          <label className="field-label">Address
            <input type="text" value={form.contactAddress} onChange={set('contactAddress')} className="field" />
          </label>
        </div>
      </section>

      <div className="flex items-center gap-3">
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save the settings'}
        </button>
        {message ? <span className="text-good text-xs">{message}</span> : null}
      </div>
    </form>
  );
}
