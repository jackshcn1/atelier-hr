/**
 * lib/petpoojaPurchase.js — reading a bill's own item lines.
 *
 * ## The problem
 *
 * Petpooja's purchase list is a list of bills: who sent it, how much, when
 * it is dated, whether it is paid. **It does not say what was in it.**
 *
 * The bill itself does — in its *batch details*, a printable sheet with the
 * goods, the unit, the number, the rate and the amount. That sheet is the
 * only place the lines of a bill exist, and it is what makes two things
 * possible that the bills alone cannot do:
 *
 *   - **which vendor brings which thing** — the thing a vendor is the
 *     supplier of, written down from the bills rather than guessed at
 *   - **what we buy and how much** — the purchase history, against which the
 *     usage can be compared
 *
 * ## How the sheet is read
 *
 * It arrives as a PDF, and the PDF is a printed page: a subset font whose
 * glyphs are numbered, and the text written as those numbers. So the reading
 * is the font's own character map (`lib/pdfText.js`) and then the cell order
 * the sheet prints in.
 *
 * **The sheet is a table, and the table is read as a table.** The header says
 * what each column is; the rows follow it; and the row that says the total
 * ends it.
 */

import { readPdfText } from './pdfText.js';

/** The purchase list's own endpoint. */
export const PETPOOJA_PURCHASE_LIST_URL = 'https://inventory.petpooja.com/inventories/purchaselist/';

/** The sheet's own address, on the bill's row. */
const BATCH_DETAILS = /generate_consumption_batch_expiry\/([^"']+)/;

/**
 * The filter the purchase list answers to.
 *
 * @param {{from: string, to: string}} window
 * @returns {Record<string, string>}
 */
export function purchaseListForm({ from, to }) {
  return {
    'data[Purchase][invoice_start_date]': from,
    'data[Purchase][invoice_end_date]': to,
    'data[Purchase][receiver_type]': '',
    'data[Purchase][receiver_id_s]': '',
    'data[Purchase][receiver_id_r]': '',
    'data[Purchase][receiver_id_c]': '',
    'data[Purchase][invoice_no]': '',
    'data[Purchase][payment_flag]': '',
    'data[Purchase][record_status]': '',
    'data[Purchase][type]': '',
    'data[Purchase][receiver_id]': '',
    'data[restaurant_id]': '428501',
    'data[current_page_url]': '',
  };
}

/**
 * The text of a cell, read as a person reads it.
 *
 * **The page writes its punctuation as entities** — a vendor called
 * `Wholegrains - The Baker's Hub` comes back as `Baker&#039;s Hub` — and a
 * name that is not read the way it is written will not match the name we
 * hold, so the vendor is never found and never gets its packs.
 *
 * @param {string} html
 * @returns {string}
 */
export function cellText(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#0?39;|&apos;|&#x27;/gi, "'")
    .replace(/&quot;|&#34;|&#x22;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The bills on the purchase list.
 *
 * @param {string} html
 * @returns {Array<{vendor: string, invoice_number: string, invoice_date: string, total: number, batch_details: string}>}
 */
export function parsePurchaseList(html) {
  const bills = [];
  for (const row of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => cellText(c[1]));
    if (cells.length < 6) continue;
    const link = (BATCH_DETAILS.exec(row[1]) || [])[1] || '';
    const vendor = String(cells[0] || '').replace(/\s*\[[^\]]*\]\s*$/, '').trim();
    if (!vendor) continue;
    bills.push({
      vendor,
      invoice_number: cells[2] || '',
      invoice_date: parseSheetDate(cells[1] || ''),
      total: Number(String(cells[4] || '').replace(/,/g, '')) || 0,
      batch_details: link,
    });
  }
  return bills;
}

/**
 * A date on the purchase list — "23 Dec 2026" — or on the sheet — "22-Dec-2026".
 *
 * @param {string} value
 * @returns {string} 'YYYY-MM-DD', or '' when it cannot be read
 */
export function parseSheetDate(value) {
  const text = String(value || '').trim();
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  const words = /^(\d{1,2})[\s-]([A-Za-z]{3,})[\s-](\d{4})$/.exec(text);
  if (words) {
    const month = months.indexOf(words[2].slice(0, 3).toLowerCase());
    if (month !== -1) {
      return `${words[3]}-${String(month + 1).padStart(2, '0')}-${String(words[1]).padStart(2, '0')}`;
    }
  }

  const slash = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(text);
  if (slash) {
    return `${slash[3]}-${String(slash[2]).padStart(2, '0')}-${String(slash[1]).padStart(2, '0')}`;
  }

  return '';
}

/** Where a page of the list lives. */
export const PETPOOJA_PURCHASE_LIST_PAGE = 'https://inventory.petpooja.com/inventories/purchaselist/page:';

/**
 * The pages after the one being read.
 *
 * **The list answers a page at a time** — fifty bills to a page — and the page
 * says where the next one is, in its own path: `page:2`, `page:3`. So a window
 * of three months is a handful of requests, and every bill in it is read.
 *
 * **Only the plain page links are followed.** The page also carries links that
 * *sort* it (`page:2/sort:Purchase.total/direction:asc`) and a link back to
 * page one; a sorted page holds the same bills in another order, so following
 * one would read the same fifty bills twice.
 *
 * @param {string} html
 * @param {number} [currentPage] the page being read
 * @returns {string[]} the addresses of the pages after this one
 */
export function purchaseListPages(html, currentPage = 1) {
  const pages = new Set();
  for (const m of html.matchAll(/href="\/inventories\/purchaselist\/page:(\d+)"/gi)) {
    const number = Number(m[1]);
    if (Number.isFinite(number) && number > currentPage) pages.add(number);
  }
  return [...pages]
    .sort((a, b) => a - b)
    .map((number) => `${PETPOOJA_PURCHASE_LIST_PAGE}${number}`);
}

/**
 * Every bill in a window.
 *
 * **The window is walked page by page**, because the list answers a page at a
 * time and a page that is not walked is a page of bills that is never read —
 * and a bill that is never read is a vendor whose packs are never known.
 *
 * The same window is sent with every page, so each page is a page *of that
 * window* and not of all the bills there ever were.
 *
 * @param {(url: string, form: Record<string, string>) => Promise<string>} post
 * @param {{from: string, to: string}} window
 * @returns {Promise<Array<object>>}
 */
export async function purchaseListAll(post, window) {
  const bills = [];
  const seen = new Set();
  const visited = new Set();

  let url = PETPOOJA_PURCHASE_LIST_URL;
  let page = 1;

  while (url && !visited.has(url)) {
    visited.add(url);
    const html = await post(url, purchaseListForm(window));
    for (const bill of parsePurchaseList(html)) {
      const key = `${bill.vendor}|${bill.invoice_number}|${bill.invoice_date}`;
      if (seen.has(key)) continue;
      seen.add(key);
      bills.push(bill);
    }
    const next = purchaseListPages(html, page);
    url = next.length ? next[0] : null;
    page += 1;
  }

  return bills;
}

/**
 * The goods on a bill, read from its batch details.
 *
 * **The sheet is read in the order it is printed**: the headers name the
 * columns, then each row is a number, a description, a unit, a quantity, a
 * rate and an amount — and the total ends it.
 *
 * @param {Buffer} buffer the PDF
 * @returns {{vendor: string, invoice_number: string, invoice_date: string, items: Array<object>}}
 */
export function parseBatchDetails(buffer) {
  const text = readPdfText(buffer);
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);

  const result = { vendor: '', invoice_number: '', invoice_date: '', items: [] };

  // The header of the sheet: the invoice number and the date.
  // **The vendor is not read here.** The sheet's second line is the
  // restaurant's own name, and the vendor is the line after it — which the
  // purchase list already says, and says without guessing.
  for (let i = 0; i < Math.min(lines.length, 20); i += 1) {
    if (/^Invoice\/Challan No/.test(lines[i]) && lines[i + 1]) {
      result.invoice_number = lines[i + 1];
    }
    if (/^Date:/i.test(lines[i]) && lines[i + 1]) {
      result.invoice_date = parseSheetDate(lines[i + 1]);
    }
  }

  // The table: the header row, then the rows, then the total.
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i] === 'Description of Goods') {
      start = i;
      break;
    }
  }
  if (start === -1) return result;

  // The columns are printed as their own headings, so the row that follows
  // them is the first line of the goods.
  let cursor = start;
  while (cursor < lines.length && !/^\d+$/.test(lines[cursor])) cursor += 1;

  while (cursor < lines.length) {
    const number = lines[cursor];
    if (!/^\d+$/.test(number)) break;

    const description = lines[cursor + 1] || '';
    const unit = lines[cursor + 2] || '';
    const qty = Number(lines[cursor + 3]);
    const rate = Number(lines[cursor + 4]);
    const amount = Number(lines[cursor + 5]);
    if (!description || !Number.isFinite(qty)) break;

    result.items.push({
      item_name: description,
      unit,
      qty,
      rate: Number.isFinite(rate) ? rate : null,
      amount: Number.isFinite(amount) ? amount : null,
    });
    cursor += 6;
  }

  return result;
}
