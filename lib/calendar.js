// lib/calendar.js — what is coming up.
//
// The calendar is a reading of three sets of dates that are already on the
// books:
//
//   a routine service   an asset with a service schedule — the AC that is
//                       serviced every six months
//   a compliance date   a licence that expires, a duty that comes round again
//   a warranty          the last day of the maker's cover
//
// **Nothing here writes anything.** The planning is kept apart so it can be
// read without a database, and so the page and any reminder read the same
// dates rather than each working them out for itself.

import { daysUntil, dueDateOf, nextDueFrom } from './compliance.js';
import { warrantyTill } from './assets.js';

/**
 * How often a thing is serviced.
 *
 * Not every asset has one — most do not — so the choice "no schedule" is the
 * first one on the list and is the one most assets have.
 */
export const CADENCES = [
  { value: 'monthly', label: 'Every month' },
  { value: 'quarterly', label: 'Every 3 months' },
  { value: 'half_yearly', label: 'Every 6 months' },
  { value: 'annual', label: 'Every 12 months' },
];

/** How far ahead the calendar looks. The same window the reminders use. */
export const CALENDAR_WINDOW_DAYS = 90;

/** The label a cadence is shown under. */
export function cadenceLabel(cadence) {
  return CADENCES.find(c => c.value === cadence)?.label || cadence || '';
}

/** Today, as a plain day. */
function today(todayDate) {
  return todayDate instanceof Date ? todayDate : new Date(todayDate || Date.now());
}

/**
 * When an asset's next service is due.
 *
 * The cycle runs from the day the schedule was set. An asset bought years
 * ago and given a schedule today is due a cadence from today — not years ago,
 * which would put it on the calendar as overdue before anybody had a chance
 * to do anything about it.
 *
 * @param {object} asset
 * @param {Date} [todayDate]
 * @returns {string|null} an ISO day
 */
export function nextServiceDue(asset, todayDate = new Date()) {
  if (!asset?.maintenance_cadence) return null;
  const from = asset.maintenance_since || today(todayDate).toISOString().slice(0, 10);
  return nextDueFrom(asset.maintenance_cadence, from);
}

/**
 * The service schedules — the assets that have one.
 *
 * @param {object[]} assets
 * @param {Date} [todayDate]
 */
export function routineEntries(assets = [], todayDate = new Date()) {
  const out = [];
  for (const asset of assets) {
    if (!asset?.maintenance_cadence) continue;
    const date = nextServiceDue(asset, todayDate);
    if (!date) continue;
    const task = asset.maintenance_task || 'Routine service';
    out.push({
      id: `routine:${asset.asset_number}`,
      kind: 'routine',
      date,
      title: `${asset.name || asset.asset_number} — ${task}`,
      detail: `${cadenceLabel(asset.maintenance_cadence)}${asset.asset_number ? ` · ${asset.asset_number}` : ''}`,
      asset_number: asset.asset_number,
      asset_name: asset.name || asset.asset_number,
      href: `/operations/assets/${asset.asset_number}`,
      action: 'schedule',
    });
  }
  return out;
}

/**
 * The compliance dates — a licence that expires, a duty that comes round
 * again.
 *
 * @param {object[]} items
 * @param {Date} [todayDate]
 */
export function complianceEntries(items = [], todayDate = new Date()) {
  const out = [];
  for (const item of items) {
    let date = dueDateOf(item);
    // A recurring duty with no date written down still knows its rule.
    if (!date && item.kind === 'recurring') {
      date = nextDueFrom(item.cadence, item.last_done_on);
    }
    if (!date) continue;
    out.push({
      id: `compliance:${item.id}`,
      kind: 'compliance',
      date: String(date).slice(0, 10),
      title: item.name,
      detail: item.category || (item.kind === 'recurring' ? 'Recurring duty' : 'Compliance'),
      href: '/operations/compliance',
      action: 'open',
    });
  }
  return out;
}

/**
 * The warranties — the last day of the maker's cover.
 *
 * @param {object[]} assets
 * @param {Date} [todayDate]
 */
export function warrantyEntries(assets = [], todayDate = new Date()) {
  const out = [];
  for (const asset of assets) {
    const till = asset.warranty_till || warrantyTill(asset.purchase_date, asset.warranty_months);
    if (!till) continue;
    out.push({
      id: `warranty:${asset.asset_number}`,
      kind: 'warranty',
      date: String(till).slice(0, 10),
      title: `${asset.name || asset.asset_number} — warranty ends`,
      detail: asset.asset_number || '',
      asset_number: asset.asset_number,
      href: `/operations/assets/${asset.asset_number}`,
      action: 'open',
    });
  }
  return out;
}

/**
 * Everything that is coming up, soonest first.
 *
 * @param {{assets?: object[], complianceItems?: object[]}} input
 * @param {Date} [todayDate]
 */
export function calendarEntries({ assets = [], complianceItems = [] } = {}, todayDate = new Date()) {
  const entries = [
    ...routineEntries(assets, todayDate),
    ...complianceEntries(complianceItems, todayDate),
    ...warrantyEntries(assets, todayDate),
  ].map(entry => ({ ...entry, days: daysUntil(entry.date, todayDate) }));

  entries.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.title.localeCompare(b.title);
  });
  return entries;
}

/**
 * Mark the routines that already have a job open against them.
 *
 * A routine stays on the calendar until the work is done, so without this the
 * "Schedule the job" button would sit there ready to raise a second job for
 * something already in hand.
 *
 * @param {object[]} entries
 * @param {object[]} jobs
 */
export function markOpenJobs(entries = [], jobs = []) {
  const open = new Map();
  for (const job of jobs) {
    if (!job?.asset_serial) continue;
    if (job.status === 'Completed' || job.status === 'Rejected') continue;
    open.set(job.asset_serial, job);
  }
  return entries.map(entry => {
    const job = entry.asset_number ? open.get(entry.asset_number) : null;
    return job ? { ...entry, open_job: { id: job.id, status: job.status } } : entry;
  });
}

/**
 * What the figures at the top of the page say.
 *
 * @param {object[]} entries
 * @param {Date} [todayDate]
 */
export function calendarFigures(entries = [], todayDate = new Date()) {
  const inWindow = entries.filter(e => e.days <= CALENDAR_WINDOW_DAYS);
  return {
    overdue: entries.filter(e => e.days < 0).length,
    dueIn30: inWindow.filter(e => e.days >= 0 && e.days <= 30).length,
    dueIn90: inWindow.filter(e => e.days >= 0 && e.days <= 90).length,
    routines: entries.filter(e => e.kind === 'routine').length,
    total: entries.length,
  };
}

/**
 * The days of a month, with the blanks that pad it to whole weeks.
 *
 * @param {number} year
 * @param {number} month 1-12
 */
export function monthGrid(year, month) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // Monday is the first day of the week here.
  const leading = (first.getUTCDay() + 6) % 7;

  const cells = [];
  for (let i = 0; i < leading; i++) cells.push(null);
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}
