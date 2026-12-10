/**
 * lib/sales.js — the Sales module's rules.
 *
 * The Sales module answers one question: **how did we trade?** Everything it
 * shows comes from the order ledger — the real bills, as they were paid.
 *
 * ## The one rule that shapes every number here
 *
 * **The figures on these pages are gross** — what the customer paid, tax and
 * charges included. That is what the order ledger holds, bill for bill. The
 * Finance pages show the Executive Sales Summary instead, which is **net
 * sales** (the same trade, before the tax). The two answer different
 * questions, so they are never added together and never swapped, and a page
 * that shows revenue says which one it is. See
 * `memory/revenue-reconciliation.md`.
 *
 * **Cancelled bills are left out**, the way the report leaves them out, so
 * the ledger and the report count the same trade.
 *
 * ## What the books do not know
 *
 * **What each dish earned.** An order carries the names of what was ordered
 * and the whole of the order's value; it does not carry a price for each
 * dish. So the Products page counts the orders each dish was in, and says
 * so on the page rather than implying a figure it does not have.
 */

/** The windows the Sales pages can show, in the order they are offered. */
export const SALES_RANGES = [
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'last_90_days', label: 'Last 90 days' },
  { key: 'this_year', label: 'This year' },
  { key: 'all', label: 'All time' },
  { key: 'custom', label: 'Custom range' },
];

/**
 * A day, or nothing.
 *
 * **The only thing a visitor's own words are allowed to become.** The window
 * goes into SQL — the database refuses to add up the ledger through the
 * normal API — so a date is only ever a whole date or nothing, never a
 * fragment of somebody's text.
 *
 * @param {string} value anything
 * @returns {string|null} 'YYYY-MM-DD', or null
 */
export function isoDay(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  // 2026-02-31 is a text, not a day.
  if (date.toISOString().slice(0, 10) !== text) return null;
  return text;
}

/**
 * The window a range asks for.
 *
 * The presets are worked out from today, and a custom range is whatever two
 * days the owner typed — with the ends the right way round if they were not.
 *
 * @param {string} range one of SALES_RANGES
 * @param {string} from the first day, for a custom range
 * @param {string} to the last day, for a custom range
 * @param {string} today 'YYYY-MM-DD'
 * @returns {{key: string, label: string, from: string|null, to: string}}
 */
export function resolveRange(range, from, to, today) {
  const todayIso = isoDay(today) || isoDay(new Date().toISOString().slice(0, 10));
  const key = SALES_RANGES.some((r) => r.key === range) ? range : 'this_month';

  if (key === 'custom') {
    const first = isoDay(from);
    const last = isoDay(to);
    // A range with one end only is that end on its own.
    const start = first || last || todayIso;
    const end = last || first || todayIso;
    return {
      key,
      label: 'Custom range',
      from: start <= end ? start : end,
      to: start <= end ? end : start,
    };
  }

  if (key === 'all') return { key, label: 'All time', from: null, to: todayIso };

  if (key === 'last_month') {
    const [year, month] = todayIso.slice(0, 7).split('-').map(Number);
    const first = new Date(Date.UTC(year, month - 2, 1));
    const last = new Date(Date.UTC(year, month - 1, 0));
    return {
      key,
      label: 'Last month',
      from: first.toISOString().slice(0, 10),
      to: last.toISOString().slice(0, 10),
    };
  }

  if (key === 'last_90_days') {
    const start = new Date(`${todayIso}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() - 89);
    return { key, label: 'Last 90 days', from: start.toISOString().slice(0, 10), to: todayIso };
  }

  if (key === 'this_year') {
    return { key, label: 'This year', from: `${todayIso.slice(0, 4)}-01-01`, to: todayIso };
  }

  return { key: 'this_month', label: 'This month', from: `${todayIso.slice(0, 7)}-01`, to: todayIso };
}

/**
 * The window in words, for the page to say which period it is showing.
 *
 * @param {{key: string, label: string, from: string|null, to: string}} range
 * @returns {string}
 */
export function rangeLabel(range) {
  if (!range) return '';
  if (range.key === 'all') return 'All time';
  if (!range.from || !range.to) return range.label;
  if (range.from === range.to) return range.from;
  return `${range.from} → ${range.to}`;
}

/** The three ways an order reaches us. */
export const CHANNELS = [
  { key: 'dine_in', label: 'Dine In' },
  { key: 'pick_up', label: 'Pick Up' },
  { key: 'delivery', label: 'Delivery' },
];

/**
 * The key a dish is counted under.
 *
 * **One dish is one dish, however it is spelled.** Measured over every order
 * on record: 1,669 spellings are 1,470 dishes — the same dish written
 * "Bbq Chicken Pizza [7 Inches]" and "BBQ Chicken Pizza [7 Inches]", or with
 * a double space in the middle of its name. The spaces are tidied and the
 * case is dropped, so one dish is counted once.
 *
 * **This is the written rule, and the counting query folds the spellings the
 * same way.** The query has to fold inside the database, because the count is
 * *orders* and the orders have to be counted there; so this rule and that
 * query are two statements of one thing, and the route refuses to show a
 * count when the two disagree (`app/api/sales/route.js`). The check
 * `tests/sales-verify.mjs` holds them to each other, over every dish the
 * page shows.
 *
 * @param {string} name the dish, as written
 * @returns {string}
 */
export function dishKey(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * An order that was taken on credit.
 *
 * Petpooja writes the payment type as it stood at the moment of sale:
 * "Due Payment", or "UPI · part unpaid" when it was part-paid.
 *
 * **Neither is money owed.** What is owed is the Due Payment Report's own
 * figure — the ledger only says how the bill was taken. So this marks the
 * order, and the page says where the money owed comes from.
 *
 * @param {string} paymentType the order's payment type
 * @returns {boolean}
 */
export function isCreditOrder(paymentType) {
  const text = String(paymentType || '').toLowerCase();
  return text.includes('due') || text.includes('unpaid');
}

/**
 * A share of a total, as a percentage.
 *
 * @param {number} part the part
 * @param {number} whole the whole
 * @returns {number}
 */
export function share(part, whole) {
  const total = Number(whole || 0);
  if (!total) return 0;
  return Math.round((Number(part || 0) / total) * 1000) / 10;
}

/**
 * The average bill.
 *
 * @param {number} gross the money
 * @param {number} orders the orders
 * @returns {number}
 */
export function averageBill(gross, orders) {
  const count = Number(orders || 0);
  if (!count) return 0;
  return Math.round((Number(gross || 0) / count) * 100) / 100;
}
