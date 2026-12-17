/**
 * lib/monthOnMonth.js — one month against the month before it.
 *
 * This is not "how is this month going against what we expected" — that is
 * `lib/financeForecast.js`, and the Costs & Expenses page. This is the other
 * question, the one an owner asks after a month is over: **what changed since
 * last month, and where did the money go?**
 *
 * ## A supplier's cost is what it cost us, not what it billed
 *
 * A supplier's cost for a month is their **invoices** — what they billed —
 * plus any standing cost of theirs that has **not been invoiced yet**.
 *
 * The second half matters more than it looks. The rent is ₹2,62,663 a month
 * whether or not the invoice has arrived, and the books carry it either way
 * (`monthCosts()` counts the expected amount where the invoice is missing).
 * Without it, a supplier whose bill is late looks like a supplier who stopped
 * costing us anything — and the biggest "saving" on the page would be a bill
 * that had not arrived yet. That is exactly the false saving this page
 * exists to prevent.
 *
 * A standing cost is a **category** — "Outlet Rent" — and the invoice that
 * covers it names the supplier who sent it. The most recent invoice for that
 * category is the one that says who the supplier is, so the rent stays under
 * the landlord's name in the months when their invoice has not landed.
 *
 * ## A change has to matter twice
 *
 * A supplier is flagged when the change is **over 10%** *and* **over ₹5,000**.
 * Either on its own is too noisy: a bill that goes from ₹943 to ₹3,000 is a
 * 218% change and worth nothing, and a ₹20,000 bill that moves by ₹2,000 is
 * worth a glance. Both together point at the changes worth chasing — on the
 * books at the moment, 20 of 45 suppliers move by more than 10% in a month,
 * and only two of those move by less than ₹5,000.
 *
 * ## The movers are ranked by money, not by percentage
 *
 * A bill that triples from ₹900 to ₹2,700 is not the story of the month.
 * ₹1,11,616 of extra flour is. So the list is ordered by how much money
 * moved, and the percentage is beside it.
 *
 * ## The months compared are whole months
 *
 * The dashboard compares months that have **ended**. A month that is still
 * running would be measured against a full one, and the numbers would be
 * saying nothing — which is what the Costs & Expenses page is for.
 */

import { readAllRows } from './supabaseServer.js';
import { financePeriod, monthLabel, previousMonthKey } from './financePeriod.js';
import {
  expensesInWindow,
  fixedCosts,
  monthlyAmount,
  monthAmount,
  notExpectedIn,
  pettyCashInWindow,
} from './financeCosts.js';
import { cycleEndingIn, salaryForCycle } from './financeSalary.js';
import { vendorNameKey } from './vendorName.js';

/** A change has to be over this percentage, and over the money, to be flagged. */
export const DEFAULT_CHANGE_PERCENT = 10;
export const DEFAULT_CHANGE_AMOUNT = 5000;

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/**
 * The key a supplier is grouped under — one supplier, however it is spelled.
 *
 * The same key `lib/debitNotes.js` groups by, so the Bills page and this one
 * call the same supplier the same thing.
 *
 * @param {string} name
 * @returns {string}
 */
export function supplierKey(name) {
  const raw = String(name || '').trim();
  return vendorNameKey(raw) || raw.toLowerCase();
}

/**
 * The supplier that bills a category.
 *
 * The most recent invoice for that category is the one that says who the
 * supplier is. Without an invoice anywhere, the standing cost's own name is
 * the best we have.
 *
 * @param {object[]} rows every fixed-cost row on record
 * @param {string} category
 * @returns {string|null}
 */
export function supplierForCategory(rows, category) {
  const key = String(category || '').trim().toLowerCase();
  let best = null;

  for (const row of rows || []) {
    if (String(row.category || '').trim().toLowerCase() !== key) continue;
    const name = String(row.vendor_name || '').trim();
    if (!name) continue;
    const when = String(row.invoice_date || row.created_at || '');
    if (!best || when > best.when) best = { name, when };
  }

  return best?.name || null;
}

/**
 * What each supplier cost a month.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {object} period the calendar month
 * @returns {Promise<{suppliers: Map<string, object>, petty: number}>}
 */
export async function monthSuppliers(supabase, period) {
  const [rows, standing, fixedHistory, pettyRows] = await Promise.all([
    expensesInWindow(supabase, period, undefined, { includeUndated: true }),
    fixedCosts(supabase),
    readAllRows((from, to) =>
      supabase
        .from('expenses')
        .select('vendor_name, category, invoice_date, created_at')
        .eq('cost_type', 'fixed')
        .order('id')
        .range(from, to)
    ),
    pettyCashInWindow(supabase, period),
  ]);

  const suppliers = new Map();

  const add = (name, amount, part, label) => {
    const key = supplierKey(name);
    if (!key) return;
    const line =
      suppliers.get(key) || {
        key,
        name: String(name || '').trim() || 'Unknown supplier',
        billed: 0,
        expected: 0,
        total: 0,
        notInvoiced: [],
      };

    if (part === 'expected') {
      line.expected = round2(line.expected + amount);
      if (label) line.notInvoiced.push({ name: label, amount: round2(amount) });
    } else {
      line.billed = round2(line.billed + amount);
    }

    line.total = round2(line.billed + line.expected);
    suppliers.set(key, line);
  };

  // The invoices, by the supplier who sent them.
  for (const row of rows) {
    add(row.vendor_name, monthAmount(row), 'billed');
  }

  // The standing costs whose invoice has not arrived yet. They are still costs
  // of the month, and they belong to the supplier who bills them — so the rent
  // stays under the landlord's name in the months their bill is late.
  //
  // **A cost that is not expected in this month carries nothing** — the month
  // is not waiting for a bill that is not coming, and the rows here have to
  // add up to the same house total the P&L counts.
  for (const cost of standing) {
    const category = String(cost.category || cost.name || '').trim().toLowerCase();
    const invoiced = rows.some(
      (row) =>
        row.cost_type === 'fixed' &&
        String(row.category || '').trim().toLowerCase() === category
    );
    if (invoiced) continue;
    if (notExpectedIn(cost, period.key)) continue;

    const supplier = supplierForCategory(fixedHistory, cost.category || cost.name) || cost.name;
    add(supplier, monthlyAmount(cost), 'expected', cost.name);
  }

  // The cash float is a cost, but it is not a supplier's bill — it is kept
  // apart so the supplier list and the month's total still agree.
  const petty = round2(
    (pettyRows || [])
      .filter((row) => row.type === 'expense')
      .reduce((sum, row) => sum + Number(row.amount || 0), 0)
  );

  return { suppliers, petty };
}

/**
 * A month's costs, and the suppliers behind them.
 *
 * The total is the house total — `monthCosts()` counts the same things the
 * P&L counts — so the page and the P&L can never disagree about a month.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {object} period the calendar month
 */
export async function monthCostSummary(supabase, period) {
  const { suppliers, petty } = await monthSuppliers(supabase, period);

  const billed = [...suppliers.values()].reduce((sum, line) => sum + line.billed, 0);
  const expected = [...suppliers.values()].reduce((sum, line) => sum + line.expected, 0);

  return {
    suppliers,
    billed: round2(billed),
    expected: round2(expected),
    petty,
    total: round2(billed + expected + petty),
  };
}

/**
 * How much a figure moved, and whether the move is worth chasing.
 *
 * A change has to matter twice: over the percentage **and** over the money.
 * A supplier that has just come on the books has no percentage — there is
 * nothing to compare it with — so the money decides on its own.
 *
 * @param {number} current what it is now
 * @param {number} previous what it was
 * @param {{percent?: number, amount?: number}} [options]
 */
export function changeOf(current, previous, options = {}) {
  const percent = options.percent ?? DEFAULT_CHANGE_PERCENT;
  const amount = options.amount ?? DEFAULT_CHANGE_AMOUNT;

  const change = round2(Number(current || 0) - Number(previous || 0));
  const percentChange = previous ? round2((change / previous) * 100) : null;

  let kind = 'flat';
  if (!previous && current) kind = 'new';
  else if (previous && !current) kind = 'stopped';
  else if (change > 0) kind = 'up';
  else if (change < 0) kind = 'down';

  const big =
    Math.abs(change) >= amount &&
    (percentChange === null ? true : Math.abs(percentChange) >= percent);

  return { change, percentChange, kind, big };
}

/**
 * Every supplier, this month against last month.
 *
 * The order is by how much **money** moved, because that is what the owner
 * is chasing. The percentage is beside it, not in front of it.
 *
 * @param {Map<string, object>} current
 * @param {Map<string, object>} previous
 * @param {{percent?: number, amount?: number}} [options]
 */
export function compareSuppliers(current, previous, options = {}) {
  const keys = new Set([...(current?.keys() || []), ...(previous?.keys() || [])]);
  const rows = [];

  for (const key of keys) {
    const now = current?.get(key);
    const then = previous?.get(key);
    const currentTotal = now?.total || 0;
    const previousTotal = then?.total || 0;

    rows.push({
      key,
      name: (now?.name || then?.name || 'Unknown supplier').trim(),
      previous: previousTotal,
      current: currentTotal,
      billed: now?.billed || 0,
      expected: now?.expected || 0,
      notInvoiced: now?.notInvoiced || [],
      previousNotInvoiced: then?.notInvoiced || [],
      ...changeOf(currentTotal, previousTotal, options),
    });
  }

  rows.sort(
    (a, b) => Math.abs(b.change) - Math.abs(a.change) || a.name.localeCompare(b.name)
  );

  return rows;
}

/**
 * The sales of a month.
 *
 * The sales the finance pages show are **net sales** — the Petpooja Executive
 * Sales Summary, net of GST and with cancelled bills removed. The order
 * ledger is the gross bill, and the two are never mixed.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {string} key 'YYYY-MM'
 */
export async function monthRevenue(supabase, key) {
  const { data } = await supabase
    .from('finance_monthly_revenue')
    .select('*')
    .eq('month', key)
    .maybeSingle();

  if (!data) {
    return { onRecord: false, total: 0, breakdown: { dine_in: 0, pick_up: 0, delivery: 0 } };
  }

  return {
    onRecord: true,
    total: Number(data.total || 0),
    breakdown: {
      dine_in: Number(data.dine_in || 0),
      pick_up: Number(data.pick_up || 0),
      delivery: Number(data.delivery || 0),
    },
    complete: data.is_complete === true,
    asOf: data.window_end || null,
  };
}

/**
 * The staff salary of a month.
 *
 * The pay cycle that **ends** in the month is the one that counts, because
 * that is when the salary is paid — the same rule the Costs page and the P&L
 * use.
 *
 * A month whose payroll was never run has no actual figure, only a forecast.
 * The forecast is a modelled number, so it is marked as one and the two
 * months are not added up with it in.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {string} key 'YYYY-MM'
 */
export async function monthSalary(supabase, key) {
  const cycle = cycleEndingIn(key);
  if (!cycle) return { onRecord: false, state: 'none', amount: 0, cycle: null };

  const salary = await salaryForCycle(supabase, cycle);

  return {
    onRecord: salary.state === 'actual',
    state: salary.state,
    amount: round2(salary.amount || 0),
    cycle,
    employeeCount:
      salary.state === 'actual' ? salary.actual?.employeeCount : salary.forecast?.employeeCount,
  };
}

/**
 * What the comparison says, in a sentence.
 *
 * The question the owner is really asking is whether the extra cost was
 * earned by the extra sales, or whether it was spent for nothing. So the
 * line says which of those two it looks like.
 *
 * @param {{costChange: number, costPercent: number|null,
 *          revenueChange: number, revenuePercent: number|null,
 *          shareCurrent: number|null, sharePrevious: number|null}} figures
 * @returns {string}
 */
export function verdictLine(figures) {
  const {
    costChange = 0,
    costPercent = null,
    revenueChange = 0,
    revenuePercent = null,
  } = figures || {};

  const costRate = costPercent === null ? null : Math.abs(costPercent);
  const salesRate = revenuePercent === null ? null : Math.abs(revenuePercent);

  const costUp = costChange > 0;
  const costDown = costChange < 0;
  const salesUp = revenueChange > 0;
  const salesDown = revenueChange < 0;

  if (costUp && salesUp) {
    if (costRate !== null && salesRate !== null && costRate > salesRate) {
      return 'Costs rose faster than sales — the extra costs were not paid for by the extra sales.';
    }
    return 'Costs and sales both rose, and the costs rose more slowly — the month earned more than the one before.';
  }
  if (costUp && salesDown) {
    return 'Costs rose while sales fell. This is the month to look at closely.';
  }
  if (costDown && salesUp) {
    return 'Sales rose while costs fell — the month earned more than the one before.';
  }
  if (costDown && salesDown) {
    return 'Costs and sales both fell — the month earned less than the one before.';
  }
  if (costUp) return 'Costs rose. The sales for this month are not on record to weigh them against.';
  if (costDown) return 'Costs fell.';
  return 'The month’s costs are the same as the month before.';
}

/**
 * One month against the month before it — the whole comparison.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {object} period the calendar month being looked at
 * @param {{percent?: number, amount?: number}} [options]
 */
export async function monthOverMonth(supabase, period, options = {}) {
  const percent = options.percent ?? DEFAULT_CHANGE_PERCENT;
  const amount = options.amount ?? DEFAULT_CHANGE_AMOUNT;

  const previousKey = previousMonthKey(period.key);
  const previousPeriod = financePeriod(previousKey);

  const [current, previous, revenueCurrent, revenuePrevious, salaryCurrent, salaryPrevious] =
    await Promise.all([
      monthCostSummary(supabase, period),
      monthCostSummary(supabase, previousPeriod),
      monthRevenue(supabase, period.key),
      monthRevenue(supabase, previousKey),
      monthSalary(supabase, period.key),
      monthSalary(supabase, previousKey),
    ]);

  const rows = compareSuppliers(current.suppliers, previous.suppliers, { percent, amount });
  const movers = rows.filter((row) => row.big);

  const costsChange = changeOf(current.total, previous.total);
  const revenueChange = changeOf(revenueCurrent.total, revenuePrevious.total);
  const salaryChange = changeOf(salaryCurrent.amount, salaryPrevious.amount);

  // Costs as a share of the sales they served — the one figure that says
  // whether the month earned its keep.
  const shareCurrent = revenueCurrent.onRecord && revenueCurrent.total
    ? round2((current.total / revenueCurrent.total) * 100)
    : null;
  const sharePrevious = revenuePrevious.onRecord && revenuePrevious.total
    ? round2((previous.total / revenuePrevious.total) * 100)
    : null;

  // The two months can only be added up with the salary in them when the
  // payroll was actually run for both. A forecast is a modelled number.
  const salaryComparable = salaryCurrent.onRecord && salaryPrevious.onRecord;
  const withSalary = salaryComparable
    ? {
        current: round2(current.total + salaryCurrent.amount),
        previous: round2(previous.total + salaryPrevious.amount),
        ...changeOf(current.total + salaryCurrent.amount, previous.total + salaryPrevious.amount),
      }
    : null;

  return {
    period: { key: period.key, label: period.label, start: period.start, end: period.end },
    previous: previousPeriod,
    flags: { percent, amount },
    // Nothing on record for a month is not the same as a month that cost
    // nothing. The page says which of the two it is looking at.
    empty: current.total === 0 && !revenueCurrent.onRecord,
    previousEmpty: previous.total === 0 && !revenuePrevious.onRecord,
    costs: {
      current: { billed: current.billed, expected: current.expected, petty: current.petty, total: current.total },
      previous: { billed: previous.billed, expected: previous.expected, petty: previous.petty, total: previous.total },
      change: costsChange.change,
      percent: costsChange.percentChange,
    },
    revenue: {
      current: revenueCurrent,
      previous: revenuePrevious,
      change: revenueChange.change,
      percent: revenueChange.percentChange,
    },
    salary: {
      current: salaryCurrent,
      previous: salaryPrevious,
      change: salaryChange.change,
      percent: salaryChange.percentChange,
      comparable: salaryComparable,
    },
    withSalary,
    costShare: { current: shareCurrent, previous: sharePrevious },
    suppliers: { rows, movers },
    verdict: verdictLine({
      costChange: costsChange.change,
      costPercent: costsChange.percentChange,
      revenueChange: revenueChange.change,
      revenuePercent: revenueChange.percentChange,
    }),
  };
}
