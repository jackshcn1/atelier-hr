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
 *   **an asset's status moved** the thing's status changed
 *   **a maintenance done**     a job finished on an asset that day
 *
 * And then, later the same day, the owner asked for it to be **a running
 * record** rather than a day at a time:
 *
 * > "The log should by default show the latest on top and the full record with
 * > no date filtered (by default). Should about 10 records per page, with the
 * > option to select to show more if required."
 *
 * So the page is **the whole log, latest first**, ten to a page, with the
 * date and kind filters at the bottom and a way to show more.
 *
 * ## The order of the log
 *
 * **Latest on top means the latest that *happened*.** The owner was asked and
 * answered: a line sits at the moment the thing happened. An entry written
 * today about something that happened last month appears in last month's
 * place — and the line still carries the time it was written down, so nothing
 * is lost.
 *
 * ## The day is the outlet's day
 *
 * Every day in here is an **IST** day (UTC+5:30), because the outlet's day
 * does not start when the server's does. `isoDay()` refuses anything that is
 * not a whole day, so what reaches a query is a date and never a fragment of
 * somebody's typing.
 */

import { isoDay } from './sales.js';

/** IST is UTC+5:30 — the outlet's day does not start when the server's does. */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The kinds of line the log holds, and how each one is shown.
 *
 * `entry` is the written one — it stands out from the rest, because it is the
 * only line on the page that somebody typed.
 */
export const LOGBOOK_KINDS = {
  entry: { label: 'Log', tone: 'bg-[#8b6f4e] text-white' },
  asset: { label: 'Asset', tone: 'bg-[#eef2f7] text-[#3f5a78]' },
  maintenance: { label: 'Maintenance', tone: 'bg-[#fdf3e3] text-[#8b6f4e]' },
};

/**
 * The kinds of record that come from the books rather than from a person.
 *
 * They are filterable too — "show me only the assets" is a fair question — so
 * they have names of their own.
 */
export const BOOK_KINDS = ['Asset', 'Maintenance'];

/**
 * The kinds a person may pick when writing an entry.
 *
 * **A list to start from, not a list to be held to** — and the list the page
 * actually offers is the kinds that have been entered in the past, with these
 * underneath for the days before anything has been entered.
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
 * The IST day a moment falls on.
 *
 * **The day the outlet had, not the day the server had.** A trade finished at
 * one in the morning belongs to the previous evening.
 *
 * @param {string|Date|null} value
 * @returns {string} `YYYY-MM-DD`, or an empty string
 */
export function istDay(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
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
 * Is a day inside the range?
 *
 * **Either end may be open.** No "from" means the beginning of the record; no
 * "to" means the end of it. That is how the log is read by default — the whole
 * of it.
 *
 * @param {string|null} day — `YYYY-MM-DD`
 * @param {string} from — `YYYY-MM-DD`, or empty
 * @param {string} to — `YYYY-MM-DD`, or empty
 */
export function dayInRange(day, from, to) {
  const text = String(day || '').slice(0, 10);
  if (!text) return false;
  if (from && text < from) return false;
  if (to && text > to) return false;
  return true;
}

/**
 * Is a moment inside the range?
 *
 * @param {string|Date|null} value — a timestamp
 * @param {string} from — `YYYY-MM-DD`, or empty
 * @param {string} to — `YYYY-MM-DD`, or empty
 */
export function withinRange(value, from, to) {
  if (!value) return false;
  const day = istDay(value);
  if (!day) return false;
  return dayInRange(day, from, to);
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

/**
 * The range, as a person would say it.
 *
 * @param {string} from — `YYYY-MM-DD`, or empty
 * @param {string} to — `YYYY-MM-DD`, or empty
 */
export function rangeLabel(from, to) {
  if (!from && !to) return 'The whole record';
  if (from && to && from === to) return dayLabel(from);
  if (from && to) return `${dayLabel(from)} – ${dayLabel(to)}`;
  if (from) return `From ${dayLabel(from)}`;
  return `Up to ${dayLabel(to)}`;
}

/** A line of the log, as the page wants it. */
function line({ id, kind, sub = null, filterKind, at, enteredAt = null, title, detail = '', who = '', href = '', written = false, entry = null }) {
  return { id, kind, sub, filterKind, at, enteredAt, title, detail, who, href, written, entry };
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
 * The whole log, as one list, **latest first**.
 *
 * Four kinds of record, and no more:
 *
 *   the written entry        typed by a person — the note, the POC, the file,
 *                            and **two times**
 *   an asset came in         added to the register that day
 *   an asset's status moved  the thing's status changed that day
 *   a maintenance done       a job finished on an asset that day
 *
 * The recurring work is not here — it is on the checklists, the tasks, the
 * float and the trade, and it is tracked there.
 *
 * The list is ordered by **when it happened** (the owner chose this over the
 * time it was written down), and each written entry still carries the time it
 * was typed, so both are on the line.
 *
 * @param {object} sources — the rows, each already read from its table
 * @returns {Array<object>}
 */
export function buildRecords(sources = {}) {
  const records = [];

  // The assets that came in — added to the register that day.
  for (const asset of sources.assets || []) {
    if (!asset.created_at) continue;
    records.push(line({
      id: `asset:${asset.id}`,
      kind: 'asset',
      sub: 'in',
      filterKind: 'Asset',
      at: new Date(asset.created_at),
      title: `${asset.name || 'Asset'} came in`,
      detail: assetDetail(asset),
      who: '',
      href: `/operations/assets/${asset.asset_number || asset.id}`,
    }));
  }

  // The assets whose status moved.
  for (const change of sources.assetChanges || []) {
    if (!change.created_at) continue;
    const name = change.asset_name || change.asset_id || 'Asset';
    records.push(line({
      id: `assetchange:${change.id}`,
      kind: 'asset',
      sub: 'status',
      filterKind: 'Asset',
      at: new Date(change.created_at),
      title: `${name} — status changed`,
      detail: [change.previous_value || 'nothing', '→', change.new_value || 'nothing'].join(' '),
      who: change.performed_by || '',
      href: `/operations/assets/${change.asset_id}`,
    }));
  }

  // The maintenance that was completed on an asset.
  for (const done of sources.completions || []) {
    if (!done.timestamp) continue;
    const asset = done.asset_name || done.asset_serial || 'an asset';
    records.push(line({
      id: `completion:${done.id}`,
      kind: 'maintenance',
      filterKind: 'Maintenance',
      at: new Date(done.timestamp),
      title: `Maintenance completed — ${asset}`,
      detail: completionDetail(done),
      who: done.user_name || '',
      href: done.job_id ? `/operations/maintenance/${done.job_id}` : '/operations/maintenance',
    }));
  }

  // And the written entries — the only lines anybody typed.
  for (const entry of sources.entries || []) {
    records.push(line({
      id: `entry:${entry.id}`,
      kind: 'entry',
      filterKind: entry.activity_type || 'Note',
      at: entry.activity_at ? new Date(entry.activity_at) : null,
      enteredAt: entry.entered_at ? new Date(entry.entered_at) : null,
      title: entry.activity_type || 'Note',
      detail: entry.note || '',
      who: entry.logged_by_name || '',
      href: '',
      written: true,
      entry,
    }));
  }

  // **Latest on top** — the latest that *happened*.
  records.sort((a, b) => {
    const ta = a.at ? new Date(a.at).getTime() : 0;
    const tb = b.at ? new Date(b.at).getTime() : 0;
    if (ta !== tb) return tb - ta;
    // Among one moment, a written entry comes first — it was written up after
    // the thing it describes, and it says so on the line.
    if (a.written !== b.written) return a.written ? -1 : 1;
    return String(a.id).localeCompare(String(b.id));
  });

  return records;
}

/**
 * **One kind is one kind, however it is spelled.**
 *
 * "Note" and "note" are one thing, and the spelling shown is the one written
 * most often — the same rule the dish names in the Sales module follow.
 *
 * @param {Array<{kind: string, count: number}>} rows
 * @returns {Array<{kind: string, count: number}>} most first
 */
export function foldKinds(rows = []) {
  const groups = new Map();
  for (const row of rows) {
    const raw = String(row.kind || '').trim();
    if (!raw) continue;
    const count = Number(row.count || 0);
    const key = raw.toLowerCase();
    const group = groups.get(key) || { spellings: new Map(), total: 0 };
    group.spellings.set(raw, (group.spellings.get(raw) || 0) + count);
    group.total += count;
    groups.set(key, group);
  }
  return [...groups.values()]
    .map(group => {
      const spellings = [...group.spellings.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      return { kind: spellings[0][0], count: group.total };
    })
    .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
}

/**
 * The kinds of record in a list, and how many of each.
 *
 * **Only the kinds that are actually there.** A filter offering a kind that
 * would show nothing is a filter that lies.
 *
 * @param {Array<object>} records
 * @returns {Array<{kind: string, count: number}>} most first
 */
export function kindCounts(records = []) {
  return foldKinds(records.map(r => ({ kind: r.filterKind, count: 1 })));
}

/**
 * The kinds to suggest when somebody is writing an entry.
 *
 * **What has been entered in the past comes first** — the floor's own
 * vocabulary, most used first — and the built-in list fills in underneath for
 * the days before anything has been entered.
 *
 * **One kind is one kind, however it is spelled.** "Note" and "note" are one
 * thing, and the spelling shown is the one written most often.
 *
 * @param {Array<{kind: string, count: number}>} used — what has been entered
 * @returns {Array<string>}
 */
export function kindSuggestions(used = []) {
  const out = [];
  const seen = new Set();
  for (const item of used) {
    const kind = (item.kind || '').trim();
    if (!kind) continue;
    const key = kind.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kind);
  }
  for (const kind of ACTIVITY_TYPES) {
    const key = kind.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kind);
  }
  return out;
}

/**
 * Keep only the records of one kind.
 *
 * @param {Array<object>} records
 * @param {string} kind — the kind to keep, or empty for all of them
 */
export function filterByKind(records = [], kind = '') {
  const wanted = String(kind || '').trim().toLowerCase();
  if (!wanted) return records;
  return records.filter(r => (r.filterKind || '').trim().toLowerCase() === wanted);
}

/**
 * A page of the log.
 *
 * **The page asked for is the page shown** — a page past the end shows the
 * last page rather than an empty screen, because a person who was on page nine
 * and has just deleted a record should not be told the log is empty.
 *
 * @param {Array<object>} records
 * @param {number} page — the page asked for, from one
 * @param {number} size — how many to a page
 */
export function paginate(records = [], page = 1, size = 10) {
  const total = records.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const from = (current - 1) * size;
  return {
    page: current,
    size,
    total,
    pages,
    from: total ? from + 1 : 0,
    to: Math.min(from + size, total),
    records: records.slice(from, from + size),
  };
}

/**
 * The log's figures.
 *
 * @param {Array<object>} records
 */
export function recordFigures(records = []) {
  return {
    entriesWritten: records.filter(r => r.kind === 'entry').length,
    assetsIn: records.filter(r => r.kind === 'asset' && r.sub === 'in').length,
    statusChanged: records.filter(r => r.kind === 'asset' && r.sub === 'status').length,
    maintenancesDone: records.filter(r => r.kind === 'maintenance').length,
  };
}

/**
 * The people who were part of the records, and what they did.
 *
 * @param {Array<object>} records
 * @returns {Array<{name: string, count: number}>} most first
 */
export function whoWasInvolved(records = []) {
  const counts = new Map();
  for (const item of records) {
    const name = (item.who || '').trim();
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
