/**
 * lib/financePosition.js — where the business stands, and how much of a
 * month's picture is filled in.
 *
 * Two kinds of number live here, and they must never be mixed up:
 *
 *  1. Where things stand NOW. The money owed by customers and the money owed
 *     to suppliers are balances, not monthly flows. A bill unpaid in November
 *     is still unpaid in December, so neither figure belongs to a month —
 *     they carry forward, and the pages show them as of now.
 *
 *  2. What is on record for a month — the bills — and how much of a month's
 *     picture is actually filled in. A page that shows a profit while half
 *     its costs are missing is worse than a page that shows nothing, so the
 *     readiness check travels with the numbers and the pages say which parts
 *     are still empty.
 */

import { dueBySupplier } from './debitNotes.js';
import { isBill } from './platformCharges.js';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/**
 * Every row of a query, read in pages.
 *
 * The database answers a query with at most a thousand rows, and the bills
 * run to more than two thousand — so one plain read would quietly leave out
 * half the year.
 *
 * @param {(from: number) => object} start a query builder, given the offset
 */
async function readAllPages(start) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await start(from).order('id').range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

/**
 * The money owed by customers, as of the last pull.
 *
 * The Due Payment report lists every invoice that still has money on it, and
 * every pull of it is written down in `finance_receivable_pulls` — so the
 * page can say how fresh the picture is, and can say "nothing is owed" when
 * the last pull found no open invoice.
 *
 * The pull is the authority: it says how much was found and when. The rows
 * beside it are the breakdown, and they are only the same picture if the
 * write finished — so the two are compared, and the page says so when they
 * do not match.
 *
 * @param {object} supabase a Supabase service-role client
 */
async function currentReceivables(supabase) {
  const { data: pulls, error } = await supabase
    .from('finance_receivable_pulls')
    .select('month, pulled_at, invoice_count, outstanding')
    .order('pulled_at', { ascending: false })
    .limit(1);
  if (error) throw error;

  const pull = (pulls || [])[0] || null;

  const rows = pull
    ? await readAllPages((from) =>
        supabase
          .from('finance_receivables')
          .select('customer_name, invoice_no, remaining_amount, age_days, is_overdue')
          .eq('month', pull.month))
    : [];

  // One line per customer, biggest first.
  //
  // An invoice with no customer name on it still has an invoice number, and
  // that is what identifies it — so it is filed under its own number rather
  // than lumped in with every other unnamed invoice.
  const byCustomer = new Map();
  for (const row of rows) {
    const name = (row.customer_name || '').trim() || `Invoice ${row.invoice_no || '—'}`;
    const amount = Number(row.remaining_amount || 0);
    const line = byCustomer.get(name) || {
      customer: name,
      amount: 0,
      invoices: 0,
      overdueAmount: 0,
      oldestDays: 0,
    };
    line.amount += amount;
    line.invoices += 1;
    if (row.is_overdue) line.overdueAmount += amount;
    line.oldestDays = Math.max(line.oldestDays, Number(row.age_days || 0));
    byCustomer.set(name, line);
  }

  const customers = [...byCustomer.values()]
    .map((line) => ({
      ...line,
      amount: round2(line.amount),
      overdueAmount: round2(line.overdueAmount),
    }))
    .sort((a, b) => b.amount - a.amount);

  const invoiceCount = pull ? Number(pull.invoice_count || 0) : 0;

  return {
    customers,
    totals: {
      outstanding: round2(pull ? pull.outstanding : 0),
      overdue: round2(customers.reduce((sum, line) => sum + line.overdueAmount, 0)),
      invoiceCount,
      customerCount: customers.length,
      // When the figure was read. Null means nothing has ever been pulled.
      asOf: pull?.pulled_at || null,
      // The customer list does not match the pull — the write did not finish,
      // so the list is not the same picture as the amount above it.
      breakdownStale: rows.length !== invoiceCount,
    },
  };
}

/**
 * The money owed to suppliers, as of now.
 *
 * Every bill on record that has not been paid, whatever month it is from. A
 * bill unpaid in November is still unpaid in December, so the figure carries
 * forward instead of starting again each month.
 *
 * **A debit note — goods sent back to a supplier — comes off what is owed.**
 * But only the ones raised in the period the unpaid bills sit in: a debit note
 * in a period whose bills were already paid was already deducted from that
 * payment, so it has nothing left to reduce. The rule lives in
 * `lib/debitNotes.js`, so the panel, the Bills page and the supplier's own
 * page cannot disagree about it.
 *
 * @param {object} supabase a Supabase service-role client
 */
async function currentPayables(supabase) {
  const rows = await readAllPages((from) =>
    supabase
      .from('expenses')
      .select('vendor_name, amount, debit_note, payment_status, invoice_date')
      // A bill is unpaid unless it says otherwise. The null is spelled out
      // because "not equal to paid" says nothing at all about a bill with no
      // payment state on it — and those bills are the ones still owed.
      .or('debit_note.gt.0,payment_status.is.null,payment_status.neq.paid'));

  let unpaid = 0;
  let unpaidGross = 0;
  let billCount = 0;
  let returns = 0;
  let returnsCount = 0;
  let returnsOpen = 0;
  let returnsOpenCount = 0;
  let vendorCount = 0;

  for (const line of dueBySupplier(rows).values()) {
    returns += line.returns;
    returnsCount += line.returnsCount;
    returnsOpen += line.returnsOpen;
    returnsOpenCount += line.returnsOpenCount;
    if (line.unpaidCount === 0) continue;

    vendorCount += 1;
    billCount += line.unpaidCount;
    unpaidGross += line.unpaid;
    unpaid += line.net;
  }

  return {
    totals: {
      // What is owed: the unpaid bills, less the debit notes that come off
      // them.
      unpaid: round2(unpaid),
      // The unpaid bills, before the debit notes come off them.
      unpaidGross: round2(unpaidGross),
      billCount,
      vendorCount,
      // Every debit note on file.
      returns: round2(returns),
      returnsCount,
      // The ones that come off what is owed.
      returnsOpen: round2(returnsOpen),
      returnsOpenCount,
    },
  };
}

/**
 * Where the business stands right now.
 *
 * The money owed by customers and the money owed to suppliers are both
 * balances, so neither is scoped to a month: they carry forward, and every
 * finance page reads them from here so that no two pages can disagree.
 *
 * @param {object} supabase a Supabase service-role client
 */
export async function currentPosition(supabase) {
  const [receivables, payables] = await Promise.all([
    currentReceivables(supabase),
    currentPayables(supabase),
  ]);
  return { receivables, payables };
}

/**
 * The bills on record for one calendar month.
 *
 * This is what the readiness line counts — the bills the month has — and it
 * is deliberately not the money owed. The money owed is a balance that
 * carries forward; the bills on record for a month are that month's bills.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {{key: string, start: string, end: string}} period the calendar month
 */
export async function monthBills(supabase, period) {
  const { data, error } = await supabase
    .from('expenses')
    .select('amount, debit_note, source')
    .gte('invoice_date', period.start)
    .lte('invoice_date', period.end);
  if (error) throw error;

  let count = 0;
  let returns = 0;
  let returnsCount = 0;

  for (const row of data || []) {
    // **A platform charge is a cost, not a bill** — the platform has already
    // taken its share, so it is not one of the bills on record for the month.
    if (!isBill(row)) continue;
    const note = Number(row.debit_note || 0);
    if (note > 0) {
      returns += note;
      returnsCount += 1;
      continue;
    }
    count += 1;
  }

  return { count, returns: round2(returns), returnsCount };
}

/**
 * How much of the month's picture is actually filled in.
 *
 * Each part gets one of three states:
 *
 *   'ok'      the part is filled in
 *   'empty'   the part is missing — and the page must say so
 *   'pending' the part is on its way (a sync is running)
 *
 * @param {object} input what has been found so far
 */
export function monthReadiness({
  revenueSynced,
  revenueAsOf,
  variableBillCount,
  fixedCostCount,
  standingOutstanding = 0,
  pettyEntryCount,
  receivableCount,
  unpaidBillCount,
  salaryState,
  salaryAmount,
  salaryEmployeeCount,
  salaryCycle,
  platformCharge = null,
}) {
  const standingDetail =
    fixedCostCount === 0
      ? 'None set up'
      : standingOutstanding > 0
        ? `${standingOutstanding} of ${fixedCostCount} awaiting their invoice — expected amounts used`
        : `All ${fixedCostCount} received`;

  return [
    {
      key: 'revenue',
      label: 'Revenue',
      state: revenueSynced ? 'ok' : 'empty',
      detail: revenueSynced
        ? `Petpooja sales to ${revenueAsOf}`
        : 'Not pulled from Petpooja yet',
      missing: 'The sales figure for this month is missing.',
    },
    {
      key: 'bills',
      label: 'Bills',
      state: variableBillCount > 0 ? 'ok' : 'empty',
      detail: variableBillCount > 0 ? `${variableBillCount} bill(s) on record` : 'No bills on record',
      missing: 'No supplier bills are on record for this month.',
    },
    {
      key: 'fixed',
      label: 'Fixed costs',
      state: fixedCostCount === 0 ? 'empty' : standingOutstanding > 0 ? 'pending' : 'ok',
      detail: standingDetail,
      missing:
        fixedCostCount === 0
          ? 'No standing costs are set up, so the profit shown does not yet include rent, pest control or power.'
          : '',
    },
    {
      key: 'salary',
      label: 'Staff salary',
      state: 'ok',
      detail: `${salaryState === 'actual' ? 'Actual' : 'Forecast'} ₹${Math.round(salaryAmount).toLocaleString('en-IN')} · ${salaryEmployeeCount} on the roster`,
      missing: '',
    },
    {
      key: 'petty',
      label: 'Petty cash',
      state: pettyEntryCount > 0 ? 'ok' : 'empty',
      detail: pettyEntryCount > 0 ? `${pettyEntryCount} entr(y/ies)` : 'No entries',
      missing: 'No petty cash entries for this month.',
    },
    {
      // **What the platforms take.** Zomato and Swiggy keep a share of every
      // order sold on them, and that share is a cost. Until it is on file the
      // month's profit is too high, and the page says so rather than let the
      // reader believe it.
      key: 'platform_charges',
      label: 'Platform charges',
      state: platformCharge?.state || 'ok',
      detail: platformCharge?.detail || '',
      missing: platformCharge?.missing || '',
    },
    {
      key: 'receivables',
      label: 'Money owed by customers',
      state: receivableCount > 0 ? 'ok' : 'pending',
      detail: receivableCount > 0 ? `${receivableCount} open invoice(s)` : 'Waiting for the next sync',
      missing: '',
    },
    {
      key: 'payables',
      label: 'Money owed to suppliers',
      state: unpaidBillCount > 0 ? 'ok' : 'empty',
      detail: unpaidBillCount > 0 ? `${unpaidBillCount} unpaid bill(s)` : 'Nothing unpaid',
      missing: '',
    },
  ];
}
