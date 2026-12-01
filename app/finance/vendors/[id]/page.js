'use client';

/**
 * app/finance/vendors/[id]/page.js — one supplier, in full.
 *
 * What the Suppliers page shows as a line, opened up: who the supplier is,
 * every bill they have sent, every credit note against them, and what is
 * still owed — and what would be left once the credit notes on file are set
 * off.
 *
 * Nothing on this page is made up. If the books say nothing about a field, it
 * is blank.
 *
 * The one number that has to be right is **what is owed**. It is the same
 * figure the "money owed to suppliers" panel and the Bills page carry for
 * this supplier: the invoices that have not been paid, at their full amount.
 * A credit note is money coming back, so it is counted on its own and is
 * never quietly netted off what is owed.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';

const money = (value) => `₹${Number(value || 0).toLocaleString('en-IN')}`;

const dateText = (value) => {
  if (!value) return '—';
  const parsed = new Date(String(value).slice(0, 10) + 'T00:00:00');
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** Where a bill came from, in words a person reads. */
function sourceText(source) {
  if (source === 'sheet') return 'The accountant’s sheet';
  if (source === 'petpooja') return 'Petpooja';
  if (source === 'manual') return 'Typed in by hand';
  return 'An earlier import';
}

export default function SupplierDetailPage({ params }) {
  const id = params?.id;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/finance/vendors/${id}`);
      const json = await res.json();
      if (json.success) {
        setData(json);
        setError('');
      } else {
        setError(json.error || 'Could not load this supplier.');
      }
    } catch (err) {
      setError('Could not load this supplier.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <main className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <p className="text-sm text-ink-muted">Loading the supplier…</p>
        </div>
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <Link href="/finance/vendors" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Back to Suppliers
          </Link>
          <p className="note mt-6">{error || 'That supplier could not be found.'}</p>
        </div>
      </main>
    );
  }

  const { vendor, bills, creditNotes, totals } = data;
  const due = bills.filter((bill) => !bill.paid);
  const settled = bills.filter((bill) => bill.paid);

  const details = [
    ['Supplier name', vendor.name],
    ['GST number', vendor.gst_number],
    ['What they supply', vendor.description],
    ['Contact person', vendor.contact_person],
    ['Phone', vendor.phone],
    ['Email', vendor.email],
    ['Website', vendor.website],
    ['Rating', vendor.rating ? `${vendor.rating} out of 5` : ''],
    ['Defect rate', vendor.defect_rate ? `${vendor.defect_rate}%` : ''],
    ['Delivered on time', vendor.on_time_delivery_rate ? `${vendor.on_time_delivery_rate}%` : ''],
    [
      'Categories supplied',
      Array.isArray(vendor.categories_provided) && vendor.categories_provided.length
        ? vendor.categories_provided.join(', ')
        : '',
    ],
    ['On the list since', dateText(vendor.created_at)],
  ].filter(([, value]) => value);

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/finance/vendors" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Back to Suppliers
          </Link>
          <span className="text-ink-muted text-sm">Finance / Suppliers</span>
        </div>

        <div className="page-head mb-10">
          <h1 className="page-title font-serif">{vendor.name}</h1>
          <p className="page-purpose">
            Everything on file about {vendor.name}, every bill they have sent, and what is still owed to them.
          </p>
          <Link href={`/finance/vendors?edit=${vendor.id}`} className="btn-secondary text-xs px-3 py-2 mt-4 inline-flex items-center gap-1.5">
            Edit these details
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-10">
          <div className="panel p-6">
            <p className="figure-label text-ink-muted">Bills on record</p>
            <p className="figure mt-1">{totals.billCount}</p>
          </div>
          <div className="panel p-6">
            <p className="figure-label text-ink-muted">Still owed</p>
            <p className="figure mt-1">{money(totals.dues)}</p>
            <p className="text-xs text-ink-muted mt-1">
              {totals.unpaidCount} invoice{totals.unpaidCount === 1 ? '' : 's'} not paid
            </p>
          </div>
          <div className="panel p-6">
            <p className="figure-label text-ink-muted">Already paid</p>
            <p className="figure mt-1">{money(totals.paid)}</p>
            <p className="text-xs text-ink-muted mt-1">
              {settled.length} invoice{settled.length === 1 ? '' : 's'} settled
            </p>
          </div>
          <div className="panel p-6">
            <p className="figure-label text-ink-muted">Credit notes on file</p>
            <p className="figure mt-1">{money(totals.credit)}</p>
            <p className="text-xs text-ink-muted mt-1">
              {totals.creditCount} note{totals.creditCount === 1 ? '' : 's'} — goods returned
            </p>
          </div>
        </div>

        {totals.unpaidCount > 0 && (
          <div className="panel mb-10">
            <div className="px-6 pt-6">
              <h2 className="panel-title">Invoices still due</h2>
              <p className="text-sm text-ink-muted mt-1">
                What the restaurant still owes {vendor.name}, invoice by invoice.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="table-head text-left">Date</th>
                    <th className="table-head text-left">Invoice</th>
                    <th className="table-head text-left">For</th>
                    <th className="table-head text-right">Amount</th>
                    <th className="table-head text-left">Invoice file</th>
                  </tr>
                </thead>
                <tbody>
                  {due.map((bill) => (
                    <tr key={bill.id}>
                      <td className="table-cell">{dateText(bill.invoice_date)}</td>
                      <td className="table-cell">{bill.invoice_number || '—'}</td>
                      <td className="table-cell text-ink-muted">{bill.category || bill.description || '—'}</td>
                      <td className="table-cell text-right font-medium">{money(bill.amount)}</td>
                      <td className="table-cell">
                        {bill.invoice_attachment ? (
                          <a
                            href={bill.invoice_attachment}
                            target="_blank"
                            rel="noreferrer"
                            className="text-accent hover:underline"
                          >
                            See the invoice
                          </a>
                        ) : (
                          <span className="text-ink-muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-6 pb-6 pt-2">
              <div className="bg-page border border-rule rounded-card p-5">
                <p className="text-sm font-medium text-ink">Adjustment against the credit notes</p>
                <div className="mt-3 space-y-1.5 text-sm">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-ink-muted">What is owed</span>
                    <span className="font-medium">{money(totals.dues)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-ink-muted">Less the credit notes on file</span>
                    <span className="font-medium">− {money(totals.credit)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-4 border-t border-rule pt-2">
                    <span className="font-medium">Once the returns are set off</span>
                    <span className="font-medium">{money(totals.net)}</span>
                  </div>
                </div>
                <p className="text-xs text-ink-muted mt-3">
                  The amount the books count as owed to suppliers is {money(totals.dues)}. A credit note is
                  money coming back — a claim on the supplier — so it is kept apart rather than quietly
                  reducing what is owed.
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-10">
          <div className="panel lg:col-span-1">
            <div className="px-6 pt-6">
              <h2 className="panel-title">Details on file</h2>
            </div>
            {details.length === 0 ? (
              <div className="px-6 pb-6 pt-3">
                <p className="text-sm text-ink-muted">Nothing has been recorded for this supplier yet.</p>
              </div>
            ) : (
              <dl className="hairline-list px-6 pb-6 pt-3">
                {details.map(([label, value]) => (
                  <div key={label} className="flex items-start justify-between gap-4 py-2.5">
                    <dt className="text-sm text-ink-muted">{label}</dt>
                    <dd className="text-sm text-ink text-right break-words">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>

          <div className="panel lg:col-span-2">
            <div className="px-6 pt-6">
              <h2 className="panel-title">Invoice history</h2>
              <p className="text-sm text-ink-muted mt-1">
                Every bill on record for {vendor.name}, newest first.
              </p>
            </div>
            {bills.length === 0 ? (
              <div className="px-6 pb-6 pt-3">
                <p className="text-sm text-ink-muted">No bills on record for this supplier.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className="table-head text-left">Date</th>
                      <th className="table-head text-left">Invoice</th>
                      <th className="table-head text-right">Amount</th>
                      <th className="table-head text-left">State</th>
                      <th className="table-head text-left">How it was paid</th>
                      <th className="table-head text-left">Came from</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bills.map((bill) => (
                      <tr key={bill.id}>
                        <td className="table-cell">{dateText(bill.invoice_date)}</td>
                        <td className="table-cell">{bill.invoice_number || '—'}</td>
                        <td className="table-cell text-right">{money(bill.amount)}</td>
                        <td className="table-cell">
                          {bill.paid ? (
                            <span className="pill-good">
                              Paid{bill.payment_date ? ` ${dateText(bill.payment_date)}` : ''}
                            </span>
                          ) : (
                            <span className="pill-bad">Due</span>
                          )}
                        </td>
                        <td className="table-cell text-ink-muted">
                          {bill.payment_mode || '—'}
                          {bill.bank_reference && (
                            <span className="block text-xs">Ref {bill.bank_reference}</span>
                          )}
                        </td>
                        <td className="table-cell text-ink-muted">{sourceText(bill.source)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="px-6 pt-6">
            <h2 className="panel-title">Debit note history</h2>
            <p className="text-sm text-ink-muted mt-1">
              Goods sent back to {vendor.name}. Each one is money coming back, so it is set against what is
              owed rather than counted as a bill.
            </p>
          </div>
          {creditNotes.length === 0 ? (
            <div className="px-6 pb-6 pt-3">
              <p className="text-sm text-ink-muted">No debit notes on file for this supplier.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="table-head text-left">Date</th>
                    <th className="table-head text-left">Note</th>
                    <th className="table-head text-left">For</th>
                    <th className="table-head text-right">Credit</th>
                    <th className="table-head text-left">Came from</th>
                  </tr>
                </thead>
                <tbody>
                  {creditNotes.map((note) => (
                    <tr key={note.id}>
                      <td className="table-cell">{dateText(note.date)}</td>
                      <td className="table-cell">{note.invoice_number || '—'}</td>
                      <td className="table-cell text-ink-muted">{note.category || 'Goods returned'}</td>
                      <td className="table-cell text-right font-medium">{money(note.credit)}</td>
                      <td className="table-cell text-ink-muted">{sourceText(note.source)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
