/**
 * lib/logbook.js — the rules of the logbook.
 *
 * The logbook is **a reading of the day, not a second place where the day is
 * written down.** The ERP already records most of what happens in the outlet:
 * the checklists that were done, the tasks that closed, the maintenance that
 * was raised and finished, the feedback given on the floor, the cash in and
 * out of the float. Nothing is copied into the logbook — it is read from the
 * books that already hold it, and laid out in one place.
 *
 * ## What is new
 *
 * The **written entry**. Everything else the logbook shows, the books already
 * knew. A person adds what the books do not say: what happened, who was
 * involved, a note, a comment, a photograph of the day's paper.
 *
 * So a day in the logbook is two kinds of line:
 *
 *   a thing that happened   read from the books — who did it, and when
 *   a written entry         typed by a person — the note, the POC, the file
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
  checklist: { label: 'Checklist', tone: 'bg-[#eef2f7] text-[#3f5a78]' },
  task: { label: 'Task', tone: 'bg-[#eaf4ec] text-[#3f6b4b]' },
  maintenance: { label: 'Maintenance', tone: 'bg-[#fdf3e3] text-[#8b6f4e]' },
  feedback: { label: 'Feedback', tone: 'bg-[#f4ecf7] text-[#6b4a7d]' },
  cash: { label: 'Cash', tone: 'bg-[#fdf3e3] text-[#8b6f4e]' },
  asset: { label: 'Asset', tone: 'bg-[#eef2f7] text-[#3f5a78]' },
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
 * For the columns that hold a **date and no time** — a bill's date, a
 * feedback response's date — the day is compared as a day.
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

/** A number, as money. */
export function rupees(value) {
  const n = Number(value || 0);
  const sign = n < 0 ? '-' : '';
  return `${sign}₹${Math.abs(n).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** A line of the timeline, as the page wants it. */
function line({ id, kind, at, enteredAt = null, title, detail = '', who = '', href = '', written = false, entry = null }) {
  return { id, kind, at, enteredAt, title, detail, who, href, written, entry };
}

/** What a checklist run was, in a line of text. */
function checklistDetail(run) {
  const bits = [];
  if (run.status === 'completed') bits.push('Done');
  else if (run.status === 'pending_approval') bits.push('Done — waiting for approval');
  else if (run.status === 'recheck_requested') bits.push('Asked to be checked again');
  else if (run.status === 'overdue') bits.push('Overdue');
  else if (run.status === 'missed') bits.push('Missed');
  else bits.push('Not done');
  if (run.approved_by_name) bits.push(`approved by ${run.approved_by_name}`);
  if (run.recheck_notes) bits.push(run.recheck_notes);
  if (run.department) bits.push(run.department);
  return bits.join(' · ');
}

/** What a task was, in a line of text. */
function taskDetail(task) {
  const bits = [];
  if (task.status === 'completed') bits.push('Completed');
  else if (task.status === 'in_progress') bits.push('In progress');
  else if (task.status === 'reopened') bits.push('Reopened');
  else if (task.status === 'overdue') bits.push('Overdue');
  else bits.push('Open');
  if (task.description) bits.push(task.description);
  return bits.join(' · ');
}

/**
 * The day, as one line each.
 *
 * **Everything here is read from the books** — the checklists, the tasks, the
 * maintenance, the feedback, the cash, the asset movements — **plus the
 * written entries**, which are the only lines anybody typed.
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

  // The checklists that were the day's work — done, or not done.
  for (const run of sources.checklists || []) {
    const due = run.due_at ? new Date(run.due_at) : null;
    const submitted = run.submitted_at ? new Date(run.submitted_at) : null;
    const inDay = (due && withinDay(due, win)) || (submitted && withinDay(submitted, win));
    if (!inDay) continue;
    out.push(line({
      id: `checklist:${run.id}`,
      kind: 'checklist',
      at: submitted || due,
      title: run.title || 'Checklist',
      detail: checklistDetail(run),
      who: run.submitted_by_name || '',
      href: '/checklists',
    }));
  }

  // The tasks that moved that day.
  for (const task of sources.tasks || []) {
    const completed = task.completed_at ? new Date(task.completed_at) : null;
    const created = task.created_at ? new Date(task.created_at) : null;
    const inDay = (completed && withinDay(completed, win)) || (created && withinDay(created, win));
    if (!inDay) continue;
    out.push(line({
      id: `task:${task.id}`,
      kind: 'task',
      at: completed || created,
      title: task.title || 'Task',
      detail: taskDetail(task),
      who: task.completed_by_name || task.created_by || '',
      href: '/tasks',
    }));
  }

  // Every change made to a task — the finer grain of the same story.
  for (const log of sources.taskLogs || []) {
    const at = log.created_at ? new Date(log.created_at) : null;
    if (!at || !withinDay(at, win)) continue;
    out.push(line({
      id: `tasklog:${log.id}`,
      kind: 'task',
      at,
      title: log.action || 'Task updated',
      detail: log.details || '',
      who: log.actor_name || '',
      href: '/tasks',
    }));
  }

  // The maintenance raised that day.
  for (const job of sources.jobs || []) {
    const at = job.requested_at ? new Date(job.requested_at) : null;
    if (!at || !withinDay(at, win)) continue;
    out.push(line({
      id: `job:${job.id}`,
      kind: 'maintenance',
      at,
      title: job.service_type || 'Maintenance',
      detail: [job.asset_serial || job.asset_name || '', job.status || ''].filter(Boolean).join(' · '),
      who: job.requested_by || '',
      href: `/operations/maintenance/${job.id}`,
    }));
  }

  // Every move a maintenance job made — who took it, who finished it.
  for (const log of sources.jobLogs || []) {
    const at = log.timestamp ? new Date(log.timestamp) : null;
    if (!at || !withinDay(at, win)) continue;
    out.push(line({
      id: `joblog:${log.id}`,
      kind: 'maintenance',
      at,
      title: log.action || 'Maintenance',
      detail: [log.comment || '', log.details || ''].filter(Boolean).join(' · '),
      who: log.user_name || '',
      href: log.job_id ? `/operations/maintenance/${log.job_id}` : '/operations/maintenance',
    }));
  }

  // The feedback written on the floor that day.
  for (const fb of sources.feedback || []) {
    if (!onDay(fb.response_date, win.day)) continue;
    out.push(line({
      id: `feedback:${fb.id}`,
      kind: 'feedback',
      // A feedback answer carries a date and no time, so it sits at the end of
      // the day rather than pretending to a minute it does not have.
      at: win.end,
      title: fb.bill_number ? `Bill ${fb.bill_number}` : 'Customer feedback',
      detail: [fb.waiter ? `waiter ${fb.waiter}` : '', fb.comment || ''].filter(Boolean).join(' · '),
      who: fb.entered_by || fb.waiter || '',
      href: '/customers/feedback',
    }));
  }

  // The cash in and out of the float that day.
  for (const entry of sources.petty || []) {
    const created = entry.created_at ? new Date(entry.created_at) : null;
    const inDay = (created && withinDay(created, win)) || onDay(entry.date, win.day);
    if (!inDay) continue;
    out.push(line({
      id: `cash:${entry.id}`,
      kind: 'cash',
      at: created || win.start,
      title: entry.type === 'deposit' ? 'Money into the float' : 'Money out of the float',
      detail: [entry.description || '', entry.voucher_no ? `voucher ${entry.voucher_no}` : ''].filter(Boolean).join(' · '),
      who: '',
      href: '/finance/invoice-entry/petty',
    }));
  }

  // The assets that moved.
  for (const log of sources.assetLogs || []) {
    const at = log.created_at ? new Date(log.created_at) : null;
    if (!at || !withinDay(at, win)) continue;
    out.push(line({
      id: `asset:${log.id}`,
      kind: 'asset',
      at,
      title: log.action || 'Asset updated',
      detail: [log.asset_id || '', log.notes || ''].filter(Boolean).join(' · '),
      who: log.performed_by || '',
      href: log.asset_id ? `/operations/assets/${log.asset_id}` : '/operations/assets',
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
 * `orders` is the day's trade, worked out by Postgres (the ledger is far too
 * big to count through the normal API). It is the **gross** — what the
 * customer paid — because that is what the order ledger holds. The Finance
 * pages show net sales; the two are never added together and never swapped.
 *
 * @param {string} day
 * @param {object} sources — the same rows the timeline is built from
 * @param {{count: number, gross: number}|null} orders
 */
export function dayFigures(day, sources = {}, orders = null) {
  const win = istDayWindow(day);
  const timeline = win ? dayTimeline(day, sources) : [];

  const checklists = timeline.filter(l => l.kind === 'checklist');
  const tasks = timeline.filter(l => l.kind === 'task' && l.id.startsWith('task:'));
  const jobs = timeline.filter(l => l.kind === 'maintenance' && l.id.startsWith('job:'));
  const feedback = timeline.filter(l => l.kind === 'feedback');
  const cash = timeline.filter(l => l.kind === 'cash');
  const entries = timeline.filter(l => l.kind === 'entry');

  let cashIn = 0;
  let cashOut = 0;
  for (const entry of sources.petty || []) {
    if (!(entry.created_at && withinDay(new Date(entry.created_at), win)) && !onDay(entry.date, win.day)) continue;
    const amount = Number(entry.amount || 0);
    // The ledger says `deposit` for money loaded into the float and `expense`
    // for money spent out of it.
    if (entry.type === 'deposit') cashIn += amount;
    else cashOut += amount;
  }

  return {
    day: win ? win.day : null,
    orders: orders ? Number(orders.count || 0) : 0,
    sales: orders ? Number(orders.gross || 0) : 0,
    checksDone: checklists.filter(l => /Done/.test(l.detail)).length,
    checksTotal: checklists.length,
    tasksClosed: tasks.filter(l => l.detail.startsWith('Completed')).length,
    tasksTouched: tasks.length,
    jobsRaised: jobs.length,
    feedbackWritten: feedback.length,
    cashIn,
    cashOut,
    cashNet: cashIn - cashOut,
    entriesWritten: entries.length,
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
