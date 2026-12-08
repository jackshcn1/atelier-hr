/**
 * app/components/QuoteDocument.js — the proforma, as it is printed.
 *
 * **The letterhead.** The sheet is the owner's own proforma, taken from the
 * PDF he sends out:
 *
 *   - the **Atelier by Ambrosia logo** at the top left,
 *   - a **golden rule** that trails down the left of the sheet, from the logo
 *     down to the foot,
 *   - the **contact details and the gold band** at the bottom, carrying the
 *     firm's name.
 *
 * **It is always one A4 sheet**, however small or big the quote is: the sheet
 * is 210 × 297 mm, the band is pinned to its foot, and the table sits in
 * between. A quote with one line and a quote with twenty lines are printed on
 * the same page.
 *
 * The tables are the owner's too: the seller block and the buyer block side by
 * side, the quote number and the date under them, the lines, the tax at the
 * bottom, the terms and the bank details — all inside one ruled frame.
 *
 * **The Discounted Rate column appears only when the quote has a discount.**
 * A column that is always there is a column that asks for a discount — so a
 * quote without one does not carry it at all.
 *
 * **Every figure lines up under the column it belongs to.** The tax is worked
 * out on the Rate column, the CGST and SGST labels sit under the Quantity
 * column, and the amounts sit under the Amount column — so the numbers a
 * reader is looking at are in a straight line down the page.
 *
 * Every number is printed the way the sheet printed it: rupees, to the paisa.
 */
import {
  addressLines, money, quoteRows, quoteTotals,
} from '../../lib/quotes.js';
import { DEFAULT_QUOTE_SETTINGS } from '../../lib/quoteSettings.js';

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

/**
 * A figure that comes off the total, or that is added to it.
 *
 * The sign is written in front of the amount, so the sheet reads the same way
 * all the way down — a discount and a round-off both say what they do.
 */
const signed = (value) => {
  const n = Number(value) || 0;
  const rupees = Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? '−' : '+'} ₹${rupees}`;
};

/* The three marks the band carries, in the band's own colour. */

const MailIcon = () => (
  <svg viewBox="0 0 24 24" className="w-[4.4mm] h-[4.4mm] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <rect x="2.6" y="5" width="18.8" height="14" rx="1.6" />
    <path d="M3.4 6.6 12 13l8.6-6.4" strokeLinecap="round" />
  </svg>
);

const PhoneIcon = () => (
  <svg viewBox="0 0 24 24" className="w-[4.8mm] h-[4.8mm] shrink-0">
    <circle cx="12" cy="12" r="11.2" fill="currentColor" />
    <path
      d="M7.6 6.2c.6-.4 1.4-.2 1.8.4l1 1.7c.3.5.2 1.1-.3 1.5l-.7.6c.6 1.4 1.9 2.7 3.3 3.3l.6-.7c.4-.5 1-.6 1.5-.3l1.7 1c.6.4.8 1.2.4 1.8l-.6 1c-.4.7-1.3 1-2.1.8-3.4-.8-6.5-3.9-7.3-7.3-.2-.8.1-1.7.8-2.1z"
      fill="#fff"
    />
  </svg>
);

const PinIcon = () => (
  <svg viewBox="0 0 24 24" className="w-[4.4mm] h-[4.4mm] shrink-0">
    <path d="M12 1.8c-3.9 0-7 3.1-7 7 0 5.3 7 13.4 7 13.4s7-8.1 7-13.4c0-3.9-3.1-7-7-7z" fill="currentColor" />
    <circle cx="12" cy="8.8" r="2.6" fill="#fff" />
  </svg>
);

export default function QuoteDocument({ quote, lines, settings }) {
  if (!quote) return null;

  // **Our own details** — the billing address, the bank, the contact details
  // on the band — come from the settings, and fall back to what the owner's
  // own proforma carried if the settings have not been read.
  const ours = { ...DEFAULT_QUOTE_SETTINGS, ...(settings || {}) };

  const { rows, showDiscountColumn, showTaxColumn } = quoteRows(lines);
  const { taxRows } = quoteTotals(lines);

  const terms = String(quote.terms || '').split('\n').filter(Boolean);
  const version = Number(quote.version) || 0;

  // **A discount on the bill** comes off the total, after the tax. It prints
  // as a line of its own under the tax, the way the tax prints.
  const discountAmount = Number(quote.discount_amount) || 0;
  const discountPercent = quote.discount_mode === 'invoice' && quote.discount_type === 'percent'
    ? Number(quote.discount_value)
    : null;

  // **The columns of the lines table.** The description takes what is left,
  // so the table is the same width however many columns it carries. The
  // other columns keep the widths the reference proforma gives them, so
  // "Sl No.", "Quantity" and "ROUND-OFF" sit on one line.
  const descriptionWidth = 100 - (
    10 + 14.5 + 11 + 14.8
    + (showDiscountColumn ? 12 : 0)
    + (showTaxColumn ? 8 : 0)
  );

  // A cell that is empty, but keeps the table's columns in place. The plain
  // one carries no rule, for the rows that sit in the open area.
  const blank = <td className="quote-cell" />;
  const blankPlain = <td className="quote-cell quote-row-plain" />;

  // **The template is the same for every quote.** The space between the lines
  // and the tax belongs to the template, not to the quote: it is the same
  // whether the quote carries one line or twenty, so the tax and the total
  // always land in the same place on the sheet. It gives ground only when
  // the quote is long enough to need it.
  //
  // **LINE_MM is the height of one line of the quote, measured.** The line
  // items carry no rule of their own, so a line is the text and the padding
  // alone: 12.325pt of type at a line-height of 1.45, plus 1.1mm above and
  // below — 6.545mm. (When the lines carried a rule of their own, a line was
  // 6.9mm, and the gap was measured against that. Take the rule away and the
  // line gets shorter, so the gap has to be measured against the line as it
  // is now.) If the type or the padding is ever changed, measure the line
  // again and change this with it — otherwise the tax drifts down the sheet
  // a little further with every line on the quote.
  const TEMPLATE_GAP_MM = 52.5;
  const LINE_MM = 6.545;
  const gapMm = Math.max(0, TEMPLATE_GAP_MM - (rows.length - 4) * LINE_MM);
  const columnCount = 5 + (showDiscountColumn ? 1 : 0) + (showTaxColumn ? 1 : 0);

  return (
    <div className="quote-page">
      {/* The logo, at the top left — the rule starts at its monogram. */}
      <img className="quote-logo" src="/atelier-logo.jpg" alt="Atelier by Ambrosia" />

      {/* The golden rule, trailing down the sheet. */}
      <div className="quote-rule" />

      {/* The title, at the top right. */}
      <h1 className="quote-title">Proforma Invoice</h1>

      <div className="quote-body">
        {/* The seller and the buyer, the quote number and the date — all in
            one ruled frame, the way the sheet had it. */}
        <table className="quote-table quote-table-head">
          <colgroup>
            <col style={{ width: '14.5%' }} />
            <col style={{ width: '35.5%' }} />
            <col style={{ width: '35.5%' }} />
            <col style={{ width: '14.5%' }} />
          </colgroup>
          <tbody>
            {/* The seller's block starts one line lower than the buyer's, so
                the seller's name sits on the same line as the buyer's company
                name — the way the sheet had it. */}
            <tr>
              <td className="quote-cell" colSpan={2}>
                <p className="quote-spacer">&nbsp;</p>
                <p className="quote-name">{ours.sellerName}</p>
                {ours.address.map((line, i) => (
                  <p key={i} className="quote-line">{line}</p>
                ))}
                <p className="quote-line quote-gstin">GSTIN: {ours.gstin}</p>
              </td>
              <td className="quote-cell" colSpan={2}>
                <p className="quote-muted">Buyer (Bill to)</p>
                <p className="quote-name">{quote.company_name}</p>
                {addressLines(quote.company_address).map((line, i) => (
                  <p key={i} className="quote-line">{line}</p>
                ))}
                {quote.company_gst ? <p className="quote-line quote-gstin">GSTIN: {quote.company_gst}</p> : null}
              </td>
            </tr>
            <tr>
              <td className="quote-cell">Quote No.</td>
              <td className="quote-cell" colSpan={3}>
                <span className="quote-strong">{quote.quote_number}</span>
                {version > 0 ? (
                  <span className="quote-muted">
                    {' '}— Revision {version}
                    {quote.revised_at ? `, revised on ${formatQuoteDate(quote.revised_at)}` : ''}
                  </span>
                ) : null}
              </td>
            </tr>
            <tr>
              <td className="quote-cell">Dated</td>
              <td className="quote-cell" colSpan={3}>
                <span className="quote-strong">{formatQuoteDate(quote.quote_date)}</span>
              </td>
            </tr>
          </tbody>
        </table>

        {/* The lines, and the tax under them. */}
        <table className="quote-table quote-table-lines">
          <colgroup>
            <col style={{ width: '10%' }} />
            <col style={{ width: `${descriptionWidth}%` }} />
            <col style={{ width: '14.5%' }} />
            <col style={{ width: '11%' }} />
            {showDiscountColumn ? <col style={{ width: '12%' }} /> : null}
            {showTaxColumn ? <col style={{ width: '8%' }} /> : null}
            <col style={{ width: '14.8%' }} />
          </colgroup>
          <thead>
            <tr>
              <th className="quote-head">Sl No.</th>
              <th className="quote-head">Description of Goods</th>
              <th className="quote-head quote-right">Quantity</th>
              <th className="quote-head quote-right">Rate</th>
              {showDiscountColumn ? <th className="quote-head quote-right">Discounted Rate</th> : null}
              {showTaxColumn ? <th className="quote-head quote-right">GST</th> : null}
              <th className="quote-head quote-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.position ?? row.id}>
                <td className="quote-cell quote-row-plain">{row.position}</td>
                <td className="quote-cell quote-strong quote-row-plain">{row.description}</td>
                <td className="quote-cell quote-right quote-strong quote-row-plain">
                  {Number(row.quantity).toLocaleString('en-IN')} {row.unit}
                </td>
                <td className="quote-cell quote-right quote-row-plain">{amount(row.rate)}</td>
                {showDiscountColumn ? (
                  <td className="quote-cell quote-right quote-row-plain">{amount(row.discountedRate)}</td>
                ) : null}
                {showTaxColumn ? (
                  <td className="quote-cell quote-right quote-row-plain">{row.taxRate}%</td>
                ) : null}
                <td className="quote-cell quote-right quote-strong quote-row-plain">{amount(row.amount)}</td>
              </tr>
            ))}

            {/* The template's own space between the lines and the tax — the
                same on every quote, so the tax and the total always land in
                the same place on the sheet. */}
            {gapMm > 0 ? (
              <tr className="quote-gap">
                {Array.from({ length: columnCount }, (_, c) => (
                  <td key={c} className="quote-cell quote-row-plain" style={{ height: `${gapMm}mm` }} />
                ))}
              </tr>
            ) : null}

            {/* The tax, one set for each rate on the quote, and then the total.
                Each rate's CGST and SGST sit together, the way a GST invoice
                reads them.

                **Each figure sits under the column it belongs to**: the label
                under the Quantity column, the rate under the Rate column, and
                the amount under the Amount column. */}
            {taxRows.flatMap(row => ([
              {
                key: `cgst-${row.rate}`,
                label: 'CGST',
                half: row.rate / 2,
                amount: row.cgst,
              },
              {
                key: `sgst-${row.rate}`,
                label: 'SGST',
                half: row.rate / 2,
                amount: row.sgst,
              },
            ])).map(tax => (
              <tr key={tax.key}>
                {blankPlain}
                {blankPlain}
                <td className="quote-cell quote-right quote-strong quote-label quote-row-plain">{tax.label}</td>
                <td className="quote-cell quote-right quote-row-plain">{tax.half}%</td>
                {showDiscountColumn ? blankPlain : null}
                {showTaxColumn ? blankPlain : null}
                <td className="quote-cell quote-right quote-strong quote-row-plain">{amount(tax.amount)}</td>
              </tr>
            ))}
            {discountAmount > 0 ? (
              <tr>
                {blankPlain}
                {blankPlain}
                <td className="quote-cell quote-right quote-strong quote-label quote-row-plain">DISCOUNT</td>
                <td className="quote-cell quote-right quote-row-plain">
                  {discountPercent ? `${discountPercent}%` : ''}
                </td>
                {showDiscountColumn ? blankPlain : null}
                {showTaxColumn ? blankPlain : null}
                <td className="quote-cell quote-right quote-strong quote-row-plain">{signed(-discountAmount)}</td>
              </tr>
            ) : null}
            {Number(quote.round_off) !== 0 ? (
              <tr>
                {blankPlain}
                {blankPlain}
                <td className="quote-cell quote-right quote-strong quote-label quote-row-plain">ROUND-OFF</td>
                <td className="quote-cell quote-row-plain" />
                {showDiscountColumn ? blankPlain : null}
                {showTaxColumn ? blankPlain : null}
                <td className="quote-cell quote-right quote-strong quote-row-plain">{signed(quote.round_off)}</td>
              </tr>
            ) : null}
            <tr>
              {blank}
              {blank}
              <td className="quote-cell quote-right quote-strong quote-total quote-label">Total</td>
              <td className="quote-cell" />
              {showDiscountColumn ? blank : null}
              {showTaxColumn ? blank : null}
              <td className="quote-cell quote-right quote-strong quote-total">{amount(quote.total)}</td>
            </tr>
          </tbody>
        </table>

        {/* The terms and the bank details — the foot of the frame. */}
        <table className="quote-table quote-table-foot">
          <colgroup>
            <col style={{ width: '50%' }} />
            <col style={{ width: '50%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td className="quote-cell">
                <p className="quote-strong quote-block">Terms and Conditions</p>
                {terms.map((line, i) => (
                  <p key={i} className="quote-line">- {line}</p>
                ))}
              </td>
              <td className="quote-cell">
                <p className="quote-strong quote-block">Company Bank Details</p>
                <p className="quote-line">
                  <span className="quote-bank-label">Bank Name:</span>
                  <span className="quote-strong">{ours.bankName}</span>
                </p>
                <p className="quote-line">
                  <span className="quote-bank-label">Account No.</span>
                  <span className="quote-strong">{ours.bankAccount}</span>
                </p>
                <p className="quote-line">
                  <span className="quote-bank-label">Branch &amp; IFSC:</span>
                  <span className="quote-strong">{ours.bankIfsc}</span>
                </p>
              </td>
            </tr>
            {quote.notes ? (
              <tr>
                <td className="quote-cell" colSpan={2}>
                  <p className="quote-strong quote-block">Note</p>
                  {String(quote.notes).split('\n').filter(Boolean).map((line, i) => (
                    <p key={i} className="quote-line">{line}</p>
                  ))}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {/* The foot: how we can be reached, and the band with our name on it. */}
      <div className="quote-contact">
        <p className="quote-contact-row">
          <MailIcon />
          <span>{ours.contactEmail}</span>
          <PhoneIcon />
          <span>{ours.contactPhone}</span>
        </p>
        <p className="quote-contact-row">
          <PinIcon />
          <span>{ours.contactAddress}</span>
        </p>
      </div>

      {/* The band: the gold strip at the foot of the sheet. It is drawn as one
          path — a flat strip on the left, a curve that rises to a taller
          strip on the right — so the shape is the reference's own shape and
          nothing can paint over it. */}
      <svg
        className="quote-band"
        viewBox="0 0 183.8 22.11"
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
      >
        <path
          fill="#efbd7e"
          d="M0 11.17 L115.06 11.17 C118.43 11.17 124.83 5.39 124.83 0 L183.8 0 L183.8 22.11 L0 22.11 Z"
        />
      </svg>
      <p className="quote-band-name">{ours.bandName}</p>

      <style jsx global>{`
        /* ---------------------------------------------------------------
           The sheet.

           **One A4 page, always** — however small or big the quote is. The
           band is pinned to the foot of it, the logo and the rule to the head,
           and the table sits in between.
           --------------------------------------------------------------- */

        .quote-page {
          position: relative;
          width: 210mm;
          min-height: 297mm;
          background: #ffffff;
          color: #1a1613;
          font-family: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif;
          font-size: 8.5pt;
          line-height: 1.45;
          overflow: hidden;
        }

        /* The logo. The rule begins at its monogram, so the two are one
           line from the top of the sheet. */
        .quote-logo {
          position: absolute;
          left: 13.9mm;
          top: 19.1mm;
          width: 88.4mm;
          height: auto;
        }

        /* The golden rule, trailing down the sheet.
           It is drawn as a **border**, not a background: Chrome leaves
           backgrounds out of the print unless "Background graphics" is
           ticked, and a border always prints.

           **The line is as thick as the logo's own line.** The logo carries a
           vertical stroke through its monogram — eleven columns of the 1920
           the file is wide, which is 0.506mm on the sheet — and the rule
           carries on down from it. The browser paints a border in whole
           pixels, so 0.506mm cannot be asked for exactly; **2px** (0.529mm) is
           the width that matches it, and the rule starts at 21.68mm, which is
           where the logo's stroke starts, so the two join without a step. */
        .quote-rule {
          position: absolute;
          left: 21.68mm;
          top: 19.1mm;
          bottom: 57mm;
          width: 2px;
          box-sizing: border-box;
          border-left: 2px solid #ec8a61;
        }

        /* The title, at the top right, above the frame. */
        .quote-title {
          position: absolute;
          top: 34mm;
          right: 13mm;
          margin: 0;
          font-size: 10.5pt;
          font-weight: 600;
          line-height: 1.2;
        }

        /* The content: the frame of the document, clear of the rule on the
           left and of the page's edge on the right. */
        .quote-body {
          position: relative;
          margin: 0 13mm 0 31.8mm;
          padding: 43mm 0 20mm;
        }

        /* The ruled frame. The tables sit one under the other, so the frame
           reads as one box. */
        .quote-table {
          width: 100%;
          border-collapse: collapse;
          table-layout: fixed;
        }
        .quote-table-head,
        .quote-table-lines,
        .quote-table-foot {
          border: 0.6pt solid #2a2520;
        }
        .quote-cell,
        .quote-head {
          border: 0.6pt solid #2a2520;
          padding: 1.1mm 1.6mm;
          vertical-align: top;
          font-weight: 400;
        }
        .quote-head {
          padding: 1.6mm 1.6mm;
          text-align: left;
        }
        .quote-right {
          text-align: right;
        }
        .quote-strong {
          font-weight: 600;
        }
        .quote-muted {
          color: #7a7168;
        }
        .quote-spacer {
          margin: 0;
          height: 4.6mm;
        }
        .quote-name {
          margin: 0;
          font-weight: 600;
        }
        .quote-line {
          margin: 0;
          line-height: 1.9;
        }
        .quote-gstin {
          padding-top: 1.2mm;
        }
        .quote-block {
          margin: 0 0 1.4mm;
        }
        .quote-label {
          white-space: nowrap;
        }
        /* A row with no rule above it and none below it — the lines of the
           quote sit inside one box, the way a tally quote does. The vertical
           rules carry on down the page. */
        .quote-row-plain {
          border-top: 0;
          border-bottom: 0;
        }
        /* The template's space: an empty band of the table, with the
           vertical rules carrying on through it. */
        .quote-total {
          padding-top: 2mm;
          padding-bottom: 2mm;
          font-size: 9.5pt;
        }
        .quote-bank-label {
          display: inline-block;
          width: 26mm;
        }

        /* The foot: how we can be reached. */
        .quote-contact {
          position: absolute;
          left: 33mm;
          bottom: 36.6mm;
          display: flex;
          flex-direction: column;
          gap: 4.7mm;
          color: #3a342e;
          font-size: 10pt;
          font-weight: 400;
        }
        .quote-contact-row {
          display: flex;
          align-items: center;
          gap: 2.4mm;
          margin: 0;
          line-height: 1.25;
        }
        .quote-contact-row svg {
          color: #efbd7e;
        }

        /* The band: the gold strip at the foot, drawn as one path. */
        .quote-band {
          position: absolute;
          left: 13.2mm;
          bottom: 20mm;
          width: 183.8mm;
          height: 22.11mm;
          display: block;
        }
        .quote-band-name {
          position: absolute;
          left: 13.2mm;
          width: 183.8mm;
          bottom: 22.54mm;
          margin: 0;
          text-align: center;
          color: #ffffff;
          font-size: 9.5pt;
          font-weight: 300;
          letter-spacing: 0.01em;
          line-height: 1.25;
        }
      `}</style>
    </div>
  );
}
