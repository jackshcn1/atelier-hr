/**
 * lib/financeBills.js — which bills a period covers, and what to say about it.
 *
 * The bills page can be looked at in two ways:
 *
 *   a **month** — the window Petpooja reports on, so the list can be set
 *     beside the same window in Petpooja and compared bill for bill;
 *
 *   a **custom period** — any span of days. A quarter, a financial year, one
 *     supplier's statement, the weeks since a price rise.
 *
 * A bill with no date belongs to no period, so it shows in "All months" only.
 *
 * The dates are compared as text, which works because they are written
 * 'YYYY-MM-DD' — in that form the text order is the date order.
 *
 * ## The two ways the list is laid out
 *
 * The same bills, in two layouts:
 *
 *   **by supplier** — who we owe, and how much, supplier by supplier. This
 *     is the list you act on.
 *
 *   **bill by bill** — one row per bill, in the order it was **entered into
 *     the books**. No supplier grouping. This is the list you check, and it
 *     answers a question the other one cannot: *when did this arrive?*
 *
 * "Entered" is not the date on the bill. A bill typed in by hand was entered
 * when it was typed; a bill from Petpooja was entered when the nightly pull
 * brought it in. Those two dates are often far apart — and a bill dated
 * ahead of today is possible, because a supplier can issue an invoice for
 * goods that have not been billed yet.
 *
 * The order matters for a second reason: two copies of the same bill sit
 * next to each other in it, so a duplicate is seen rather than hunted for.
 */

import { monthLabel, nowInIST } from './financePeriod.js';
import { normalizePaymentStatus } from './expenseHelpers.js';

// The month names, written out rather than asked of the machine — the page
// may be read on a computer set to any language, and the books are read the
// same way by everybody.
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The bills in the chosen period.
 *
 * @param {object[]} bills every bill on record
 * @param {{month?: string, from?: string, to?: string}} period
 *   `month` is 'all', a 'YYYY-MM' key, or 'custom'
 * @returns {object[]} the bills in that period
 */
export function billsInPeriod(bills, { month = 'all', from = '', to = '' } = {}) {
  const rows = bills || [];

  if (month === 'custom') {
    return rows.filter((bill) => {
      const date = String(bill.invoice_date || '').slice(0, 10);
      if (!date) return false;
      if (from && date < from) return false;
      if (to && date > to) return false;
      return true;
    });
  }

  if (month === 'all') return rows;

  return rows.filter((bill) => String(bill.invoice_date || '').slice(0, 7) === month);
}

/**
 * What the period filter is saying, in words.
 *
 * @param {{month?: string, from?: string, to?: string}} period
 */
export function periodNote({ month = 'all', from = '', to = '' } = {}) {
  if (month === 'all') return 'Every bill on record, whatever its date.';
  if (month === 'custom') {
    if (from && to) return `The bills dated ${from} to ${to}.`;
    if (from) return `The bills dated ${from} onwards.`;
    if (to) return `The bills dated up to ${to}.`;
    return 'Every bill with a date on it — set the dates to narrow it down.';
  }
  return `Only the bills dated ${monthLabel(month)} — the same window Petpooja reports on.`;
}

/**
 * The four cards at the top of the Bills page, and what each one opens.
 *
 * A card is a figure, and the reader's next question is always *which bills
 * make that up?* — so each card names the filter that finds them. The rule
 * lives here, beside the filters it drives, so the card and the list below
 * it can never disagree about what "still owed" means.
 *
 * `view` is the layout a card opens, where a card needs one. The **suppliers
 * owed** card counts suppliers, so it opens the supplier list; the other
 * three leave the reader in the layout they chose, because a bill-by-bill
 * list answers "which bills" just as well as a supplier list does.
 *
 * @type {{filter: string, view: string|null}[]}
 */
export const BILL_CARDS = [
  { filter: 'unpaid', view: null },
  { filter: 'paid', view: null },
  { filter: 'returns', view: null },
  { filter: 'owed', view: 'supplier' },
];

/**
 * Does this bill belong in the list the filter names?
 *
 * The rule is the same whichever layout the list is in, so it lives here
 * rather than in the page:
 *
 *   **not paid yet** — the bill is unpaid, and a debit note is in the list
 *     too, because goods returned to a supplier are still something the
 *     books have to account for;
 *
 *   **paid** — a bill that has been settled, and not a debit note, which is
 *     never paid;
 *
 *   **debit notes** — goods sent back to the supplier;
 *
 *   **suppliers owed** — the bills that are still open. These are the ones
 *     that keep a supplier on the list of the ones we owe, so the number of
 *     them and the number of suppliers always agree;
 *
 *   **all bills** — everything.
 *
 * @param {object} bill
 * @param {'unpaid'|'paid'|'returns'|'owed'|'all'} filter
 * @returns {boolean}
 */
export function billMatchesFilter(bill, filter = 'all') {
  const isDebitNote = Number(bill?.debit_note || 0) > 0;
  const isPaid = normalizePaymentStatus(bill?.payment_status) === 'paid';

  if (filter === 'unpaid') return isDebitNote || !isPaid;
  if (filter === 'paid') return !isDebitNote && isPaid;
  if (filter === 'returns') return isDebitNote;
  if (filter === 'owed') return !isDebitNote && !isPaid;
  return true;
}

/**
 * Does this supplier belong in the list the filter names?
 *
 * The same rule the bill list uses, seen from the supplier's side — so the
 * two layouts can never answer "who is owed?" differently.
 *
 *   **not paid yet** — the supplier has an unpaid bill, or goods sent back,
 *     because both are still something the books have to account for;
 *
 *   **paid** — the supplier has a settled bill;
 *
 *   **debit notes** — the supplier has goods sent back;
 *
 *   **suppliers owed** — the supplier has a bill still open. This is the
 *     list behind the **suppliers owed** card, and its length is that
 *     card's number;
 *
 *   **all bills** — every supplier.
 *
 * @param {object} line one supplier's line, from `dueBySupplier`
 * @param {'unpaid'|'paid'|'returns'|'owed'|'all'} filter
 * @returns {boolean}
 */
export function supplierMatchesFilter(line, filter = 'all') {
  if (filter === 'unpaid') return line.unpaidCount > 0 || line.returns > 0;
  if (filter === 'paid') return line.paid > 0;
  if (filter === 'returns') return line.returns > 0;
  if (filter === 'owed') return line.unpaidCount > 0;
  return true;
}

/**
 * What the list is showing, in words.
 *
 * The cards carry the figures; this says what the list underneath them holds
 * — how many of the period's bills, and which ones. Without it the reader
 * has to guess whether the list was narrowed.
 *
 * @param {string} filter
 * @param {'supplier'|'bills'} view
 * @param {number} shown how many are in the list
 * @param {number} total how many there are in the period
 * @returns {string}
 */
export function showingNote(filter, view, shown, total) {
  const noun = view === 'bills' ? 'bill' : 'supplier';
  if (filter === 'all') return `Showing all ${total} ${noun}s in this period.`;

  const what = {
    unpaid:
      view === 'bills'
        ? 'the ones that are not paid yet, and the goods sent back'
        : 'the ones with something still to settle',
    paid:
      view === 'bills' ? 'the ones that have been settled' : 'the ones that have been paid',
    returns:
      view === 'bills'
        ? 'the goods sent back to the suppliers'
        : 'the ones with goods sent back',
    owed:
      view === 'bills' ? 'the ones that are still open' : 'the ones with a bill still open',
  }[filter];

  if (!what) return `Showing ${shown} of ${total} ${noun}s in this period.`;
  return `Showing ${shown} of ${total} ${noun}s — ${what}.`;
}

/**
 * What to say when the list comes back empty.
 *
 * @param {string} filter
 * @param {'supplier'|'bills'} view
 * @returns {string}
 */
export function emptyNote(filter, view) {
  const bills = view === 'bills';
  if (filter === 'unpaid') return 'Every bill is paid. Nothing is outstanding.';
  if (filter === 'paid') return 'Nothing has been paid in this period.';
  if (filter === 'returns') return 'No goods were sent back in this period.';
  if (filter === 'owed') {
    return bills
      ? 'Every bill is paid. There is nothing still open.'
      : 'Every bill is paid. No supplier has a bill still open.';
  }
  return bills ? 'There are no bills in this period.' : 'There are no suppliers in this period.';
}

/**
 * The bills in the order they were entered into the books.
 *
 * `created_at` is the moment the bill came into the books — the moment it was
 * typed in, or the moment the nightly pull brought it in. It is not the date
 * on the bill, and that is the whole point of this order.
 *
 * The newest is first by default, because the question this list answers is
 * "what came in most recently?" — and a duplicate sits directly under the
 * copy it duplicates, because two copies were entered one after the other.
 *
 * Bills that entered at the very same moment — the whole batch from one
 * pull — are ordered by their id, so the order is the same every time the
 * list is read.
 *
 * @param {object[]} bills
 * @param {'newest'|'oldest'} order
 * @returns {object[]} a new array, ordered
 */
export function billsInEntryOrder(bills, order = 'newest') {
  const rows = [...(bills || [])];
  const direction = order === 'oldest' ? 1 : -1;

  rows.sort((a, b) => {
    const at = String(a?.created_at || '');
    const bt = String(b?.created_at || '');
    if (at !== bt) return at < bt ? -direction : direction;

    const aid = String(a?.id || '');
    const bid = String(b?.id || '');
    if (aid === bid) return 0;
    return aid < bid ? -direction : direction;
  });

  return rows;
}

/**
 * When a bill was entered, in words a person reads.
 *
 * The books keep the moment in UTC; the people who read them are in IST, so
 * it is shown in IST — otherwise a bill entered at half past three in the
 * morning would say so, and nobody entered it at half past three in the
 * morning.
 *
 * The shift is the same one the rest of the finance pages use, and the
 * calendar fields are read as UTC off the shifted moment. Reading them any
 * other way counts the offset twice — and the page is read in a browser
 * that may not be in IST at all.
 *
 * @param {string} value the `created_at` of the bill
 * @returns {{date: string, time: string}}
 */
export function entryStamp(value) {
  const raw = String(value || '');
  if (!raw) return { date: '—', time: '' };

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return { date: '—', time: '' };

  const ist = nowInIST(parsed);
  const day = String(ist.getUTCDate()).padStart(2, '0');
  const month = MONTH_NAMES[ist.getUTCMonth()];

  return {
    date: `${day} ${month} ${ist.getUTCFullYear()}`,
    time: `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')}`,
  };
}
