'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { amountInWords } from '../../../../../../lib/pettyCash.js';

// The petty cash voucher, as it is printed.
//
// **One A4 sheet.** The details of the entry at the head, the receipt itself
// on the sheet when it is a photograph, and the two signatures at the foot.
// The owner kept paper vouchers for this by hand — this is the same thing,
// printed.
//
// The browser's own headers and footers are off when printing
// (`@page { size: A4; margin: 0 }` is at the top level of the stylesheet,
// because that is where the print dialog looks for it), so the sheet is the
// whole page and nothing of the browser's own is printed on it.

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** A date the way a voucher writes it: 11 December 2026. */
function voucherDate(value) {
  if (!value) return '';
  const d = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/** The amount, to the paisa. */
function rupees(value) {
  return `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function PettyVoucherPage() {
  const { id } = useParams();
  const [entry, setEntry] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Whether the receipt is on the sheet yet — the print button waits for it,
  // so the receipt is not left off the printed voucher.
  const [receiptReady, setReceiptReady] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await fetch(`/api/finance/petty-cash/${id}`);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'That entry could not be read.');
      setEntry(d.data);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const isExpense = entry?.type !== 'deposit';
  const isImage = String(entry?.receipt_mime || '').startsWith('image/');
  const hasReceipt = Boolean(entry?.receipt_url);

  return (
    <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812]">
      <div className="max-w-shell mx-auto px-6 py-10">
        <div className="no-print flex items-center gap-3 mb-6">
          <Link href="/finance/invoice-entry/petty" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Petty Cash
          </Link>
          <span className="text-[#8b6f4e] text-sm">Tools / Petty Cash / Voucher</span>
        </div>

        {loading ? (
          <div className="no-print note">Reading the entry…</div>
        ) : error ? (
          <div className="no-print note text-rose-700">{error}</div>
        ) : entry ? (
          <>
            <div className="no-print flex items-center gap-3 mb-8">
              <button
                type="button"
                onClick={() => window.print()}
                disabled={hasReceipt && isImage && !receiptReady}
                className="btn-primary text-sm px-5 py-2.5 disabled:opacity-50"
              >
                {hasReceipt && isImage && !receiptReady ? 'Attaching the receipt…' : 'Print / Save as PDF'}
              </button>
              <p className="text-sm text-[#6b635c]">
                {isExpense
                  ? 'The voucher for what was paid out of the float. The receipt is on the sheet when it is a photograph.'
                  : 'The voucher for the money that was loaded into the float.'}
              </p>
            </div>

            <div className="voucher-sheet">
              <div className="voucher-head">
                <img src="/atelier-logo.jpg" alt="Atelier by Ambrosia" className="voucher-logo" />
                <div className="voucher-heading">
                  <p className="voucher-title">Petty Cash Voucher</p>
                  <p className="voucher-sub">Atelier by Ambrosia</p>
                </div>
                <div className="voucher-stamp">
                  <p className="voucher-stamp-label">Voucher No.</p>
                  <p className="voucher-stamp-value">{entry.voucher_no || '—'}</p>
                </div>
              </div>

              <table className="voucher-table">
                <tbody>
                  <tr>
                    <th>Date</th>
                    <td>{voucherDate(entry.date)}</td>
                    <th>Paid by</th>
                    <td>{entry.payment_method || '—'}</td>
                  </tr>
                  <tr>
                    <th>{isExpense ? 'Paid to' : 'Money came from'}</th>
                    <td>{isExpense ? entry.vendor_name || '—' : entry.payment_method || '—'}</td>
                    <th>Receipt / reference</th>
                    <td>{entry.reference || '—'}</td>
                  </tr>
                  <tr>
                    <th>Amount</th>
                    <td className="voucher-amount">{rupees(entry.amount)}</td>
                    <th>Category</th>
                    <td>{entry.category || '—'}</td>
                  </tr>
                  <tr>
                    <th>What it was for</th>
                    <td colSpan={3}>{entry.description || '—'}</td>
                  </tr>
                </tbody>
              </table>

              <p className="voucher-words">{amountInWords(entry.amount)}</p>

              {hasReceipt && isImage && (
                <div className="voucher-receipt">
                  {/* The receipt itself, on the sheet. */}
                  <img
                    src={`/api/finance/petty-cash/receipt/${entry.id}`}
                    alt="The receipt"
                    className="voucher-receipt-image"
                    onLoad={() => setReceiptReady(true)}
                    onError={() => setReceiptReady(true)}
                  />
                </div>
              )}

              {hasReceipt && !isImage && (
                <p className="voucher-receipt-note">
                  The receipt is on file as a document — open it here to see it.
                </p>
              )}

              <div className="voucher-sign">
                <div className="voucher-sign-box">
                  <div className="voucher-sign-line" />
                  <p className="voucher-sign-label">Cashier</p>
                </div>
                <div className="voucher-sign-box">
                  <div className="voucher-sign-line" />
                  <p className="voucher-sign-label">{isExpense ? 'Received by' : 'Loaded by'}</p>
                </div>
              </div>

              <div className="voucher-foot">
                <p>Atelier by Ambrosia — the petty cash float</p>
                <p>{entry.voucher_no} · {voucherDate(entry.date)}</p>
              </div>
            </div>
          </>
        ) : null}
      </div>

      <style jsx global>{`
        /* **A4, with no margin on the page.** The rule sits here, at the top
           level and not inside @media print, because that is where the
           browser's print dialog looks for it — this is what makes A4 the
           paper it offers by default. */
        @page { size: A4; margin: 0; }

        @media print {
          nav, header, aside, .no-print { display: none !important; }
          html, body { margin: 0 !important; padding: 0 !important; }
          body { background: white !important; }
          main { padding: 0 !important; min-height: 0 !important; }
          .voucher-sheet {
            border: 0 !important;
            border-radius: 0 !important;
            box-shadow: none !important;
          }
        }

        /* The sheet: one A4 page, on the screen as it will print. */
        .voucher-sheet {
          background: #ffffff;
          border: 1px solid rgba(26, 22, 19, 0.12);
          border-radius: 2px;
          box-shadow: 0 1px 2px rgba(26, 22, 19, 0.05), 0 12px 32px rgba(26, 22, 19, 0.06);
          padding: 18mm 16mm 12mm;
          width: 210mm;
          max-width: 100%;
          margin: 0 auto;
          box-sizing: border-box;
        }

        /* The head: the logo, what the sheet is, and the number it carries. */
        .voucher-head {
          display: flex;
          align-items: flex-start;
          gap: 10mm;
          padding-bottom: 8mm;
          border-bottom: 2px solid #8b6f4e;
        }
        .voucher-logo { width: 45mm; height: auto; display: block; }
        .voucher-heading { flex: 1; padding-top: 1mm; }
        .voucher-title {
          font-family: Georgia, 'Times New Roman', serif;
          font-size: 20pt;
          line-height: 1.1;
          margin: 0;
        }
        .voucher-sub {
          font-size: 9pt;
          letter-spacing: 0.14em;
          text-transform: uppercase;
          color: #6b635c;
          margin: 2mm 0 0;
        }
        .voucher-stamp { text-align: right; padding-top: 1mm; }
        .voucher-stamp-label {
          font-size: 8pt;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          color: #6b635c;
          margin: 0;
        }
        .voucher-stamp-value {
          font-family: Georgia, 'Times New Roman', serif;
          font-size: 16pt;
          margin: 1mm 0 0;
        }

        /* The details: the pairs of things, each label over its own value. */
        .voucher-table {
          width: 100%;
          border-collapse: collapse;
          margin-top: 8mm;
          font-size: 10.5pt;
        }
        .voucher-table th {
          text-align: left;
          font-weight: 500;
          color: #6b635c;
          font-size: 8.5pt;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          width: 34mm;
          padding: 3mm 4mm 1mm 0;
          vertical-align: top;
        }
        .voucher-table td {
          padding: 3mm 0 1mm;
          vertical-align: top;
          border-bottom: 1px solid #f0ede9;
        }
        .voucher-amount { font-weight: 600; font-size: 13pt; }

        .voucher-words {
          font-size: 9.5pt;
          color: #6b635c;
          font-style: italic;
          margin: 4mm 0 0;
        }

        /* The receipt: the photograph, on the sheet, as large as it will go. */
        .voucher-receipt { margin-top: 8mm; }
        .voucher-receipt-image {
          display: block;
          max-width: 100%;
          max-height: 105mm;
          object-fit: contain;
          object-position: left top;
          border: 1px solid #f0ede9;
        }
        .voucher-receipt-note {
          font-size: 9.5pt;
          color: #6b635c;
          margin: 8mm 0 0;
        }

        /* The signatures. */
        .voucher-sign {
          display: flex;
          gap: 16mm;
          margin-top: 14mm;
        }
        .voucher-sign-box { flex: 1; }
        .voucher-sign-line { border-top: 1px solid #1e1812; height: 9mm; }
        .voucher-sign-label {
          font-size: 8.5pt;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: #6b635c;
          margin: 2mm 0 0;
        }

        /* The foot: what this sheet is, and which voucher it is. */
        .voucher-foot {
          margin-top: 12mm;
          padding-top: 3mm;
          border-top: 1px solid #f0ede9;
          display: flex;
          justify-content: space-between;
          font-size: 8pt;
          color: #6b635c;
        }
        .voucher-foot p { margin: 0; }
      `}</style>
    </main>
  );
}
