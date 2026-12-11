/**
 * lib/logbook.js — the rules of the logbook.
 *
 * The logbook is **the record of the things that are not part of the daily
 * routine.**
 *
 * ## What the owner decided (11 Dec 2026)
 *
 * The first version read the whole day off the books — the checklists, the
 * tasks, the feedback, the cash, the day's trade. The owner turned that down:
 *
 * > "No, I don't want you to record checlists and tasks and so on. These are
 * > repetitive tasks and I want those tracked seperately. This logbook will
 * > have things that are not done on a recurring bases (eg. cleaned oil trap,
 * > kitchen deep cleaning, met with HDFC bank etc). The only other module that
 * > I see updates coming from that's relevant here is Assets and Maintenance.
 * > I want to log when a new asset comes in and when a maintenance is
 * > completed on an asset (don't need to record all updates in the maintenance
 * > page like quote received, maintenance approved by admin etc)."
 *
 * So the recurring work stays where it is — the checklists are the checklists,
 * the tasks are the tasks, the float is in Finance, the trade is in Sales — and
 * the logbook holds what is left:
 *
 *   **the written entry**      what a person typed down — the one thing the
 *                              books do not say
 *   **an asset came in**       a new asset added to the register that day
 *   **a maintenance done**     a job finished on an asset that day
 *
 * Three kinds of line, and nothing else. A maintenance that was *raised*, or
 * *approved*, or had a *quote received* for it is **not** in the logbook — only
 * the moment it was **completed** is.
 *
 * ## The day is the outlet's day
 *
 * The day runs from midnight to midnight **in IST**. The server's day is not
 * the outlet's day: a trade finished at one in the morning belongs to the
 * previous evening, and a logbook that got that wrong would put it in the
 * wrong book.
 *
 * ## Two times on every written entry
 *
 * The owner asked for both: **when it happened** (the activity's own time,
 * shown small) and **when it was written down** (shown big). An entry written
 * up at closing describes the morning, and the two are not the same.
 */

import { isoDay } from './sales.js';

/** IST is UTC+5:30 — the outlet's day does not start when the server's does. */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The kinds of thing a day can hold, and how each one is shown.
 *
 * `entry` is the written one — it stands out from the rest, because it is the
 * only line on the page that somebody typed.
 */
export const LOGBOOK_KINDS = {
  asset: { label: 'Asset', tone: 'bg-[#eef2f7] text-[#3f5a78]' },
  maintenance: { label: 'Maintenance', tone: 'bg-[#fdf3e3] text-[#8b6f4e]' },
  entry: { label: 'Log', tone: 'bg-[#8b6f4e] text-white' },
};

/**
 * The kinds a person may pick when writing an entry.
 *
 * **A list to start from, not a list to be held to** — the floor types its own
 * when the day needs a word this list does not have.
 */
export const ACTIVITY_TYPES = [
  'Note',
  'Incident',
  'Deep clean',
  'Bank',
  'Delivery',
  'Visitor',
  'Maintenance',
  'Staff',
  'Stock',
  'Cash',
];

/**
 * The window of one day, in IST.
 *
 * @param {string} day — `YYYY-MM-DD`
 * @returns {{day: string, start: Date, end: Date}|null} null when the text is
 *   not a whole day. A fragment of somebody's typing never reaches a query.
 */
export function istDayWindow(day) {
  const iso = isoDay(day);
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const start = Date.UTC(y, m - 1, d) - IST_OFFSET_MS;
  return { day: iso, start: new Date(start), end: new Date(start + DAY_MS) };
}

/**
 * Is this moment inside the day?
 *
 * @param {string|Date|null} value — a timestamp
 * @param {{start: Date, end: Date}} win
 */
export function withinDay(value, win) {
  if (!value || !win) return false;
  const t = new Date(value).getTime();
  if (!Number.isFinite(t)) return false;
  return t >= win.start.getTime() && t < win.end.getTime();
}

/**
 * Is this date the day?
 *
 * For the columns that hold a **date and no time** — the day an entry was
 * written under — the day is compared as a day.
 *
 * @param {string|null} value — `YYYY-MM-DD`
 * @param {string} day — `YYYY-MM-DD`
 */
export function onDay(value, day) {
  if (!value || !day) return false;
  const text = String(value).slice(0, 10);
  return text === String(day).slice(0, 10);
}

/**
 * The clock, as the outlet would read it.
 *
 * @param {string|Date|null} value
 * @returns {string} `HH:MM` in IST, or an empty string
 */
export function clockInIST(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * The day, as a person would say it.
 *
 * @param {string} day — `YYYY-MM-DD`
 */
export function dayLabel(day) {
  const iso = isoDay(day);
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** A line of the timeline, as the page wants it. */
function line({ id, kind, at, enteredAt = null, title, detail = '', who = '', href = '', written = false, entry = null }) {
  return { id, kind, at, enteredAt, title, detail, who, href, written, entry };
}

/**
 * The asset that came in, in a line of text.
 *
 * The number, the brand, where it sits and where it stands. A new asset is
 * usually wanted more than a number — so the name leads.
 */
function assetDetail(asset) {
  return [
    asset.asset_number || asset.serial_number || '',
    asset.brand || '',
    asset.location || '',
    asset.status || '',
  ].filter(Boolean).join(' · ');
}

/**
 * The maintenance that was completed, in a line of text.
 *
 * **Only the completed moment is here.** The job that was raised, the estimate
 * that was approved, the quote that arrived — those are the maintenance page's
 * own story, and the owner was clear that the logbook does not repeat them.
 */
function completionDetail(done) {
  return [
    done.asset_serial || '',
    done.service_type || '',
    (done.poc_names || []).join(', '),
    done.comment || done.details || '',
  ].filter(Boolean).join(' · ');
}

/**
 * The day, as one line each.
 *
 * **Three kinds of line and no more:** the written entries, the assets that
 * came in, and the maintenance that was completed. The recurring work is not
 * here — it is on the checklists, the tasks, the float and the trade, and it
 * is tracked there.
 *
 * The lines are in the order they happened. A written entry sits at the time
 * of the activity it describes, not at the time it was typed; the time it was
 * typed is on the entry itself.
 *
 * @param {string} day — `YYYY-MM-DD`
 * @param {object} sources — the rows, each already read from its table
 * @returns {Array<object>}
 */
export function dayTimeline(day, sources = {}) {
  const win = istDayWindow(day);
  if (!win) return [];
  const out = [];

  // The assets that came in — added to the register that day.
  for (const asset of sources.assets || []) {
    const at = asset.created_at ? new Date(asset.created_at) : null;
    if (!at || !withinDay(at, win)) continue;
    out.push(line({
      id: `asset:${asset.id}`,
      kind: 'asset',
      at,
      title: asset.name || 'Asset',
      detail: assetDetail(asset),
      who: '',
      href: `/operations/assets/${asset.id}`,
    }));
  }

  // The maintenance that was completed on an asset.
  for (const done of sources.completions || []) {
    const at = done.timestamp ? new Date(done.timestamp) : null;
    if (!at || !withinDay(at, win)) continue;
    const asset = done.asset_name || done.asset_serial || 'an asset';
    out.push(line({
      id: `completion:${done.id}`,
      kind: 'maintenance',
      at,
      title: `Maintenance completed — ${asset}`,
      detail: completionDetail(done),
      who: done.user_name || '',
      href: done.job_id ? `/operations/maintenance/${done.job_id}` : '/operations/maintenance',
    }));
  }

  // And the written entries — the only lines anybody typed.
  for (const entry of sources.entries || []) {
    if (!onDay(entry.log_date, win.day)) continue;
    out.push(line({
      id: `entry:${entry.id}`,
      kind: 'entry',
      at: entry.activity_at ? new Date(entry.activity_at) : win.start,
      enteredAt: entry.entered_at ? new Date(entry.entered_at) : null,
      title: entry.activity_type || 'Note',
      detail: entry.note || '',
      who: entry.logged_by_name || '',
      href: '',
      written: true,
      entry,
    }));
  }

  // The day, in order. A line with no time of its own goes to the end.
  out.sort((a, b) => {
    const ta = a.at ? new Date(a.at).getTime() : win.end.getTime();
    const tb = b.at ? new Date(b.at).getTime() : win.end.getTime();
    if (ta !== tb) return ta - tb;
    // The written entries come last among the lines of the same minute — they
    // were written up afterwards, and they say so.
    if (a.written !== b.written) return a.written ? 1 : -1;
    return String(a.id).localeCompare(String(b.id));
  });

  return out;
}

/**
 * The day's figures.
 *
 * **The logbook's own counts** — what it holds for that day. The day's trade
 * and the day's checklists are not here: they are on the pages that own them.
 *
 * @param {string} day
 * @param {object} sources — the same rows the timeline is built from
 */
export function dayFigures(day, sources = {}) {
  const win = istDayWindow(day);
  const timeline = win ? dayTimeline(day, sources) : [];

  return {
    day: win ? win.day : null,
    entriesWritten: timeline.filter(l => l.kind === 'entry').length,
    assetsIn: timeline.filter(l => l.kind === 'asset').length,
    maintenancesDone: timeline.filter(l => l.kind === 'maintenance').length,
  };
}

/**
 * The people who were part of the day, and what they did.
 *
 * @param {Array<object>} timeline
 * @returns {Array<{name: string, count: number}>} most first
 */
export function whoWasInvolved(timeline = []) {
  const counts = new Map();
  for (const item of timeline) {
    const name = (item.who || '').trim();
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
