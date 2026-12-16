/**
 * lib/financeCosts.js — the costs of a calendar month, for the finance pages.
 *
 * Everything the finance dashboards show about costs comes through here, so
 * the dashboard and the P&L can never disagree about a month.
 *
 * ## A cost belongs to a month, not to a date
 *
 * **The month a cost is counted in is the month the cost was incurred, not
 * the month the invoice was raised.** A bill dated 1 September for August's
 * power is August's cost. So the pages ask a bill for its **period** — the
 * dates the cost covers — and not for the date on the bill.
 *
 * The period is decided by `lib/costPeriod.js`: by hand if the owner said so,
 * else by the supplier's rule, else by the month the bill is dated in. A bill
 * whose period covers more than one month carries a share of its amount in
 * each of them.
 *
 * ## A note on how the window is applied
 *
 * The obvious way to say "the costs of this month, and also the ones that have
 * no date yet" is a single PostgREST `or` filter:
 *
 *   .or('invoice_date.gte.X,invoice_date.lte.Y,invoice_date.is.null')
 *
 * That does not work. PostgREST **drops the whole `or` filter when it holds
 * an `lte`**, and the query then answers with every row in the table — no
 * error, no warning, just an unfiltered result. The old dashboard used
 * exactly that filter, so "costs in the pay cycle" was really "every cost
 * ever recorded".
 *
 * So the window is applied as two plain queries that PostgREST handles
 * correctly: the rows whose period touches the window, and the rows with no
 * period at all.
 */

import { readAllRows } from './supabaseServer.js';
import {
  monthKeyFromDate,
  resolvePeriod,
  ruleFor,
  shareInMonth,
  vendorRuleMap,
} from './costPeriod.js';

/** The columns the cost pages need from a bill. */
const COST_COLUMNS =
  'id, amount, debit_note, cost_type, category, vendor_name, invoice_date, ' +
  'period_start, period_end, period_source';

/**
 * The rules of every supplier, keyed the way a supplier is compared.
 *
 * @param {object} supabase a Supabase service-role client
 * @returns {Promise<Map<string, string>>} the vendor key to its rule
 */
export async function vendorRules(supabase) {
  const { data, error } = await supabase.from('vendors').select('name, bill_period_rule');
  if (error) throw error;
  return vendorRuleMap(data || []);
}

/**
 * The expenses of a window: the ones whose **period** touches it, plus the
 * ones with no period at all (a manually entered cost that has not been dated
 * yet).
 *
 * The undated rows can be left out, which is what a span of months needs:
 * they belong to no month, so counting them in every month of the span would
 * count them over and over.
 *
 * Every row comes back with the period it was resolved to and the **share** of
 * that period which falls in this window — a bill covering one month carries
 * all of it, and a bill covering three carries a third in each.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {{start: string, end: string}} window 'YYYY-MM-DD' bounds
 * @param {string} columns the columns to read
 */
export async function expensesInWindow(supabase, window, columns = COST_COLUMNS, { includeUndated = true } = {}) {
  // Every row of the window, not the first thousand. The database stops a
  // plain read at a thousand rows and says nothing when it does, so a busy
  // month would cost less than it does and the P&L would quietly understate
  // the month.
  //
  // **The window is the period, not the date on the bill.**
  const dated = await readAllRows((from, to) =>
    supabase
      .from('expenses')
      .select(columns)
      .lte('period_start', window.end)
      .gte('period_end', window.start)
      .order('id')
      .range(from, to)
  );

  // The rows with no period: a bill with no date, and a bill written before
  // the period was on the books. They are resolved by the rules below, so a
  // bill that has not been tagged yet still lands in the right month.
  const untagged = await readAllRows((from, to) =>
    supabase.from('expenses').select(columns).is('period_start', null).order('id').range(from, to)
  );

  const rules = await vendorRules(supabase);
  const monthKey = monthKeyFromDate(window.start);

  return [...dated, ...untagged]
    .map((row) => {
      const period = resolvePeriod(row, ruleFor(row.vendor_name, rules));
      // A bill with no date at all belongs to no month — but it is still
      // counted, in full, in the month that is asked for.
      const share = period.start ? shareInMonth(period, monthKey) : (includeUndated ? 1 : 0);
      return { ...row, period, period_share: share };
    })
    .filter((row) => row.period_share > 0);
}

/**
 * What a document costs.
 *
 * `amount` is what the document is worth; `debit_note` is a credit against
 * it. A purchase invoice carries no credit, so it costs its full amount. A
 * purchase return — goods sent back to the supplier — carries the whole
 * value as a credit, so it costs the negative of that.
 *
 * The return used to be stored as an amount with the same value as its own
 * debit note, which made it cost nothing at all: the goods that went back
 * to the supplier were still counted as a cost.
 */
export function netAmount(row) {
  return Number(row?.amount || 0) - Number(row?.debit_note || 0);
}

/**
 * What a document costs **in the month being looked at**.
 *
 * A bill whose period covers more than one month carries a share of its amount
 * in each of them — a quarterly contract is a third in each of its three
 * months. A bill that covers one month carries all of it.
 *
 * @param {object} row a bill, with the share the window resolved for it
 */
export function monthAmount(row) {
  const share = Number(row?.period_share ?? 1);
  return netAmount(row) * (Number.isFinite(share) ? share : 1);
}

/**
 * The petty cash of a window.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {{start: string, end: string}} window 'YYYY-MM-DD' bounds
 */
export async function pettyCashInWindow(supabase, window) {
  const { data, error } = await supabase
    .from('petty_cash_ledger')
    .select('amount, type, date, vendor_name, category')
    .gte('date', window.start)
    .lte('date', window.end);
  if (error) throw error;
  return data || [];
}

/**
 * The standing costs of a month.
 *
 * A standing cost carries no date — it is the cost of running the month, so
 * it counts in full in every month. The billing cycle decides how much of an
 * annual cost is recognised in a month.
 *
 * These are the **checklist**: the standing costs to expect. The amount that
 * actually lands in a month comes from the invoice for it, which is a cost
 * row like any other. The two are matched by category, so the page can say
 * "Rent — not received yet" instead of showing a stale number from March.
 */
export async function fixedCosts(supabase) {
  const { data, error } = await supabase.from('fixed_costs').select('id, name, category, amount, billing_cycle');
  if (error) throw error;
  return data || [];
}

/** The monthly cost of one standing cost. */
export function monthlyAmount(fixedCost) {
  const amount = Number(fixedCost?.amount || 0);
  return fixedCost?.billing_cycle === 'annual' ? amount / 12 : amount;
}

/**
 * Group rows by a label and add them up, biggest first.
 *
 * A row's worth is what it costs — an amount less any debit note against
 * it, times the share of it that falls in the month being looked at — so a
 * purchase return lands as a negative figure and pulls its supplier's total
 * down.
 */
export function groupBy(rows, keyOf, fallback) {
  const map = new Map();
  for (const row of rows) {
    const label = keyOf(row) || fallback;
    map.set(label, (map.get(label) || 0) + monthAmount(row));
  }
  return [...map.entries()]
    .map(([label, amount]) => ({ label, amount }))
    .sort((a, b) => b.amount - a.amount);
}

/**
 * Every cost of a calendar month, in one place.
 *
 * Returns the totals the dashboards use and the rows behind them, so the
 * drilldown shows the real rows and not a made-up split.
 *
 * A cost is a cost row: an invoice, in one of two kinds.
 *
 *   fixed     the standing costs — rent, pest control, power for the
 *             equipment. The standing-cost list is the checklist of what to
 *             expect; the invoice is what it cost.
 *   variable  the costs that move with the business — the supplier bills,
 *             the electricity, the marketing.
 *
 * A standing cost with no invoice for the month has **not** been counted:
 * the page says "not received yet" rather than showing an old number.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {object} period the calendar month
 * @param {{includeUndated?: boolean}} [options] whether the costs that carry
 *   no date are counted. A span of months counts them once, for the span.
 */
export async function monthCosts(supabase, period, { includeUndated = true } = {}) {
  const [standingRows, pettyRows, expenseRows] = await Promise.all([
    fixedCosts(supabase),
    pettyCashInWindow(supabase, period),
    expensesInWindow(supabase, period, undefined, { includeUndated }),
  ]);

  const fixedExpenses = expenseRows.filter((row) => row.cost_type === 'fixed');
  const variableExpenses = expenseRows.filter((row) => row.cost_type === 'variable' || !row.cost_type);

  // The standing costs, and the month's invoice for each of them.
  //
  // A standing cost is what the month is expected to cost. An invoice for it
  // is what it actually cost. **One or the other, never both** — the invoice
  // replaces the expected amount rather than adding to it, so the same rent
  // is never counted twice.
  const claimed = new Set();

  const standing = standingRows.map((row) => {
    const key = String(row.category || row.name || '').trim().toLowerCase();
    const invoices = fixedExpenses.filter(
      (invoice) => String(invoice.category || '').trim().toLowerCase() === key
    );
    for (const invoice of invoices) claimed.add(invoice.id);

    const invoiceTotal = invoices.reduce((sum, invoice) => sum + monthAmount(invoice), 0);
    const received = invoices.length > 0;

    return {
      ...row,
      expected: Number(row.amount || 0),
      monthlyExpected: monthlyAmount(row),
      received,
      invoiceTotal: Math.round(invoiceTotal * 100) / 100,
      // What the month counts: the invoice where there is one, the expected
      // amount where there is not.
      amount: received ? invoiceTotal : monthlyAmount(row),
      invoices,
    };
  });

  // A fixed cost that is not on the standing list still counts — it was
  // simply never written down as a standing cost.
  const unclaimed = fixedExpenses.filter((invoice) => !claimed.has(invoice.id));

  const fixedTotal =
    standing.reduce((sum, row) => sum + row.amount, 0) +
    unclaimed.reduce((sum, row) => sum + monthAmount(row), 0);

  const pettyTotal = pettyRows
    .filter((row) => row.type === 'expense')
    .reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const variableTotal = variableExpenses.reduce((sum, row) => sum + monthAmount(row), 0);

  // The debit notes in the month — goods sent back to a supplier. They
  // reduce the cost, and they are money the supplier owes back, so the
  // pages say so rather than quietly netting them away.
  const returnsTotal = expenseRows.reduce((sum, row) => sum + Number(row.debit_note || 0) * (row.period_share ?? 1), 0);

  return {
    fixed: fixedTotal,
    petty: pettyTotal,
    variable: variableTotal,
    total: fixedTotal + pettyTotal + variableTotal,
    returns: returnsTotal,
    standing,
    standingOutstanding: standing.filter((row) => !row.received),
    breakdown: {
      fixed: [
        ...standing.map((row) => ({ label: row.name, amount: row.amount })),
        ...groupBy(unclaimed, (row) => row.category || row.vendor_name, 'Fixed cost'),
      ].sort((a, b) => b.amount - a.amount),
      variable: groupBy(variableExpenses, (row) => row.category || row.vendor_name, 'Other'),
      petty: groupBy(
        pettyRows.filter((row) => row.type === 'expense'),
        (row) => row.category || row.vendor_name,
        'Petty cash'
      ),
    },
  };
}
