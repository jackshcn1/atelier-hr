/**
 * lib/costPeriod.js — the month a cost belongs to.
 *
 * ## The problem
 *
 * **A bill is dated when it is raised, and a cost is incurred when it happens.**
 * They are not the same day. KSEB raises its electricity bill on the first of
 * the month for the month before it; pest control invoices in the first half
 * for the month that has just ended. So a bill dated 1 September is really
 * August's power — and the books, which had nothing but the date on the bill,
 * filed every month's electricity in the wrong month.
 *
 * ## The answer
 *
 * **Every bill carries a period: the dates the cost covers.** A bill for
 * August's power carries 1 August to 31 August, whatever day the invoice was
 * raised. The cost pages then ask a bill for its share of a month, not for its
 * date.
 *
 * There are three ways a period is decided, and they are tried in this order:
 *
 *   1. **The sheet** — the accountant's sheet may carry the period on the row.
 *      That is the record, so it wins.
 *   2. **The supplier's rule** — a supplier that always bills for the month
 *      before has that said once, on the supplier's own page, and every bill
 *      from them follows it.
 *   3. **The date on the bill** — when there is no rule, the bill belongs to
 *      the month it is dated in.
 *
 * A period set by hand is **never** moved by a rule. The owner's own figure
 * stays where he put it.
 *
 * ## A period that covers more than one month
 *
 * A bill may cover part of several months — a quarterly contract, a service
 * from 15 August to 15 September. Its amount is then **spread evenly over the
 * months it touches**, so each month carries its share and the whole bill is
 * still counted once. A bill that covers one month carries all of it.
 *
 * The rules live here so that the page, the route and the checks cannot
 * disagree about what month a bill is in.
 */

import { monthWindow, nextMonthKey, previousMonthKey } from './financePeriod.js';
import { vendorNameKey } from './vendorName.js';

/**
 * The month a date falls in.
 *
 * `monthKeyOf()` in `lib/financePeriod.js` takes a moment and shifts it into
 * the outlet's own time. **This one takes a date as it is written** — 'YYYY-MM-DD'
 * — because a bill's period is a plain pair of dates, and a date read as a
 * moment would be moved by the offset on the way in.
 *
 * @param {string} value 'YYYY-MM-DD' or 'YYYY-MM'
 * @returns {string|null} 'YYYY-MM'
 */
export function monthKeyFromDate(value) {
  const raw = String(value || '').slice(0, 10);
  const match = raw.match(/^(\d{4})-(\d{2})/);
  return match ? `${match[1]}-${match[2]}` : null;
}

/**
 * The three rules a supplier can have.
 *
 * The offset is in months, and it says which month the bill is **for** —
 * not which month it arrives in.
 *
 *   same      the bill is for the month it is dated in
 *   previous  the bill is for the month before the one it is dated in
 *   next      the bill is for the month after the one it is dated in
 */
export const BILL_PERIOD_RULES = {
  same: { offset: 0, label: 'The month it is dated in' },
  previous: { offset: -1, label: 'The month before' },
  next: { offset: 1, label: 'The month after' },
};

/** The rule a supplier has when nothing has been said. */
export const DEFAULT_BILL_PERIOD_RULE = 'same';

/** The names of the rules, for a picker. */
export const BILL_PERIOD_RULE_OPTIONS = [
  { value: 'same', label: BILL_PERIOD_RULES.same.label },
  { value: 'previous', label: BILL_PERIOD_RULES.previous.label },
  { value: 'next', label: BILL_PERIOD_RULES.next.label },
];

/** Is this one of the three rules? */
export function isBillPeriodRule(rule) {
  return Object.prototype.hasOwnProperty.call(BILL_PERIOD_RULES, String(rule || ''));
}

/**
 * The month a bill is for, when the supplier's rule is applied to it.
 *
 * @param {string} invoiceDate 'YYYY-MM-DD'
 * @param {string} rule 'same' | 'previous' | 'next'
 * @returns {{start: string, end: string}|null}
 */
export function periodForInvoice(invoiceDate, rule = DEFAULT_BILL_PERIOD_RULE) {
  const key = monthKeyFromDate(invoiceDate);
  if (!key) return null;
  const offset = isBillPeriodRule(rule) ? BILL_PERIOD_RULES[rule].offset : 0;
  const month = offset === 0 ? key : offset < 0 ? previousMonthKey(key) : nextMonthKey(key);
  return periodForMonth(month);
}

/**
 * The whole of one month, as the period that covers it.
 *
 * @param {string} key 'YYYY-MM'
 * @returns {{start: string, end: string}}
 */
export function periodForMonth(key) {
  const window = monthWindow(key);
  if (!window) return null;
  return { start: window.start, end: window.end };
}

/**
 * The period of a bill, and where it came from.
 *
 * @param {object} bill a row of `expenses`
 * @param {string} rule the supplier's rule
 * @returns {{start: string|null, end: string|null, source: 'manual'|'rule'|'invoice'}}
 */
export function resolvePeriod(bill, rule = DEFAULT_BILL_PERIOD_RULE) {
  const start = String(bill?.period_start || '').slice(0, 10);
  const end = String(bill?.period_end || '').slice(0, 10);
  if (start && end) {
    return { start: start <= end ? start : end, end: start <= end ? end : start, source: 'manual' };
  }
  const ruled = periodForInvoice(bill?.invoice_date, rule);
  if (ruled && rule !== DEFAULT_BILL_PERIOD_RULE) {
    return { ...ruled, source: 'rule' };
  }
  const own = periodForInvoice(bill?.invoice_date, DEFAULT_BILL_PERIOD_RULE);
  return own ? { ...own, source: 'invoice' } : { start: null, end: null, source: 'invoice' };
}

/**
 * The rules of every supplier, keyed the way a supplier is compared.
 *
 * @param {object[]} vendors the rows of `vendors`
 * @returns {Map<string, string>} the vendor key to its rule
 */
export function vendorRuleMap(vendors) {
  const map = new Map();
  for (const vendor of vendors || []) {
    const key = vendorNameKey(vendor?.name);
    if (!key) continue;
    map.set(key, isBillPeriodRule(vendor?.bill_period_rule) ? vendor.bill_period_rule : DEFAULT_BILL_PERIOD_RULE);
  }
  return map;
}

/** The rule a supplier has, out of the map above. */
export function ruleFor(vendorName, rules) {
  const key = vendorNameKey(vendorName);
  if (!key || !rules) return DEFAULT_BILL_PERIOD_RULE;
  return rules.get(key) || DEFAULT_BILL_PERIOD_RULE;
}

/**
 * The months a period touches, oldest first.
 *
 * @param {{start: string, end: string}} period
 * @returns {string[]} the month keys
 */
export function monthsTouched(period) {
  if (!period?.start || !period?.end) return [];
  const first = monthKeyFromDate(period.start);
  const last = monthKeyFromDate(period.end);
  if (!first || !last) return [];

  const keys = [];
  let key = first;
  // The guard is there so a bad period cannot spin for ever.
  for (let i = 0; key <= last && i < 600; i += 1) {
    keys.push(key);
    key = nextMonthKey(key);
  }
  return keys;
}

/**
 * The months a period touches, with the share of the bill each one carries.
 *
 * **A bill that covers more than one month is spread evenly over the months
 * it touches.** A bill covering one month carries all of it.
 *
 * @param {{start: string, end: string}} period
 * @returns {{key: string, share: number}[]} the month keys and their shares
 */
export function monthShares(period) {
  const months = monthsTouched(period);
  if (!months.length) return [];
  const share = 1 / months.length;
  return months.map((key) => ({ key, share }));
}

/**
 * How much of a bill belongs to a month.
 *
 * **A bill that covers more than one month is spread evenly over the months it
 * touches.** A bill covering one month carries all of it.
 *
 * @param {{start: string, end: string}} period
 * @param {string} monthKey 'YYYY-MM'
 * @returns {number} a share between 0 and 1
 */
export function shareInMonth(period, monthKey) {
  const months = monthsTouched(period);
  if (!months.length) return 0;
  if (!months.includes(monthKey)) return 0;
  return 1 / months.length;
}

/**
 * The month a bill is in — the first month of its period.
 *
 * @param {{start: string, end: string}} period
 * @returns {string} 'YYYY-MM'
 */
export function monthOfPeriod(period) {
  return period?.start ? monthKeyFromDate(period.start) : null;
}

/**
 * The period in words.
 *
 * A period inside one month is that month — "August 2026". A period across
 * two is the two ends — "1 Aug 2026 to 15 Sep 2026".
 *
 * @param {{start: string, end: string}} period
 * @returns {string}
 */
export function periodLabel(period) {
  if (!period?.start || !period?.end) return '—';
  const months = monthsTouched(period);
  if (months.length === 1) return monthLabelOf(months[0]);
  return `${shortDate(period.start)} to ${shortDate(period.end)}`;
}

/** '2026-08' -> 'August 2026'. */
export function monthLabelOf(key) {
  const [year, month] = String(key || '').split('-').map(Number);
  const names = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  if (!year || !month || month < 1 || month > 12) return '—';
  return `${names[month - 1]} ${year}`;
}

/** '2026-08-01' -> '1 Aug 2026'. */
export function shortDate(value) {
  const raw = String(value || '').slice(0, 10);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return raw || '—';
  const names = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  return `${Number(match[3])} ${names[Number(match[2]) - 1]} ${match[1]}`;
}

/**
 * What a bill's share of a month is worth.
 *
 * @param {number} amount the bill's own amount
 * @param {{start: string, end: string}} period
 * @param {string} monthKey 'YYYY-MM'
 * @returns {number}
 */
export function shareOf(amount, period, monthKey) {
  return (Number(amount) || 0) * shareInMonth(period, monthKey);
}
