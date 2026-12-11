/**
 * lib/receivablesRefresh.js — the money owed by customers, brought up to date
 * on the spot.
 *
 * The figure on the Cashflow page is what Petpooja's Due Payment report said
 * the last time it was read. The nightly pull reads it once a day — so a bill
 * paid during the day is still on the books as money owed until the next
 * morning, and the owner is asked "who still owes us?" with yesterday's answer.
 *
 * This is that pull, asked for by hand: the same report, the same window, and
 * nothing else.
 *
 * **It is the Due Payment report (group 5), and it is not the purchase
 * refresh.** The purchase side has a refresh of its own — the 90-day window of
 * bills — and the two must not be confused. A refresh may only ever pull the
 * purchase reports, so asking for one here would be refused by the sync route
 * before it read anything.
 *
 * The rules live here, away from the route, so they can be checked on their
 * own.
 */

/** The Petpooja report group that holds the Due Payment report. */
export const RECEIVABLES_REPORT_GROUP = '5';

/** The report inside that group. */
export const RECEIVABLES_REPORT = 'due_payment';

/**
 * The request the refresh makes.
 *
 * `?group=5` is the Due Payment report and nothing else. `finance=1` is
 * required: the variable-pay figures and the pay periods are paused, and a
 * refresh must never touch them — closing a cycle is a payroll decision.
 *
 * There is deliberately **no** `refresh=` here. A refresh names a window of
 * purchases, and the sync route refuses to run one beside any report that is
 * not a purchase report.
 *
 * @param {string} baseUrl the address of this site
 * @returns {string} the URL to call
 */
export function receivablesRefreshUrl(baseUrl) {
  const url = new URL('/api/sync', baseUrl);
  url.searchParams.set('group', RECEIVABLES_REPORT_GROUP);
  url.searchParams.set('finance', '1');
  return url.toString();
}

/**
 * The lines of the run's log worth reading.
 *
 * The engine logs a great deal — the browser, the login, the report it read —
 * and most of it is about how the run went rather than what it found. These
 * are the lines that say what the money owed by customers now is.
 *
 * The emoji is taken off the front, so the page says it in plain words.
 *
 * @param {string[]} logs the lines the run logged
 * @returns {string[]} the lines worth showing
 */
export function receivablesRefreshLines(logs) {
  const wanted = [
    'Money owed by customers',
    'B2B Credit Recovery',
    'Due Payment report from',
    'Could not save the money owed by customers',
    'Could not sync Due Payment Report',
  ];
  return (logs || [])
    .filter((line) => typeof line === 'string' && wanted.some((text) => line.includes(text)))
    .map((line) => line.replace(/^[^\w(]*/, '').trim());
}
