/**
 * app/components/QuoteDocument.js — the proforma, as it is printed.
 *
 * The layout is the owner's own sheet, kept as it is: the seller block and
 * the buyer block side by side, the quote number and the date under them, the
 * table, the tax at the bottom, the terms and the bank details.
 *
 * **The Discounted Rate column appears only when the quote has a discount.**
 * A column that is always there is a column that asks for a discount — so a
 * quote without one does not carry it at all.
 *
 * Every number is printed the way the sheet printed it: rupees, to the paisa.
 */
import {
  BANK, SELLER, addressLines, hasDiscount, money,
} from '../../lib/quotes.js';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * A date the way the sheet printed it: December 7, 2026.
 *
 * @param {string|Date} value
 * @returns {string}
 */
export function formatQuoteDate(value) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/**
 * One cell of money, the way the sheet printed it.
 *
 * @param {number} value
 * @returns {string}
 */
const amount = money;

export default function QuoteDocument({ quote, lines }) {
  if (!quote) return null;

  const taxRate = Number(quote.tax_rate) || 0;
  const showDiscountColumn = hasDiscount(lines, taxRate);
  const cgstRate = taxRate / 2;

  const rows = (lines || []).map(line => ({
    ...line,
    // A line with no discount of its own shows its normal rate in the
    // Discounted Rate column — exactly as the owner's own sheet does.
    discountedRate: showDiscountColumn
      ? (line.discounted_rate === null || line.discounted_rate === undefined
        ? line.rate
        : line.discounted_rate)
      : null,
  }));

  const terms = String(quote.terms || '').split('\n').filter(Boolean);

  return (
    <div className="bg-white text-[#1A1613] text-[12px] leading-snug">
      {/* The title */}
      <h1 className="font-serif text-[26px] tracking-tight text-center mb-6">
        Proforma Invoice
      </h1>

      {/* Seller and buyer, side by side */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-4 mb-5">
        <div>
          <p className="font-semibold">{SELLER.name}</p>
          {SELLER.address.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
          <p className="mt-1">GSTIN: {SELLER.gstin}</p>
        </div>
        <div>
          <p className="text-[#7A7168] mb-1">Buyer (Bill to)</p>
          <p className="font-semibold">{quote.company_name}</p>
          {addressLines(quote.company_address).map((line, i) => (
            <p key={i}>{line}</p>
          ))}
          {quote.company_gst ? <p className="mt-1">GSTIN: {quote.company_gst}</p> : null}
        </div>
      </div>

      {/* The number and the date */}
      <div className="flex gap-10 mb-3">
        <p><span className="text-[#7A7168]">Quote No.</span>{' '}
          <span className="font-semibold">{quote.quote_number}</span></p>
        <p><span className="text-[#7A7168]">Dated</span>{' '}
          <span>{formatQuoteDate(quote.quote_date)}</span></p>
      </div>

      {/* The lines */}
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-y border-[#1A1613]">
            <th className="text-left font-semibold py-1.5 pr-2 w-[6%]">Sl No.</th>
            <th className="text-left font-semibold py-1.5 pr-2 w-[34%]">Description of Goods</th>
            <th className="text-left font-semibold py-1.5 pr-2 w-[12%]">Quantity</th>
            <th className="text-right font-semibold py-1.5 pr-2 w-[11%]">Rate</th>
            {showDiscountColumn ? (
              <th className="text-right font-semibold py-1.5 pr-2 w-[12%]">Discounted Rate</th>
            ) : null}
            <th className="text-right font-semibold py-1.5 pr-2 w-[12%]">Rate (incl of tax)</th>
            <th className="text-right font-semibold py-1.5 w-[13%]">Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.position ?? row.id} className="border-b border-[#E2DCD2]">
              <td className="py-1.5 pr-2">{row.position}</td>
              <td className="py-1.5 pr-2">{row.description}</td>
              <td className="py-1.5 pr-2">{Number(row.quantity).toLocaleString('en-IN')} {row.unit}</td>
              <td className="py-1.5 pr-2 text-right tnum">{amount(row.rate)}</td>
              {showDiscountColumn ? (
                <td className="py-1.5 pr-2 text-right tnum">{amount(row.discountedRate)}</td>
              ) : null}
              <td className="py-1.5 pr-2 text-right tnum">{amount(row.rate_incl_tax)}</td>
              <td className="py-1.5 text-right tnum">{amount(row.amount)}</td>
            </tr>
          ))}

          {/* The tax, and then the total */}
          <tr>
            <td className="py-1.5 pr-2" />
            <td className="py-1.5 pr-2 text-right">CGST</td>
            <td className="py-1.5 pr-2 text-right tnum">{cgstRate}%</td>
            {showDiscountColumn ? <td className="py-1.5 pr-2" /> : null}
            <td className="py-1.5 pr-2" />
            <td className="py-1.5 text-right tnum">{amount(quote.cgst)}</td>
          </tr>
          <tr>
            <td className="py-1.5 pr-2" />
            <td className="py-1.5 pr-2 text-right">SGST</td>
            <td className="py-1.5 pr-2 text-right tnum">{cgstRate}%</td>
            {showDiscountColumn ? <td className="py-1.5 pr-2" /> : null}
            <td className="py-1.5 pr-2" />
            <td className="py-1.5 text-right tnum">{amount(quote.sgst)}</td>
          </tr>
          {Number(quote.round_off) !== 0 ? (
            <tr>
              <td className="py-1.5 pr-2" />
              <td className="py-1.5 pr-2 text-right">ROUND-OFF</td>
              <td className="py-1.5 pr-2" />
              {showDiscountColumn ? <td className="py-1.5 pr-2" /> : null}
              <td className="py-1.5 pr-2" />
              <td className="py-1.5 text-right tnum">{amount(quote.round_off)}</td>
            </tr>
          ) : null}
          <tr className="border-t border-[#1A1613]">
            <td className="py-2 pr-2" />
            <td className="py-2 pr-2 text-right font-semibold">Total</td>
            <td className="py-2 pr-2" />
            {showDiscountColumn ? <td className="py-2 pr-2" /> : null}
            <td className="py-2 pr-2" />
            <td className="py-2 text-right font-semibold tnum">{amount(quote.total)}</td>
          </tr>
        </tbody>
      </table>

      {/* The terms and the bank details */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-4 mt-8">
        <div>
          <p className="font-semibold mb-1">Terms and Conditions</p>
          {terms.length ? terms.map((line, i) => (
            <p key={i}>{line}</p>
          )) : null}
        </div>
        <div>
          <p className="font-semibold mb-1">Company Bank Details</p>
          <p>Bank Name: {BANK.name}</p>
          <p>Account No.: {BANK.account}</p>
          <p>Branch &amp; IFSC: {BANK.ifsc}</p>
        </div>
      </div>

      {quote.notes ? (
        <div className="mt-6">
          <p className="font-semibold mb-1">Note</p>
          {String(quote.notes).split('\n').filter(Boolean).map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
