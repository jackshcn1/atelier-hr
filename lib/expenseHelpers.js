/**
 * lib/expenseHelpers.js — the one place that knows what an expense row is.
 *
 * Three things were broken before this file existed, and all three failed
 * silently at the database rather than in the browser:
 *
 *   - the manual entry form sent `vendor_id`, a column the table has never
 *     had, so every hand-written expense was rejected outright;
 *   - it never sent `cost_type`, which the table requires, so the insert
 *     failed even after the vendor was fixed;
 *   - it sent an empty string where a date belongs, and "" is not a date.
 *
 * So the writable columns are listed once, here, and every write goes
 * through `cleanExpense()`. A field that is not on the list is dropped
 * instead of breaking the insert, and the values are put into the same
 * vocabulary the Petpooja parser uses.
 */

// The columns a person is allowed to fill in. Anything else is dropped.
const WRITABLE = [
  'category',
  'cost_type',
  'entry_type',
  'status',
  'amount',
  'debit_note',
  'vendor_name',
  'invoice_number',
  'invoice_date',
  'description',
  'payment_status',
  'payment_date',
  'payment_mode',
  'bank_reference',
  'invoice_attachment',
];

// The payment states, spelled one way everywhere.
export const PAID = 'paid';
export const UNPAID = 'unpaid';

/**
 * Put a payment state into the house vocabulary.
 *
 * Petpooja writes "Paid" and "Unpaid"; the old manual form wrote "due".
 * All three mean the same thing here.
 */
export function normalizePaymentStatus(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return UNPAID;
  if (raw === 'paid' || raw === 'settled' || raw === 'cleared') return PAID;
  return UNPAID;
}

/**
 * Where a bill came from, in words a person reads.
 *
 * The source is what decides who may mark the bill paid — a bill on the
 * accountant's sheet is marked paid from the books, a bill from Petpooja is
 * marked paid in Petpooja — so it is said in words wherever a bill is shown.
 *
 * @param {string} source
 * @returns {string}
 */
export function sourceText(source) {
  if (source === 'sheet') return 'The accountant’s sheet';
  if (source === 'petpooja') return 'Petpooja';
  if (source === 'manual') return 'Typed in by hand';
  return 'An earlier import';
}

/**
 * A date field.
 *
 * An empty string means "not filled in", not the year zero. A value that is
 * not a date at all is dropped rather than sent on to be rejected.
 */
export function cleanDate(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  return raw;
}

/** A number, or null when the field is not a number. */
export function cleanNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** A trimmed string, or null when it is empty. */
function cleanText(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  return raw === '' ? null : raw;
}

/**
 * The supplier name, cleaned up.
 *
 * The Petpooja exports write the supplier with a tag in brackets — and they
 * do **not** always write the same one: the purchase report writes
 * "Ambrosia - The Classic Bakehouse [Supplier]" and the purchase list writes
 * "A J AGENCIES [Vendor]". The tag is noise, and the two spellings are one
 * supplier — so both are reduced to the same name and counted once.
 *
 * **Any** bracketed tag at the end is taken off, not just the ones we know
 * about. That is deliberate: the tag is written by a third party, and a new
 * tag must never give a bill a second identity and write it into the books
 * twice.
 */
export function cleanVendorName(value) {
  return String(value ?? '')
    .replace(/\s*\[[^\]]*\]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A bill that is already in the books, and the bill Petpooja has now.
 *
 * Petpooja is the record of the **facts** of a bill — how much, when it is
 * dated, whether it is paid. It knows nothing of how the bill is
 * **classified**, and a pull must not wipe a classification that a person or
 * the accountant made: the category is what matches a bill to its standing
 * cost (rent, pest control, power), so losing it would both change the books
 * and break that match.
 *
 * So the facts come from Petpooja and the classification is carried over. A
 * bill that has no classification yet takes the one the pull brings.
 *
 * @param {object} existing the row that is already in the books
 * @param {object} incoming the bill as Petpooja has it
 */
export function mergePetpoojaBill(existing = {}, incoming = {}) {
  const keep = (value, fallback) =>
    value === null || value === undefined || value === '' ? fallback : value;

  return {
    ...incoming,
    category: keep(existing.category, incoming.category),
    cost_type: keep(existing.cost_type, incoming.cost_type),
    entry_type: keep(existing.entry_type, incoming.entry_type),
    status: keep(existing.status, incoming.status),
    description: keep(existing.description, incoming.description),
    created_by: keep(existing.created_by, incoming.created_by),
    approved_by: keep(existing.approved_by, incoming.approved_by),
  };
}

/**
 * Turn whatever the browser sent into a row the table will accept.
 *
 * @param {object} input the request body
 * @param {object} [defaults] values to use when the body leaves them out
 */
export function cleanExpense(input = {}, defaults = {}) {
  const body = { ...defaults, ...input };
  const row = {};

  for (const column of WRITABLE) {
    if (!(column in body)) continue;
    row[column] = body[column];
  }

  row.category = cleanText(row.category) || 'Other';
  row.description = cleanText(row.description);
  row.vendor_name = cleanText(row.vendor_name);
  row.invoice_number = cleanText(row.invoice_number);
  row.payment_mode = cleanText(row.payment_mode);
  row.bank_reference = cleanText(row.bank_reference);

  // 'variable' and 'fixed' are the two kinds of cost the P&L understands.
  const costType = String(row.cost_type ?? '').trim().toLowerCase();
  row.cost_type = costType === 'fixed' ? 'fixed' : 'variable';

  row.entry_type = String(row.entry_type ?? 'actual').trim().toLowerCase() || 'actual';
  row.status = String(row.status ?? 'pending').trim().toLowerCase() || 'pending';

  const amount = cleanNumber(row.amount);
  row.amount = amount === null ? 0 : amount;

  const debitNote = cleanNumber(row.debit_note);
  row.debit_note = debitNote === null ? 0 : debitNote;

  row.invoice_date = cleanDate(row.invoice_date);
  row.payment_date = cleanDate(row.payment_date);
  row.payment_status = normalizePaymentStatus(row.payment_status);
  row.invoice_attachment = cleanAttachment(row.invoice_attachment);

  // A bill marked paid but never dated has no date of its own — the payment
  // date is the date the money left.
  if (row.payment_status === PAID && !row.payment_date) {
    row.payment_date = row.invoice_date;
  }

  return row;
}

/**
 * The link to the invoice itself.
 *
 * It is only ever a link — the file is on Drive, not here — and only ever an
 * https one. Anything else is dropped rather than stored.
 */
export function cleanAttachment(value) {
  const raw = cleanText(value);
  if (!raw) return null;
  return raw.startsWith('https://') ? raw : null;
}

/**
 * The same cleaning, but for a partial update.
 *
 * Only the fields the request actually mentions are touched. A request that
 * says "mark this bill paid" must not quietly reset the amount, the cost
 * type or the approval status of that bill.
 *
 * **A bill keeps its date.** The date may be changed to another real date —
 * that is a correction, and it is allowed — but it may not be left blank or
 * made unreadable. A bill with no date belongs to no month, so every month
 * would claim it as its own cost, and the months would no longer add up to
 * the span. The date is therefore **mandatory**: the request is refused
 * rather than accepted with the date taken away.
 *
 * The **payment** date is the other way round: a bill that has not been paid
 * has no payment date, so that one may be empty.
 *
 * @param {object} input the request body
 */
export function cleanExpensePatch(input = {}) {
  const row = {};

  for (const column of WRITABLE) {
    if (!(column in input)) continue;

    const value = input[column];

    if (column === 'invoice_date') {
      const date = cleanDate(value);
      if (!date) {
        const refused = new Error(
          'A bill keeps its date. A bill with no date belongs to no month, so every ' +
            'month would claim it. Give the date it should have.',
        );
        refused.status = 400;
        throw refused;
      }
      row[column] = date;
    } else if (column === 'payment_date') {
      row[column] = cleanDate(value);
    } else if (column === 'payment_status') {
      row[column] = normalizePaymentStatus(value);
    } else if (column === 'cost_type') {
      const costType = String(value ?? '').trim().toLowerCase();
      row[column] = costType === 'fixed' ? 'fixed' : 'variable';
    } else if (column === 'amount' || column === 'debit_note') {
      const n = cleanNumber(value);
      row[column] = n === null ? 0 : n;
    } else if (column === 'category') {
      row[column] = cleanText(value) || 'Other';
    } else if (column === 'invoice_attachment') {
      row[column] = cleanAttachment(value);
    } else if (column === 'status') {
      row[column] = String(value ?? '').trim().toLowerCase() || 'pending';
    } else if (column === 'entry_type') {
      row[column] = String(value ?? '').trim().toLowerCase() || 'actual';
    } else {
      row[column] = cleanText(value);
    }
  }

  return row;
}
