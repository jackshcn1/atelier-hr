'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  amountInWords,
  packVouchers,
  voucherDate,
  voucherRupees,
  VOUCHERS_PER_SHEET,
  VOUCHER_SHEET,
  VOUCHER_TILE,
} from '../../../../../lib/pettyCash.js';

// Several vouchers on one A4 sheet.
//
// **This is the voucher.** The owner kept paper vouchers by hand, and a full
// A4 sheet for a ten-rupee purchase is a waste of paper — so the vouchers are
// printed the **size of a bank cheque** and packed onto the sheet: two across,
// five down, ten to a sheet.
//
// A voucher that does not fit on the sheet is not lost — it goes onto the next
// sheet. The sheets are in the order the entries were written in, so a pile of
// them can be put in order and signed.
//
// **The receipt is not printed.** It stays on file, attached to the entry, and
// is opened from the ledger. The owner said a digital record will do.
//
// The wordmark is written out rather than printed from the logo, because a
// picture that has not loaded yet prints as a blank space, and a voucher is
// not the place to find that out.

// The size of the sheet and of a voucher, taken from the one place they are
// written down.
const sheetStyle = {
  '--sheet-w': `${VOUCHER_SHEET.widthMm}mm`,
  '--sheet-h': `${VOUCHER_SHEET.heightMm}mm`,
  '--sheet-margin': `${VOUCHER_SHEET.marginMm}mm`,
  '--tile-gap': `${VOUCHER_SHEET.gapMm}mm`,
  '--tile-col-gap': `${VOUCHER_SHEET.columnGapMm}mm`,
  '--tile-w': `${VOUCHER_TILE.widthMm}mm`,
  '--tile-h': `${VOUCHER_TILE.heightMm}mm`,
  '--tile-cols': String(VOUCHER_TILE.columns),
};

function VoucherTile({ entry }) {
  const isExpense = entry.type !== 'deposit';
  // **The float is the cash in the drawer.** A cash entry is money put into
  // it — the voucher says so, and does not ask where the money came from,
  // because that is no longer a question the float answers.
  const who = isExpense ? entry.vendor_name || '—' : entry.description || 'Petty cash';
  const what = isExpense ? entry.description : null;

  return (
    <div className="voucher-tile">
      <div className="tile-head">
        <span className="tile-brand">Atelier by Ambrosia</span>
        <span className="tile-number">{entry.voucher_no || '—'}</span>
      </div>

      <div className="tile-main">
        <div className="tile-left">
          <p className="tile-label">{isExpense ? 'Paid to' : 'Cash loaded'}</p>
          <p className="tile-name">{who}</p>
          {what ? <p className="tile-what">{what}</p> : null}
        </div>
        <div className="tile-right">
          <p className="tile-amount">{voucherRupees(entry.amount)}</p>
          <p className="tile-words">{amountInWords(entry.amount)}</p>
        </div>
      </div>

      <div className="tile-foot">
        <span className="tile-date">
          {voucherDate(entry.date)}
          {isExpense && entry.payment_method ? ` · ${entry.payment_method}` : ''}
        </span>
        {/*
            The signatures.

            **An expense carries two** — the person who issued it and the
            person who received it. **A cash entry carries one** — the person
            who took the cash in.
        */}
        <div className={`tile-signs ${isExpense ? '' : 'tile-signs--one'}`}>
          {isExpense && (
            <span className="tile-sign">
              <span className="tile-line" />
              <span className="tile-sign-label">Issued by</span>
            </span>
          )}
          <span className="tile-sign">
            <span className="tile-line" />
            <span className="tile-sign-label">
              {isExpense ? 'Received by' : 'Cash received by'}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}

function BulkVoucherPrint() {
  const params = useSearchParams();
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState('');
  const printed = useRef(false);

  // The entries that were picked, in the order they were written in.
  //
  // The ids are the ledger's own — a UUID, not a number — so they are kept
  // as they are and matched as they are.
  const wanted = useMemo(() => {
    const raw = params.get('ids') || '';
    return raw
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
  }, [params]);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/finance/petty-cash');
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setError(json.error || 'The petty cash ledger could not be read.');
        setEntries([]);
        return;
      }
      const picked = (json.data || []).filter((row) => wanted.includes(String(row.id)));
      setEntries(picked);
    } catch (err) {
      setError(err.message || 'The petty cash ledger could not be read.');
      setEntries([]);
    }
  }, [wanted]);

  useEffect(() => {
    load();
  }, [load]);

  const sheets = useMemo(() => packVouchers(entries || []), [entries]);

  // The print dialog opens by itself, so the owner only has to pick the
  // vouchers and press one button. A browser that will not open it on its own
  // leaves the sheets on the screen with the button there.
  useEffect(() => {
    if (!entries || printed.current) return;
    printed.current = true;
    const timer = setTimeout(() => window.print(), 350);
    return () => clearTimeout(timer);
  }, [entries]);

  return (
    <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812]">
      <div className="no-print max-w-shell mx-auto px-6 py-8">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/finance/invoice-entry/petty" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Petty Cash
          </Link>
          <span className="text-[#8b6f4e] text-sm">Tools / Petty Cash / Vouchers</span>
        </div>

        <div className="flex items-center gap-4 flex-wrap">
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!entries || entries.length === 0}
            className="btn-primary text-sm px-5 py-2.5 disabled:opacity-50"
          >
            Print / Save as PDF
          </button>
          <p className="text-sm text-[#6b635c]">
            {entries === null
              ? 'Reading the entries…'
              : entries.length === 0
                ? 'No voucher was picked.'
                : `${entries.length} voucher(s) on ${sheets.length} sheet(s) — ${VOUCHERS_PER_SHEET} to a sheet, each the size of a cheque.`}
          </p>
        </div>

        {error && <p className="text-sm text-[#8b3a2e] mt-4">{error}</p>}
      </div>

      <div className="print-area">
        {sheets.map((sheet, index) => (
          <div className="voucher-page" key={index} style={sheetStyle}>
            {sheet.map((entry) => (
              <VoucherTile key={entry.id} entry={entry} />
            ))}
            <p className="sheet-number">Sheet {index + 1} of {sheets.length}</p>
          </div>
        ))}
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
          .print-area { gap: 0 !important; padding: 0 !important; }
          .voucher-page {
            border: 0 !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            margin: 0 !important;
            page-break-after: always;
            break-after: page;
          }
          .voucher-page:last-child { page-break-after: auto; break-after: auto; }
        }

        .print-area {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 12mm;
          padding: 0 0 12mm;
        }

        /* The sheet: one A4 page, on the screen as it will print.

           **The size of the sheet and of a voucher comes from
           lib/pettyCash.js** — the page sets them from there, so the layout
           and the arithmetic that says the grid fits on the paper cannot
           drift apart. */
        .voucher-page {
          width: var(--sheet-w);
          min-height: var(--sheet-h);
          box-sizing: border-box;
          padding: var(--sheet-margin);
          background: #ffffff;
          border: 1px solid rgba(26, 22, 19, 0.12);
          border-radius: 2px;
          box-shadow: 0 1px 2px rgba(26, 22, 19, 0.05), 0 12px 32px rgba(26, 22, 19, 0.06);
          display: grid;
          /* Two across, five down — ten to a sheet, each the size of a cheque. */
          grid-template-columns: repeat(var(--tile-cols), var(--tile-w));
          grid-auto-rows: var(--tile-h);
          gap: var(--tile-gap) var(--tile-col-gap);
          align-content: start;
          position: relative;
        }

        .sheet-number {
          position: absolute;
          bottom: 4mm;
          right: 6mm;
          font-size: 8pt;
          color: #6b635c;
        }

        /* One voucher: the size of a bank cheque. */
        .voucher-tile {
          border: 1px solid #d8d2cc;
          border-radius: 1.5mm;
          padding: 2.5mm 3mm 2mm;
          box-sizing: border-box;
          overflow: hidden;
          display: flex;
          flex-direction: column;
          background: #fff;
        }

        .tile-head {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          border-bottom: 0.4mm solid #8b6f4e;
          padding-bottom: 1.2mm;
        }
        .tile-brand {
          font-size: 6pt;
          letter-spacing: 0.16em;
          text-transform: uppercase;
          color: #6b635c;
        }
        .tile-number {
          font-family: Georgia, 'Times New Roman', serif;
          font-size: 9.5pt;
          line-height: 1;
        }

        .tile-main {
          display: flex;
          justify-content: space-between;
          gap: 3mm;
          padding: 2mm 0 1mm;
          flex: 1;
          min-height: 0;
        }
        .tile-left { min-width: 0; }
        .tile-right { text-align: right; flex-shrink: 0; max-width: 42%; }
        .tile-label {
          font-size: 5.5pt;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          color: #6b635c;
          margin: 0;
        }
        .tile-name {
          font-size: 8pt;
          line-height: 1.15;
          margin: 0.4mm 0 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .tile-what {
          font-size: 6.5pt;
          line-height: 1.2;
          color: #6b635c;
          margin: 0.6mm 0 0;
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }
        .tile-amount {
          font-family: Georgia, 'Times New Roman', serif;
          font-size: 11pt;
          line-height: 1.1;
          margin: 0;
          white-space: nowrap;
        }
        .tile-words {
          font-size: 5.5pt;
          font-style: italic;
          line-height: 1.15;
          color: #6b635c;
          margin: 0.6mm 0 0;
        }

        .tile-foot {
          display: flex;
          align-items: flex-end;
          justify-content: space-between;
          gap: 2mm;
          border-top: 0.2mm solid #e6e1db;
          padding-top: 1.4mm;
        }
        .tile-date {
          font-size: 6pt;
          color: #6b635c;
          white-space: nowrap;
          flex: 1;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        /* The signatures: two on an expense, one on a cash entry. */
        .tile-signs { display: flex; gap: 3mm; }
        .tile-sign { width: 26mm; }
        .tile-signs--one .tile-sign { width: 45mm; }
        .tile-line {
          display: block;
          border-top: 0.3mm solid #1e1812;
          height: 4mm;
        }
        .tile-sign-label {
          display: block;
          font-size: 5.5pt;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: #6b635c;
          margin-top: 0.6mm;
        }
      `}</style>
    </main>
  );
}

export default function PettyVouchersPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[#f6f4f2]" />}>
      <BulkVoucherPrint />
    </Suspense>
  );
}
