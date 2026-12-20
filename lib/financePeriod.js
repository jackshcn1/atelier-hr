/**
 * lib/financePeriod.js — the calendar month the finance dashboards report on.
 *
 * The 20th–19th pay cycle stays the basis for salary processing and variable
 * pay. The finance dashboards answer a different question — "how is this
 * month going?" — so they use the plain calendar month, which starts again on
 * the 1st.
 *
 * Everything here is computed in IST (UTC+05:30). The server runs in UTC and
 * the nightly sync runs at 23:30 UTC, which is 05:00 IST the next morning —
 * so "today" must never be read off the server's own clock. On the last day
 * of a month the two disagree, and the business day would be wrong.
 */

const IST_OFFSET_MINUTES = 330;

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * The current moment, shifted so that its UTC fields hold the IST calendar
 * fields. Reading getUTC*() off the result gives the IST date.
 */
export function nowInIST(date = new Date()) {
  return new Date(date.getTime() + IST_OFFSET_MINUTES * 60 * 1000);
}

/** Today's date in IST, as 'YYYY-MM-DD'. */
export function todayInIST(date = new Date()) {
  const ist = nowInIST(date);
  return `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}-${pad2(ist.getUTCDate())}`;
}

/**
 * Yesterday's date in IST, as 'YYYY-MM-DD'.
 *
 * **This is the day a closing stock is entered for.** Petpooja's closing-stock
 * screen opens on the day that has just ended, and Petpooja refuses to close a
 * day that has not ended yet ("please select date within a 30 days"). So the
 * day a count is taken for is yesterday's, unless the person says otherwise.
 */
export function yesterdayInIST(date = new Date()) {
  const ist = nowInIST(date);
  ist.setUTCDate(ist.getUTCDate() - 1);
  return `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}-${pad2(ist.getUTCDate())}`;
}

/**
 * The time of day in IST, as 'HH:MM'.
 *
 * The noon checkpoint on the computer's nightly job reads this: the hour is
 * compared against 12 to know whether the morning pull has had its chance.
 */
export function timeInIST(date = new Date()) {
  const ist = nowInIST(date);
  return `${pad2(ist.getUTCHours())}:${pad2(ist.getUTCMinutes())}`;
}

/** The month a date falls in, as 'YYYY-MM' (IST). */
export function monthKeyOf(date = new Date()) {
  const ist = nowInIST(date);
  return `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}`;
}

function lastDayOfMonth(year, month /* 1-12 */) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * The first and last day of a calendar month.
 * @param {string} key 'YYYY-MM'
 */
export function monthWindow(key) {
  const [year, month] = key.split('-').map(Number);
  if (!year || !month || month < 1 || month > 12) return null;
  const end = `${key}-${pad2(lastDayOfMonth(year, month))}`;
  return { key, start: `${key}-01`, end };
}

/** The month before the given one, as 'YYYY-MM'. */
export function previousMonthKey(key) {
  const [year, month] = key.split('-').map(Number);
  const prev = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  return `${prevYear}-${pad2(prev)}`;
}

/** The month after the given one, as 'YYYY-MM'. */
export function nextMonthKey(key) {
  const [year, month] = key.split('-').map(Number);
  const next = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return `${nextYear}-${pad2(next)}`;
}

/**
 * The window the dashboards report on.
 *
 * The default is the current calendar month, up to today. The window rolls
 * over on the 1st by itself — nothing has to be reset by hand.
 *
 * @param {string|null} requestedKey a 'YYYY-MM' month to look at instead
 */
export function financePeriod(requestedKey = null) {
  const today = todayInIST();
  const currentKey = monthKeyOf();

  let key = currentKey;
  if (requestedKey && /^\d{4}-\d{2}$/.test(requestedKey)) {
    const window = monthWindow(requestedKey);
    if (window) key = requestedKey;
  }

  const window = monthWindow(key);
  const isCurrentMonth = key === currentKey;

  return {
    key,
    label: monthLabel(key),
    start: window.start,
    end: window.end,
    // A month still running only counts the days that have happened. A month
    // that is over counts all of them.
    through: isCurrentMonth ? (today < window.end ? today : window.end) : window.end,
    isCurrentMonth,
    isComplete: !isCurrentMonth,
    previousKey: previousMonthKey(key),
    nextKey: nextMonthKey(key),
  };
}

/**
 * How much of the month has happened.
 *
 * A month still running is only part way through, so a forecast for it has to
 * be compared with what should have been reached by now, not with the whole
 * month. A month that is over is all of it.
 *
 * @param {object} period the window the dashboards report on
 * @returns {number} a fraction between 0 and 1
 */
export function elapsedFraction(period) {
  if (!period?.isCurrentMonth) return 1;
  const through = Number(String(period.through || '').slice(-2));
  const end = Number(String(period.end || '').slice(-2));
  if (!through || !end) return 1;
  return Math.min(Math.max(through / end, 0), 1);
}

/** '2026-11' -> 'November 2026'. */
export function monthLabel(key) {
  const [year, month] = key.split('-').map(Number);
  const names = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  return `${names[month - 1]} ${year}`;
}

/**
 * The month keys of a span, oldest first.
 *
 * Every month in between is included, whether it has figures or not: a month
 * with no figures is still a month the owner may want to look at.
 *
 * @param {string} fromKey 'YYYY-MM'
 * @param {string} toKey 'YYYY-MM'
 */
export function monthKeysBetween(fromKey, toKey) {
  const keys = [];
  let key = fromKey;
  // The guard is there so a bad key cannot spin for ever.
  for (let i = 0; key <= toKey && i < 600; i += 1) {
    keys.push(key);
    key = nextMonthKey(key);
  }
  return keys;
}

/**
 * The last `count` months, ending at the given one.
 *
 * @param {string} endKey 'YYYY-MM' — the month the span ends at
 * @param {number} count how many months
 */
export function lastMonthKeys(endKey, count) {
  const keys = [];
  let key = endKey;
  for (let i = 0; i < Math.max(1, count); i += 1) {
    keys.unshift(key);
    key = previousMonthKey(key);
  }
  return keys;
}

/**
 * Does a sales figure belong to another month?
 *
 * The Executive Sales Summary sometimes answers with the report's own default
 * window instead of the month that was asked for — two different months came
 * back with the very same total. A month that has no figure is shown as
 * missing, which is honest; a month that has the wrong figure is not.
 *
 * So a figure that is the same as another month's is not written.
 *
 * @param {number} total the figure that was pulled
 * @param {{month: string, total: number|string}[]} rows the months on record
 * @param {string} monthKey the month the figure is meant to be
 */
export function repeatsAnotherMonth(total, rows, monthKey) {
  const value = Number(total || 0);
  if (!value) return false; // nothing at all is not a repeat
  return (rows || []).some(
    (row) => row.month !== monthKey && Math.abs(Number(row.total || 0) - value) < 0.01,
  );
}

/**
 * Has the month ended?
 *
 * **A month is over only once the day after its last day has arrived.** The
 * pull used to ask the wrong question — it compared the last day it had
 * reached with the last day of the month, and on the final day those two are
 * the same, so a month was marked complete at ten in the morning with the
 * evening's trade still to come.
 *
 * Measured on November 2026: the pull ran at 10:00am on 30 November and the
 * month was written down as complete. The two largest orders of the month —
 * ₹2,74,080 and ₹62,040, both on credit to one customer — were placed that
 * afternoon and were not in the books. The month's revenue was short by
 * ₹4,96,720, and the money owed by customers was short by the same two
 * invoices, because the receivables snapshot was taken at the same moment.
 *
 * So the question is not **"have I reached the last day"** but **"has the last
 * day gone"**. The run before the month ends leaves it marked incomplete, and
 * the run after it ends finalises it — which is what makes the night after
 * pull the month again.
 *
 * @param {string} key a 'YYYY-MM' month
 * @param {{today?: string}} [options] today, as 'YYYY-MM-DD' in IST
 * @returns {boolean}
 */
export function monthHasEnded(key, { today = todayInIST() } = {}) {
  const window = monthWindow(key);
  if (!window) return false;
  // Strictly after the last day: on the last day itself the day is not over.
  return today > window.end;
}

/**
 * The last moment of a month, as an instant.
 *
 * The last moment of the last day, in IST. IST is UTC+05:30 all year — it
 * has no daylight saving — so the last moment of 30 November is
 * 2026-11-30T18:30:00Z, which is 2026-12-01T00:00:00 in Thiruvananthapuram.
 *
 * A pull that happened **after** this instant has seen the whole month. A
 * pull that happened before it has not, however complete the flag on the row
 * says.
 *
 * @param {string} key a 'YYYY-MM' month
 * @returns {Date|null}
 */
export function monthEndInstant(key) {
  const window = monthWindow(key);
  if (!window) return null;
  const [y, m, d] = window.end.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 18, 30, 0));
}

/**
 * The window to pull from Petpooja for a calendar month.
 *
 * `through` is the last day the pull can reach: today for the month that is
 * running, the last day of the month for one that is over.
 *
 * `isComplete` says whether the month is **finished** — see `monthHasEnded()`
 * for why that is not the same question as "have I reached the last day".
 * The two answers differ on exactly one day, and that day is the one the
 * books used to get wrong.
 */
export function petpoojaMonthWindow(key, { today = todayInIST() } = {}) {
  const window = monthWindow(key);
  if (!window) return null;
  const through = today < window.end ? today : window.end;
  return {
    key,
    start: window.start,
    end: window.end,
    through,
    today,
    isComplete: monthHasEnded(key, { today }),
  };
}
