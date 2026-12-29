/**
 * lib/cashRecord.js — the cash record: where the money was, and what the bank says.
 *
 * **A cash record is not a profit and loss statement.** A cost belongs to the
 * month it was *incurred*; cash belongs to the month it *moved*. So nothing
 * here is counted from a month because it was incurred there — it is counted
 * because the books carry a date on the money moving:
 *
 *   the day a bill was paid, the day a salary went out, the day the card
 *   machine took the money, the day a float was loaded.
 *
 * **What the books cannot put a date on is not counted at all** — and it is
 * named on the page instead of being quietly spread across the months. A bill
 * marked paid with no date on the payment belongs to no month, and pretending
 * otherwise would put a figure where there is not one.
 *
 * The record has five parts:
 *
 *   the opening balance   what was in the bank at the start of the month
 *   the money in          what came in
 *   the money out         what went out
 *   the closing balance   opening + in − out — what the books say
 *   the bank balance      what the owner read off his statement
 *
 * **The difference between the last two is the point of the page.** It is this
 * month's difference and not this year's, because the opening balance is the
 * bank's own figure: a month that is wrong does not make the next month wrong
 * too. The months chain — the balance at the end of one month is the opening
 * balance of the next — and a month whose opening is not on file says so
 * rather than guessing one.
 *
 * ## What is in the bank, and what is in the drawer
 *
 * The record is **the money in the bank accounts**. The till and the petty
 * float are drawers, and money in a drawer is not in the bank until it is
 * banked — and banking the till is not on record. So the day's cash takings
 * are not movements of the bank, and neither are the float's own movements.
 * The page says how much they were, so the difference can be read for what it
 * is rather than guessed at.
 *
 * ## What the platforms keep is not a movement either
 *
 * Zomato and Swiggy settle **net of their cut**, so what arrives in the bank
 * is already less than what was sold. Counting the cut again would take it
 * off twice — and the cut is a cost, not a payment, so it belongs on the
 * costs side of the books where it already lives.
 *
 * ## The owner's own lines
 *
 * The books know about the restaurant. They do not know about the platform's
 * payout, the owner's drawings, the transfers, or the money that came through
 * for somebody else. Those are the owner's own lines, and they live in
 * `cashflow_transactions` — the table that was there, and was empty.
 */

import { isBill, platformSalesForMonth, platformChargesForMonth, platformName } from './platformCharges.js';
import { settlements, byPlatform } from './platformSettlements.js';
import { isCashPayment } from './pettyCash.js';
import { isoDay } from './sales.js';
import { previousMonthKey } from './financePeriod.js';
import { readAllRows, selectRows } from './supabaseServer.js';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/**
 * The kinds of movement the record knows, in the order the page shows them.
 *
 * The key is what a movement is; the label is what the reader is told.
 */
export const CASH_KINDS = {
  takings: 'Card and UPI takings',
  bills: 'Bills paid',
  salary: 'Staff salary',
  petty: 'The petty float',
  own: 'Your own lines',
};

/** The two directions money moves in. */
export const CASH_DIRECTIONS = {
  in: 'Money in',
  out: 'Money out',
};

/** How a payment can be made — the ways the owner's own lines are marked. */
export const CASH_MODES = ['Cash', 'UPI', 'IMPS', 'NEFT', 'RTGS', 'Card', 'Cheque'];

/**
 * A line of the owner's own, checked before it is written.
 *
 * The record is a set of movements, and a movement has to say what it was,
 * which way it went, how much, and when. A line that cannot say all four is
 * refused here rather than half-written.
 *
 * @param {object} body the line as it was typed
 * @returns {{ok: true, line: object} | {ok: false, error: string}}
 */
export function ownLineFrom(body) {
  const type = body?.type === 'outflow' ? 'outflow' : body?.type === 'inflow' ? 'inflow' : null;
  if (!type) return { ok: false, error: 'Say which way the money went.' };

  const description = String(body?.description || '').trim();
  if (!description) return { ok: false, error: 'Say what the money was for.' };

  const amount = Number(body?.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'Give an amount above zero.' };
  }

  const date = isoDay(body?.date);
  if (!date) return { ok: false, error: 'Give a real date.' };

  const mode = String(body?.mode || '').trim();
  const category = String(body?.category || '').trim();

  return {
    ok: true,
    line: {
      type,
      description,
      amount: round2(amount),
      date,
      mode: mode || null,
      category: category || null,
      reference: String(body?.reference || '').trim() || null,
    },
  };
}

/**
 * The movements of one kind, in the order the page shows them.
 *
 * @param {object[]} movements
 * @param {string} kind
 */
export function movementsOfKind(movements, kind) {
  return (movements || []).filter((row) => row.kind === kind);
}

/**
 * The categories the owner has used before, most used first.
 *
 * **The list learns from the records.** A category that is typed freehand goes
 * stale — the kinds of money change — so the field offers what has been
 * entered in the past, most used first, and a new one can still be typed.
 *
 * The kinds are kept apart by direction: a kind of money coming in is not a
 * kind of money going out, and one list would offer both.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {'inflow'|'outflow'} type which way the money went
 */
export async function ownCategories(supabase, type) {
  const rows = await readAllRows((from, to) =>
    supabase
      .from('cashflow_transactions')
      .select('type, category')
      .eq('type', type)
      .range(from, to),
  );

  const counts = new Map();
  for (const row of rows || []) {
    const value = String(row.category || '').trim();
    if (!value) continue;
    counts.set(value, (counts.get(value) || 0) + 1);
  }

  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** The closed days of the month. */
function readDayClosings(supabase, period) {
  return readAllRows((from, to) =>
    supabase
      .from('day_closings')
      .select('closing_date, cash_sales, other_cash, card_sales, online_sales, system_upi')
      .gte('closing_date', period.start)
      .lte('closing_date', period.end)
      .order('closing_date')
      .range(from, to),
  );
}

/** The bills that were paid in the month, with the day they were paid. */
function readPaidBills(supabase, period) {
  return readAllRows((from, to) =>
    supabase
      .from('expenses')
      .select('id, vendor_name, category, invoice_number, amount, payment_date, payment_mode, bank_reference, source')
      .eq('payment_status', 'paid')
      .gte('payment_date', period.start)
      .lte('payment_date', period.end)
      .order('id')
      .range(from, to),
  );
}

/** The salary that went out in the month, with the day it went out. */
function readPaidSalary(supabase, period) {
  return readAllRows((from, to) =>
    supabase
      .from('payroll_line_items')
      .select('id, payroll_run_id, employee_id, total_pay, payment_status, salary_paid_date')
      .gte('salary_paid_date', period.start)
      .lte('salary_paid_date', period.end)
      .order('id')
      .range(from, to),
  );
}

/** The petty float's own entries in the month. */
function readPettyRows(supabase, period) {
  return readAllRows((from, to) =>
    supabase
      .from('petty_cash_ledger')
      .select('id, type, amount, date, description, category, payment_method, voucher_no')
      .gte('date', period.start)
      .lte('date', period.end)
      .order('id')
      .range(from, to),
  );
}

/** The owner's own lines in the month. */
function readOwnLines(supabase, period) {
  return readAllRows((from, to) =>
    supabase
      .from('cashflow_transactions')
      .select('id, type, description, category, amount, date, mode, reference, created_at')
      .gte('date', period.start)
      .lte('date', period.end)
      .order('id')
      .range(from, to),
  );
}

/** The names of the staff, so a payment names the person it was to. */
async function readPeople(supabase) {
  const { data, error } = await supabase
    .from('employees')
    .select('employee_id, name')
    .order('employee_id');
  if (error) throw error;

  const names = new Map();
  for (const row of data || []) {
    names.set(String(row.employee_id || ''), String(row.name || ''));
  }
  return names;
}

/**
 * The arithmetic of the record.
 *
 *   closing    = opening + money in − money out
 *   difference = the balance at the bank − the closing balance
 *
 * **The difference is this month's.** The opening balance is the bank's own
 * figure, so a month that is wrong does not make the next month wrong too —
 * and a month whose opening is not on file has no closing balance to work
 * out, and says so rather than guessing one.
 *
 * @param {{opening: number|null, inflow: number, outflow: number, bank: number|null}} input
 * @returns {{closing: number|null, difference: number|null}}
 */
export function recordTotals({ opening, inflow, outflow, bank }) {
  const hasOpening = opening !== null && opening !== undefined;
  const closing = hasOpening
    ? round2(Number(opening) + Number(inflow || 0) - Number(outflow || 0))
    : null;

  const hasBank = bank !== null && bank !== undefined;
  const difference = hasBank && closing !== null
    ? round2(Number(bank) - closing)
    : null;

  return { closing, difference };
}

/**
 * The movements the books know about for one month.
 *
 * Everything here carries a date on the money moving. Anything the books
 * cannot date is not here — it is in the record's list of what it does not
 * know about.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {{start: string, end: string}} period the calendar month
 * @returns {Promise<{movements: object[], drawer: object, float: object}>}
 */
export async function bookMovements(supabase, period) {
  const [days, bills, payroll, petty, people] = await Promise.all([
    readDayClosings(supabase, period),
    readPaidBills(supabase, period),
    readPaidSalary(supabase, period),
    readPettyRows(supabase, period),
    readPeople(supabase),
  ]);

  const movements = [];

  // The day's takings that went into a bank account.
  //
  // **The card money and the UPI money reach the bank; the cash does not.**
  // The till is a drawer, and banking it is not on record — so the cash
  // takings are counted as the drawer holds them, not as the bank received
  // them.
  //
  // **The online takings are the platforms' business, not ours.** Zomato and
  // Swiggy take their cut and pay us later, so what they pay is not money in
  // the bank on the day it was sold — it is money in the bank when they
  // settle. Counting it here would put it in the bank a fortnight early and
  // would count it a second time when the payout is entered.
  let drawerCash = 0;
  for (const day of days || []) {
    const cash = Number(day.cash_sales || 0) + Number(day.other_cash || 0);
    drawerCash += cash;

    const card = Number(day.card_sales || 0);
    if (card > 0) {
      movements.push({
        key: `takings:card:${day.closing_date}`,
        kind: 'takings',
        direction: 'in',
        source: 'books',
        label: 'Card takings',
        detail: 'the card machine',
        date: day.closing_date,
        mode: 'Card',
        amount: round2(card),
      });
    }

    const upi = Number(day.system_upi || 0);
    if (upi > 0) {
      movements.push({
        key: `takings:upi:${day.closing_date}`,
        kind: 'takings',
        direction: 'in',
        source: 'books',
        label: 'UPI takings',
        detail: 'collected on our own QR',
        date: day.closing_date,
        mode: 'UPI',
        amount: round2(upi),
      });
    }
  }

  // The bills that were paid.
  //
  // **A platform charge is not a bill and not a payment** — the platform has
  // already taken its share, and it never reaches the bank account. It is
  // left out here for the same reason it is off the Bills page.
  for (const bill of bills || []) {
    if (!isBill(bill)) continue;
    const amount = Number(bill.amount || 0);
    if (!amount) continue;
    movements.push({
      key: `bills:${bill.id}`,
      kind: 'bills',
      direction: 'out',
      source: 'books',
      label: String(bill.vendor_name || bill.category || 'Bill paid'),
      detail: bill.invoice_number ? `bill ${bill.invoice_number}` : String(bill.category || ''),
      date: bill.payment_date,
      mode: bill.payment_mode || null,
      reference: bill.bank_reference || null,
      amount: round2(amount),
    });
  }

  // The salary that went out.
  for (const item of payroll || []) {
    const amount = Number(item.total_pay || 0);
    if (!amount) continue;
    const name = people.get(String(item.employee_id || '')) || String(item.employee_id || 'Staff');
    movements.push({
      key: `salary:${item.id}`,
      kind: 'salary',
      direction: 'out',
      source: 'books',
      label: `Salary — ${name}`,
      detail: '',
      date: item.salary_paid_date,
      mode: 'Bank transfer',
      amount: round2(amount),
    });
  }

  // The petty float.
  //
  // **Only what left the bank is a movement.** An expense paid in cash came
  // out of the drawer, and a float that was loaded came from somewhere — the
  // till or the bank — and which one is not on record. Both stay in the
  // drawer, and the page says how much they were.
  let floatCash = 0;
  for (const row of petty || []) {
    const amount = Number(row.amount || 0);
    if (!amount) continue;

    if (row.type === 'deposit') {
      floatCash += amount;
      continue;
    }

    if (isCashPayment(row.payment_method)) {
      floatCash += amount;
      continue;
    }

    movements.push({
      key: `petty:${row.id}`,
      kind: 'petty',
      direction: 'out',
      source: 'books',
      label: String(row.description || row.category || 'Paid from the float'),
      detail: row.voucher_no ? `float ${row.voucher_no}` : 'the float',
      date: row.date,
      mode: row.payment_method || null,
      amount: round2(amount),
    });
  }

  movements.sort(byDate);

  return {
    movements,
    days: days || [],
    drawer: {
      cash: round2(drawerCash),
      float: round2(floatCash),
      days: (days || []).length,
    },
  };
}

/** The movements sorted by the day they happened, then by their key. */
function byDate(a, b) {
  const left = String(a.date || '');
  const right = String(b.date || '');
  if (left !== right) return left < right ? -1 : 1;
  return String(a.key || '').localeCompare(String(b.key || ''));
}

/**
 * The owner's own lines, as movements.
 *
 * @param {object[]} rows the rows of `cashflow_transactions`
 */
export function ownMovements(rows) {
  return (rows || []).map((row) => ({
    key: `own:${row.id}`,
    id: row.id,
    kind: 'own',
    direction: row.type === 'outflow' ? 'out' : 'in',
    source: 'own',
    label: String(row.description || ''),
    detail: String(row.category || ''),
    date: row.date,
    mode: row.mode || null,
    reference: row.reference || null,
    amount: round2(row.amount),
    editable: true,
  }));
}

/**
 * The bills that are marked paid but carry no date on the payment.
 *
 * **A bill without a date belongs to no month.** It is not spread across the
 * months and it is not left out of the count quietly — it is named, because
 * it is the largest thing the books cannot answer for.
 *
 * A platform charge is left out of the count: it is marked paid with no date
 * on purpose, because the platform takes it out of the payout rather than
 * being paid from the account.
 *
 * @param {object} supabase a Supabase service-role client
 */
export async function undatedPaidBills(supabase) {
  const rows = await selectRows(supabase, `
    select count(*)::int as n,
           coalesce(sum(amount), 0)::numeric as amount
    from public.expenses
    where payment_status = 'paid'
      and payment_date is null
      and coalesce(source, '') <> 'platform'
  `);
  const row = (rows || [])[0] || {};
  return { count: Number(row.n || 0), amount: round2(row.amount) };
}

/**
 * How many days of the month have no closing against them.
 *
 * A day with no closing has no takings on record, so the money taken that day
 * is not in the record — and the page says how many days that is.
 *
 * @param {object[]} days the closed days
 * @param {{start: string, through: string}} period the calendar month
 */
export function daysWithoutClosing(days, period) {
  const closed = new Set((days || []).map((row) => String(row.closing_date || '')));
  const start = new Date(`${period.start}T00:00:00Z`);
  const end = new Date(`${period.through}T00:00:00Z`);
  let missing = 0;
  for (let day = new Date(start); day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
    if (!closed.has(day.toISOString().slice(0, 10))) missing += 1;
  }
  return missing;
}

/**
 * The record for a month.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {{key: string, start: string, end: string, through: string}} period the calendar month
 * @param {{balances?: object, ownRows?: object[], receivables?: object}} [extra] what the caller already has
 */
export async function cashRecord(supabase, period, extra = {}) {
  const [book, ownRows, balances, undated, platformSales, platformCharges, statements, receivables] = await Promise.all([
    bookMovements(supabase, period),
    extra.ownRows ? Promise.resolve(extra.ownRows) : readOwnLines(supabase, period),
    extra.balances ? Promise.resolve(extra.balances) : readBalances(supabase),
    undatedPaidBills(supabase),
    platformSalesForMonthSafe(supabase, period.key),
    platformChargesForMonthSafe(supabase, period.key),
    settlementsForMonthSafe(supabase, period.key),
    Promise.resolve(extra.receivables || null),
  ]);

  const own = ownMovements(ownRows);
  const movements = [...book.movements, ...own].sort(byDate);

  const inflows = movements.filter((row) => row.direction === 'in');
  const outflows = movements.filter((row) => row.direction === 'out');
  const totalIn = round2(inflows.reduce((sum, row) => sum + row.amount, 0));
  const totalOut = round2(outflows.reduce((sum, row) => sum + row.amount, 0));

  // **The opening balance is the bank's own figure.** The months chain: what
  // was in the bank at the end of the month before is what was in it at the
  // start of this one. A month whose opening is not on file says so, and the
  // closing balance and the difference are not worked out from a guess.
  const previousKey = previousMonthKey(period.key);
  const previous = balances[previousKey];
  const opening = {
    amount: previous ? round2(previous.balance) : null,
    source: previous ? 'bank' : 'none',
    fromMonth: previous ? previousKey : null,
  };

  const bank = balances[period.key]
    ? {
        amount: round2(balances[period.key].balance),
        month: period.key,
        enteredAt: balances[period.key].entered_at || null,
        note: balances[period.key].note || null,
      }
    : null;

  const { closing, difference } = recordTotals({
    opening: opening.amount,
    inflow: totalIn,
    outflow: totalOut,
    bank: bank ? bank.amount : null,
  });

  // **The running balance** — what was in the bank after each movement.
  //
  // It is carried along the movements in the order they happened, so the
  // column reads as a cash book does: money in, money out, and what was left.
  // It needs the opening balance, so a month whose opening is not on file has
  // no running balance to show.
  if (opening.amount !== null) {
    let running = opening.amount;
    for (const row of movements) {
      running = round2(running + (row.direction === 'in' ? row.amount : -row.amount));
      row.balance = running;
    }
  } else {
    for (const row of movements) row.balance = null;
  }

  return {
    period,
    opening,
    inflows,
    outflows,
    movements,
    totals: { inflow: totalIn, outflow: totalOut, net: round2(totalIn - totalOut) },
    closing: { amount: closing },
    bank,
    difference,
    notes: await recordNotes({
      supabase,
      period,
      book,
      undated,
      platformSales,
      platformCharges,
      statements,
      receivables,
    }),
  };
}

/**
 * The balances the owner has entered, by month.
 *
 * @param {object} supabase a Supabase service-role client
 */
export async function readBalances(supabase) {
  const { data, error } = await supabase
    .from('cash_balances')
    .select('month, balance, note, entered_at')
    .order('month');
  if (error) throw error;

  const byMonth = {};
  for (const row of data || []) {
    byMonth[String(row.month || '')] = row;
  }
  return byMonth;
}

/** The platform's sales for the month — what was sold on them. */
async function platformSalesForMonthSafe(supabase, monthKey) {
  try {
    return await platformSalesForMonth(supabase, monthKey);
  } catch {
    return null;
  }
}

/** The platform's charges on file for the month. */
async function platformChargesForMonthSafe(supabase, monthKey) {
  try {
    return await platformChargesForMonth(supabase, monthKey);
  } catch {
    return null;
  }
}

/** The platform's own settlement statement for the month. */
async function settlementsForMonthSafe(supabase, monthKey) {
  try {
    return await settlements(supabase, monthKey);
  } catch {
    return null;
  }
}

/**
 * What the record does not know about the month.
 *
 * **A record that leaves things out silently is a record that cannot be
 * trusted.** Each of these is something the books cannot answer for, named
 * with what it is worth, so that the difference between the record and the
 * bank can be read rather than guessed at.
 *
 * @param {object} input what was found
 * @returns {Promise<object[]>}
 */
async function recordNotes({ period, book, undated, platformSales, platformCharges, statements, receivables }) {
  const notes = [];

  // Bills that were paid with no date on the payment.
  if (undated.count > 0) {
    notes.push({
      key: 'undated_bills',
      amount: undated.amount,
      count: undated.count,
      text: `₹${undated.amount.toLocaleString('en-IN')} across ${undated.count} bill(s) is marked paid but carries no date on the payment, so it is in no month.`,
    });
  }

  // The days of the month with no closing against them.
  const missingDays = daysWithoutClosing(book.days || [], period);
  if (missingDays > 0) {
    notes.push({
      key: 'missing_days',
      amount: null,
      count: missingDays,
      text: `${missingDays} day(s) of this month have no closing, so what was taken on them is not in the record.`,
    });
  }

  // The platforms: what they paid for the month's orders, and when it lands.
  //
  // **The settlement statement is the platform's own account of what it paid.**
  // When one is on file the note names the money that is on its way — the owner
  // can add it in the month it arrives, because the month the platform pays in
  // is not the month the orders were sold in.
  const statement = statements?.length ? byPlatform(statements) : null;
  if (statement) {
    for (const [key, entry] of Object.entries(statement)) {
      const paid = round2(entry.weReceive);
      if (!paid) continue;
      notes.push({
        key: `platform_${key}`,
        amount: paid,
        count: null,
        text:
          `${platformName(key)} paid ₹${paid.toLocaleString('en-IN')} for the orders sold on it this month. ` +
          `It sold ₹${round2(entry.sales).toLocaleString('en-IN')} and took ₹${round2(entry.totalDeductions).toLocaleString('en-IN')} of it. ` +
          `The money arrives a fortnight or so after the month, so it is not in this record unless you have added it.`,
      });
    }
  } else {
    const sold = platformSales
      ? Object.values(platformSales).reduce((sum, row) => sum + Number(row?.gross || 0), 0)
      : 0;
    if (sold > 0) {
      const charged = platformCharges
        ? Object.values(platformCharges).reduce((sum, row) => sum + Number(row?.amount || 0), 0)
        : 0;
      notes.push({
        key: 'platform',
        amount: round2(sold),
        count: null,
        text: charged > 0
          ? `₹${sold.toLocaleString('en-IN')} was sold on the platforms this month. They settle a fortnight later, so what they paid is not in the record unless you have added it.`
          : `₹${sold.toLocaleString('en-IN')} was sold on the platforms this month, and their cut is not on file either. What they paid is not in the record unless you have added it.`,
      });
    }
  }

  // The cash that is in the drawer rather than in the bank.
  if (book.drawer.cash > 0) {
    notes.push({
      key: 'drawer',
      amount: book.drawer.cash,
      count: null,
      text: `₹${book.drawer.cash.toLocaleString('en-IN')} was taken in cash this month. It is in the till, not the bank, and banking the till is not on record.`,
    });
  }

  // The float's own movements — inside the drawer.
  if (book.drawer.float > 0) {
    notes.push({
      key: 'float',
      amount: book.drawer.float,
      count: null,
      text: `₹${book.drawer.float.toLocaleString('en-IN')} moved through the petty float this month. It stayed in the drawer.`,
    });
  }

  // The money owed by customers — expected, not received.
  const owed = Number(receivables?.totals?.outstanding || 0);
  if (owed > 0) {
    notes.push({
      key: 'owed',
      amount: round2(owed),
      count: receivables?.totals?.invoiceCount || null,
      text: `₹${owed.toLocaleString('en-IN')} is owed by customers now. When it comes in it is not in this record unless you add it.`,
    });
  }

  return notes;
}
