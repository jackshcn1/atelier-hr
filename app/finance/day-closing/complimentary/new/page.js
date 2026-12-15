'use client';

/**
 * app/finance/day-closing/complimentary/new/page.js — register an owner bill.
 *
 * **A bill the owner gives away closes under Cash in Petpooja.** The system
 * says cash came in and the drawer never had it, so the day looks short by
 * exactly that amount. This is where that is written down — bill by bill, so
 * the day&apos;s total is the sum of the bills and not a number somebody
 * remembered.
 *
 * The signed copy goes into the restaurant&apos;s own Drive, in a folder of
 * its own, named after the bill — so the folder reads as the register does.
 */
import { useState } from 'react';
import Link from 'next/link';

export default function OwnerComplimentaryNewPage() {
  const [billNo, setBillNo] = useState('');
  const [billDate, setBillDate] = useState(new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event) {
    event.preventDefault();
    setMessage('');

    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setMessage('Give an amount above zero.');
      return;
    }

    const body = new FormData();
    body.append('bill_no', billNo.trim());
    body.append('bill_date', billDate);
    body.append('amount', String(value));
    if (note.trim()) body.append('note', note.trim());
    if (file) body.append('file', file);

    try {
      setBusy(true);
      const res = await fetch('/api/finance/day-closing/complimentary', { method: 'POST', body });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || payload.success === false) {
        setMessage(payload.error || 'Could not register the bill.');
        return;
      }
      setMessage('The bill is registered. It comes off the day’s difference — and the difference is still shown.');
      setBillNo('');
      setAmount('');
      setNote('');
      setFile(null);
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-2xl mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/finance/day-closing/complimentary" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Owner complimentary bills
          </Link>
          <span className="text-ink-muted text-sm">Finance / Day Closing / Add a bill</span>
        </div>

        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Register a bill</h1>
          <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
            A bill of the owner&apos;s own, given away.
          </p>
          <p className="text-sm text-ink-soft mt-2">
            It closes under Cash in Petpooja, so the system says cash came in and the drawer never
            had it. Registering it here says so plainly — and the day&apos;s difference is still shown
            beside it.
          </p>
        </div>

        <div className="panel bg-white border border-rule rounded-card shadow-sm p-6 lg:p-8">
          <div className="panel-body">
            <form onSubmit={save} className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="field">
                  <label className="field-label block text-sm font-medium mb-2">Bill number</label>
                  <input
                    type="text"
                    value={billNo}
                    onChange={e => setBillNo(e.target.value)}
                    placeholder="The number on the bill"
                    required
                    className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                  />
                </div>
                <div className="field">
                  <label className="field-label block text-sm font-medium mb-2">Day</label>
                  <input
                    type="date"
                    value={billDate}
                    onChange={e => setBillDate(e.target.value)}
                    required
                    className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                  />
                  <p className="text-xs text-ink-soft mt-1.5">
                    The day the bill belongs to. The day&apos;s total is the sum of the bills dated on it.
                  </p>
                </div>
                <div className="field">
                  <label className="field-label block text-sm font-medium mb-2">Amount (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={amount}
                    onChange={e => setAmount(e.target.value)}
                    placeholder="0.00"
                    required
                    className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                  />
                </div>
                <div className="field">
                  <label className="field-label block text-sm font-medium mb-2">Note</label>
                  <input
                    type="text"
                    value={note}
                    onChange={e => setNote(e.target.value)}
                    placeholder="Anything worth remembering"
                    className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="field">
                <label className="field-label block text-sm font-medium mb-2">The signed copy</label>
                <input
                  type="file"
                  accept="application/pdf,image/jpeg,image/png"
                  onChange={e => setFile(e.target.files?.[0] || null)}
                  className="w-full text-sm text-ink-soft file:mr-3 file:px-4 file:py-2 file:rounded-control file:border file:border-rule file:bg-white file:text-sm file:text-ink"
                />
                <p className="text-xs text-ink-soft mt-1.5">
                  {file
                    ? `Attached — ${file.name}`
                    : 'A PDF or a photograph of the signed bill. It goes into the restaurant’s Drive folder, named after the bill.'}
                </p>
              </div>

              <div className="flex gap-4 pt-2">
                <button type="submit" disabled={busy} className="btn-primary px-6 py-3 disabled:opacity-50">
                  {busy ? 'Saving…' : 'Register the bill'}
                </button>
              </div>

              {message && <p className="text-sm text-ink-soft">{message}</p>}
            </form>
          </div>
        </div>
      </div>
    </main>
  );
}
