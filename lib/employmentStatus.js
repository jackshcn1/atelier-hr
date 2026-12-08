/**
 * lib/employmentStatus.js — is this person still employed here?
 *
 * The owner asked for this, and it is one rule in one place:
 *
 *   - **An employee on notice keeps everything a regular employee has.**
 *     They are still employed here — they are serving out their notice — so
 *     they keep their access, their payslips and their variable pay.
 *   - **Their access is revoked the moment their status says they are no
 *     longer employed here** — Exited, Left, Terminated, or any other status
 *     that means they have gone.
 *
 * The rule is written as a **shortlist of the statuses that mean "still
 * employed"**, not a list of the ones that mean "gone". That way a status
 * nobody has thought of yet is treated as a leaving status, and the safe
 * answer is the one that closes the door rather than the one that opens it.
 *
 * **The database's own trigger does the same thing**, so the answer holds
 * however the row was written. The two must agree — when one changes, the
 * other changes with it. The list is the same one in both:
 *
 *     employed  →  'active', 'on-notice'
 *     gone      →  'exited', 'left', 'terminated'
 *
 * This module is **pure** — no server, no database, no secrets — so the pages
 * and the routes can both read it.
 */

/**
 * The statuses that mean the person is **still employed here**.
 *
 * Shortlist on purpose: anything not on it has gone, and the door is shut.
 */
export const EMPLOYED_STATUSES = ['active', 'on-notice'];

/**
 * The statuses that mean the person has **left**.
 *
 * They are the named leaving statuses — the ones the record writes a leaving
 * date for, and the ones the database's constraints know about.
 */
export const LEFT_STATUSES = ['exited', 'left', 'terminated'];

/**
 * Is this person still employed here?
 *
 * @param {string} status
 * @returns {boolean}
 */
export function isEmployed(status) {
  return EMPLOYED_STATUSES.includes(String(status || '').trim().toLowerCase());
}

/**
 * Has this person left?
 *
 * **Anything that is not on the employed list has.** A status nobody has
 * thought of yet is treated as a leaving status — the safe answer.
 *
 * @param {string} status
 * @returns {boolean}
 */
export function hasLeft(status) {
  return !isEmployed(status);
}

/**
 * The label each status wears on the screen.
 *
 * @type {Record<string, string>}
 */
export const STATUS_LABELS = {
  'active': 'Active Staff',
  'on-notice': 'Serving Notice Period',
  'exited': 'Exited Staff',
  'left': 'Left the Company',
  'terminated': 'Terminated',
};

/**
 * The label for a status, whatever it is.
 *
 * @param {string} status
 * @returns {string}
 */
export function statusLabel(status) {
  const key = String(status || '').trim().toLowerCase();
  return STATUS_LABELS[key] || (key ? key : '—');
}

/**
 * The short label — the one that fits in a pill on a table row.
 *
 * @type {Record<string, string>}
 */
export const STATUS_SHORT_LABELS = {
  'active': 'Active Staff',
  'on-notice': 'On Notice',
  'exited': 'Exited',
  'left': 'Left',
  'terminated': 'Terminated',
};

/**
 * The short label for a status, whatever it is.
 *
 * @param {string} status
 * @returns {string}
 */
export function statusShortLabel(status) {
  const key = String(status || '').trim().toLowerCase();
  return STATUS_SHORT_LABELS[key] || (key ? key : '—');
}

/**
 * **Does this status carry a leaving date?**
 *
 * Every status that means they have gone records the day they went, so the
 * record says when — not just that. This is the same list the database's
 * `employees_exited_has_leaving_date` constraint knows about.
 *
 * @param {string} status
 * @returns {boolean}
 */
export function carriesLeavingDate(status) {
  return LEFT_STATUSES.includes(String(status || '').trim().toLowerCase());
}

/**
 * The statuses a person may be moved to, in the order they are offered.
 *
 * The employed ones come first, then the leaving ones — so the dropdown
 * reads the way the story goes.
 */
export const STATUS_CHOICES = [
  { value: 'active', label: 'Active Staff' },
  { value: 'on-notice', label: 'Serving Notice Period' },
  { value: 'exited', label: 'Exited Staff' },
  { value: 'left', label: 'Left the Company' },
  { value: 'terminated', label: 'Terminated' },
];
