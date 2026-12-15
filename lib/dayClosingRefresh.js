/**
 * lib/dayClosingRefresh.js — the days read up to date, now.
 *
 * The closing of a day is read by the nightly pull. So a day that was closed
 * after the last run — or a day the pull missed — is not in the books until
 * the morning after.
 *
 * This is that pull, asked for by hand: the same reading, the same window,
 * and nothing else.
 *
 * **It is the Day End Summary (group 15), and it is not the purchase
 * refresh.** A refresh names a window of purchases and rewrites the last
 * ninety days of bills; this is a different report entirely, so the two must
 * not be confused.
 *
 * The rules live here, away from the route, so they can be checked on their
 * own.
 */

/** The Petpooja report group that holds the Day End Summary. */
export const DAY_CLOSING_REPORT_GROUP = '15';

/**
 * The request the refresh makes.
 *
 * `?group=15` is the Day End Summary and nothing else. `finance=1` is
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
export function dayClosingRefreshUrl(baseUrl) {
  const url = new URL('/api/sync', baseUrl);
  url.searchParams.set('group', DAY_CLOSING_REPORT_GROUP);
  url.searchParams.set('finance', '1');
  return url.toString();
}

/**
 * The lines of the run's log worth reading.
 *
 * The engine logs a great deal — the browser, the login, the report it read —
 * and most of it is about how the run went rather than what it found. These
 * are the lines that say what the days now say.
 *
 * The emoji is taken off the front, so the page says it in plain words.
 *
 * @param {string[]} logs the lines the run logged
 * @returns {string[]} the lines worth showing
 */
export function dayClosingRefreshLines(logs) {
  const wanted = [
    'Reading the Day End Summary',
    'Day closing:',
    'No closed day in that window',
    'could not be read',
  ];
  return (logs || [])
    .filter((line) => typeof line === 'string' && wanted.some((text) => line.includes(text)))
    .map((line) => line.replace(/^[^\w(]*/, '').trim());
}
