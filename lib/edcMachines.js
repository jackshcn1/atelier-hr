/**
 * lib/edcMachines.js — the two card machines, and what they say about a day.
 *
 * The counter has two EDC machines. Each of them takes card (debit and credit)
 * and UPI, and each of them keeps its own list of the payments it took. That
 * list is the only place the money that actually came in by card or UPI is
 * written down — Petpooja has no UPI column at all, and the card total in
 * Petpooja is what the cashier *typed* at day end.
 *
 * The owner's instruction:
 *
 * *"The total of Card from machine 1 and 2 will attribute to actual card and
 * total of UPI from machine 1 and 2 to UPI. Card will already be populated by
 * the cashier at day end so just verify and flag if there is a mismatch."*
 *
 * So the machines are read for a day, and:
 *
 *   the card   the two machines' card total is the day's **actual card** — the
 *              money that really came in. The cashier's own figure is kept and
 *              compared with it, and a difference is **flagged**, because a
 *              number typed by hand at the end of a busy night can be wrong.
 *   the UPI     the two machines' UPI total is the day's **actual UPI** — the
 *              one figure the system could not give, and now it can.
 *
 * **Only successful payments are counted.** A declined or failed payment never
 * happened, so it is not money; a voided one was taken back.
 *
 * **A payment that is neither card nor UPI is not quietly dropped.** A prepaid
 * wallet payment is money too, so it is counted on its own and reported — the
 * day then says what it was, rather than the figure quietly being short.
 *
 * **A day is a trading day, and it runs to four in the morning.** The rule is
 * the books' own rule (`TRADING_DAY_CUTOFF_HOUR` in `lib/dayClosing.js`), so
 * the machines and Petpooja are talking about the same day: a payment at half
 * past midnight on the 17th belongs to the 16th's trading, exactly as a closing
 * that lands after midnight does.
 *
 * The rules live here, away from the pages and the routes, so that the page,
 * the route and the checks cannot disagree about what the machines said.
 */

import { TRADING_DAY_CUTOFF_HOUR, shiftDay } from './dayClosing.js';

/** The two machines, in the order their totals are added up. */
export const EDC_MACHINE_NAMES = ['Machine 1', 'Machine 2'];

/**
 * The status that means the payment went through.
 *
 * The machines write it in capitals — `COMPLETED` — and the filter list spells
 * it as `Completed`, so it is compared without regard to case.
 */
export const EDC_SUCCESS_STATUS = 'COMPLETED';

/** India is five and a half hours ahead of Greenwich. */
const IST_OFFSET_MINUTES = 330;

/**
 * What a payment method is, as far as a day is concerned.
 *
 *   card   a debit or a credit card
 *   upi    anything paid through UPI — `UPI`, `UPI QR`, `UPI CC`
 *   other  money taken some other way (a prepaid wallet, say), which is counted
 *          on its own and shown, never folded into either of the two
 *
 * @param {string} name the method as the machines write it
 * @returns {'card'|'upi'|'other'}
 */
export function classifyEdcMethod(name) {
  const text = String(name || '').trim();
  if (/^(debit|credit)\b/i.test(text)) return 'card';
  // **Anything that begins with UPI is a UPI** — `UPI`, `UPI QR`, `UPI CC` and
  // `UPIPrepaid QR` all are.
  if (/^upi/i.test(text)) return 'upi';
  return 'other';
}

/**
 * Whether a payment actually happened.
 *
 * **Only a successful one counts.** A declined or a failed payment never
 * reached the account, so it is not money and it is not counted; a voided one
 * was taken back; and a refunded one came out again.
 *
 * @param {object} row a payment as the machines give it
 * @returns {boolean}
 */
export function isSuccessfulEdcPayment(row) {
  if (!row) return false;
  const status = String(row.paymentStatusValue || '').trim().toUpperCase();
  if (status !== EDC_SUCCESS_STATUS) return false;
  if (Number(row.voided || 0) === 1) return false;
  if (row.refund === true) return false;
  return true;
}

/**
 * A moment, in the outlet's own time.
 *
 * The machines write the time as an instant — milliseconds since the epoch —
 * and the outlet keeps its own clock, so the instant is converted and the date
 * is read off the wall clock as it is written.
 *
 * @param {number} epochMs
 * @returns {{date: string, hour: number, minute: number, text: string}}
 */
export function edcIstMoment(epochMs) {
  const ms = Number(epochMs);
  if (!Number.isFinite(ms)) return { date: '', hour: 0, minute: 0, text: '' };
  const shifted = new Date(ms + IST_OFFSET_MINUTES * 60000);
  const date = `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(
    shifted.getUTCDate(),
  ).padStart(2, '0')}`;
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return { date, hour, minute, text: `${date} ${hh}:${mm}` };
}

/**
 * The window to ask the machines for.
 *
 * **The trading day runs to four in the morning**, so a day needs the morning
 * of the day itself and the small hours of the next one — and the window is
 * widened to the whole of both calendar days, because the machines answer in
 * their own dates and the rows are sorted into the trading day afterwards.
 *
 * @param {string} date `YYYY-MM-DD`
 * @returns {{fromMs: number, toMs: number, from: string, to: string}}
 */
export function edcWindow(date) {
  const day = String(date || '').slice(0, 10);
  const next = shiftDay(day, 1);
  const after = shiftDay(day, 2);
  // The machines' own filter is in epoch milliseconds: the start of a day in
  // the outlet's time is half past six the evening before, in Greenwich.
  return {
    fromMs: istMidnightMs(day),
    toMs: istMidnightMs(after) - 1000,
    from: day,
    to: next,
  };
}

/**
 * The start of a day in the outlet's time, in epoch milliseconds.
 *
 * @param {string} day `YYYY-MM-DD`
 * @returns {number}
 */
function istMidnightMs(day) {
  const [year, month, date] = String(day).split('-').map(Number);
  // Midnight in India is half past six the evening before, in Greenwich.
  return Date.UTC(year, month - 1, date - 1, 18, 30, 0);
}

/**
 * The payments that belong to a trading day.
 *
 * **A payment before four in the morning belongs to the trading of the day
 * before**, and one after midnight on the next day belongs to this one — the
 * same rule the books use for a closing that lands after midnight.
 *
 * @param {Array<object>} rows the payments the machines gave
 * @param {string} date `YYYY-MM-DD`
 * @returns {Array<object>}
 */
export function edcRowsForTradingDay(rows, date) {
  const day = String(date || '').slice(0, 10);
  const next = shiftDay(day, 1);
  return (rows || []).filter((row) => {
    const moment = edcIstMoment(row.paymentDate);
    // **The small hours of the day itself belong to the trading of the day
    // before** — a payment at half past two in the morning on the 16th is the
    // tail of the night of the 15th.
    if (moment.date === day) return moment.hour >= TRADING_DAY_CUTOFF_HOUR;
    if (moment.date === next) return moment.hour < TRADING_DAY_CUTOFF_HOUR;
    return false;
  });
}

/**
 * What the machines took, in a day.
 *
 * **Only the successful payments are counted**, and the three kinds are kept
 * apart: the card, the UPI, and anything else — which is reported rather than
 * folded in, so a figure is never quietly short of the money.
 *
 * @param {Array<object>} rows the payments of one machine for one day
 * @returns {{card: number, upi: number, other: number, counts: object, others: Array<object>}}
 */
export function edcTotals(rows) {
  const totals = { card: 0, upi: 0, other: 0 };
  const counts = { card: 0, upi: 0, other: 0, declined: 0 };
  const others = [];

  for (const row of rows || []) {
    if (!isSuccessfulEdcPayment(row)) {
      counts.declined += 1;
      continue;
    }
    const kind = classifyEdcMethod(row.paymentTypeName);
    const amount = Math.round((Number(row.amount) || 0) * 100) / 100;
    totals[kind] = Math.round((totals[kind] + amount) * 100) / 100;
    counts[kind] += 1;
    if (kind === 'other') {
      others.push({
        method: row.paymentTypeName || '',
        amount,
        at: edcIstMoment(row.paymentDate).text,
      });
    }
  }

  return { ...totals, counts, others };
}

/**
 * The card check — the machines against the cashier.
 *
 * **The cashier's figure is kept, and compared.** A difference is a difference
 * — a number typed at the end of a night is sometimes wrong — so it is shown
 * and flagged, and it is never quietly rounded away.
 *
 * @param {number|null} machineCard what the machines took
 * @param {number|null} cashierCard what the cashier wrote down
 * @returns {{matches: boolean|null, difference: number|null}}
 */
export function edcCardCheck(machineCard, cashierCard) {
  const machine = Number(machineCard);
  const cashier = Number(cashierCard);
  if (!Number.isFinite(machine)) return { matches: null, difference: null };
  // **A figure that is not there is not a zero.** A day whose card was never
  // counted has nothing to compare with, and that is different from a day
  // whose card was counted at nothing.
  if (cashierCard === null || cashierCard === undefined || cashierCard === '' || !Number.isFinite(cashier)) {
    return { matches: null, difference: null };
  }
  const difference = Math.round((machine - cashier) * 100) / 100;
  return { matches: Math.abs(difference) < 1, difference };
}

/**
 * The figures a check leaves behind.
 *
 * @param {Array<object>} machines one row per machine: `{name, card, upi, other}`
 * @returns {{card: number, upi: number, other: number, machines: Array<object>}}
 */
export function edcCombined(machines) {
  const rows = machines || [];
  const sum = (key) =>
    Math.round(rows.reduce((total, row) => total + (Number(row[key]) || 0), 0) * 100) / 100;
  return { card: sum('card'), upi: sum('upi'), other: sum('other'), machines: rows };
}
