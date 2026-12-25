import { requirePermission } from '../../../../lib/access.js';
import { getSupabase, readAllRows } from '../../../../lib/supabaseServer.js';
import { financePeriod } from '../../../../lib/financePeriod.js';
import { cleanExpensePatch, normalizePaymentStatus, PAID } from '../../../../lib/expenseHelpers.js';
import { vendorNameKey } from '../../../../lib/vendorName.js';
import { periodLabel, resolvePeriod, ruleFor, vendorRuleMap } from '../../../../lib/costPeriod.js';
import { dueBySupplier, supplierDue } from '../../../../lib/debitNotes.js';
import { isBill } from '../../../../lib/platformCharges.js';

// The expenses are the bills — what the restaurant has bought and what it
// still owes for it.
//
// GET answers two questions at once:
//
//   /api/finance/expenses
//       every bill, newest first
//
//   /api/finance/expenses?view=bills
//       the bills payable: what is still unpaid, grouped by vendor, with the
//       total owed to each supplier. This is the mirror image of the money
//       owed by customers (the receivables on the cash record page).
//
//   /api/finance/expenses?month=2026-11
//       only the bills of one calendar month
//
// The write side goes through cleanExpensePatch(), so a field the table does
// not have can never break the update, and a request that says "mark this
// bill paid" does not quietly reset anything else.
export async function GET(request) {
  const { denied } = await requirePermission(request, 'enter_bills');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const params = new URL(request.url).searchParams;
    const view = params.get('view');
    const month = params.get('month');
    const status = params.get('status');
    const paymentStatus = params.get('payment_status');
    const costType = params.get('cost_type');
    const vendor = params.get('vendor');

    let query = supabase
      .from('expenses')
      .select('*')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (status) query = query.eq('status', status);
    if (costType) query = query.eq('cost_type', costType);
    if (vendor) query = query.ilike('vendor_name', `%${vendor}%`);

    // A month bounds the bill by its invoice date. The bills that have no
    // date at all are included too — a bill entered by hand without a date
    // still belongs in the books.
    let period = null;
    if (month) {
      period = financePeriod(month);
      query = query
        .gte('invoice_date', period.start)
        .lte('invoice_date', period.end);
    }

    // Every bill, not the first thousand. A plain read stops at a thousand
    // rows and says nothing when it does, so the page was quietly showing a
    // fraction of the bills and a fraction of what was owed.
    //
    // **A platform charge is a cost, not a bill** — the platform has already
    // taken its share, so there is nothing owed to it. It has a page of its
    // own, and it does not belong here.
    const rows = (await readAllRows((from, to) => query.range(from, to))).filter(isBill);

    // The payment filter is applied here rather than in the query, because
    // the values in the table have not always used the same spelling.
    const filtered = rows.filter((row) => {
      if (!paymentStatus) return true;
      return normalizePaymentStatus(row.payment_status) === paymentStatus;
    });

    // The month each bill belongs to.
    //
    // **A bill is dated when it is raised, and a cost is incurred when it
    // happens** — so the month a bill is counted in is the period it covers,
    // not the date on it. The period is resolved here, once, so the list can
    // say which month each bill falls in and the owner can see which one is
    // worth changing.
    const { data: vendorRows } = await supabase.from('vendors').select('name, bill_period_rule');
    const rules = vendorRuleMap(vendorRows || []);
    const withPeriod = filtered.map((row) => {
      const billPeriod = resolvePeriod(row, ruleFor(row.vendor_name, rules));
      return {
        ...row,
        period_label: periodLabel(billPeriod),
        period_source: billPeriod.source,
      };
    });

    if (view === 'bills') {
      return Response.json({
        success: true,
        data: {
          period: period
            ? { key: period.key, label: period.label, start: period.start, end: period.end, through: period.through }
            : null,
          vendors: billsByVendor(withPeriod),
          totals: billTotals(withPeriod),
        },
      });
    }

    return Response.json({ success: true, data: withPeriod });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

// How much is owed to each supplier, and how long it has been owed.
//
// A **debit note** — goods sent back to the supplier — comes off what is owed,
// but only the ones raised in the period the unpaid bills sit in: a debit note
// in a period whose bills were already paid was already deducted from that
// payment. The rule is in `lib/debitNotes.js`, the same one the money-owed
// panel goes by.
function billsByVendor(rows) {
  const grouped = new Map();

  for (const row of rows) {
    const name = (row.vendor_name || '').trim() || 'Unknown vendor';
    // One supplier is one supplier, however it is spelled.
    const key = vendorNameKey(name) || name.toLowerCase();
    if (!grouped.has(key)) grouped.set(key, { vendor: name, key, rows: [] });
    grouped.get(key).rows.push(row);
  }

  return [...grouped.values()]
    .map((line) => {
      const due = supplierDue(line.rows);
      const oldest = line.rows
        .filter((row) => Number(row.debit_note || 0) <= 0 && normalizePaymentStatus(row.payment_status) !== PAID)
        .map((row) => row.invoice_date)
        .filter(Boolean)
        .sort()[0];

      return {
        ...line,
        unpaid: due.unpaid,
        paid: due.paid,
        returns: due.returns,
        returnsCount: due.returnsCount,
        returnsOpen: due.returnsOpen,
        returnsOpenCount: due.returnsOpenCount,
        billCount: due.billCount,
        unpaidCount: due.unpaidCount,
        // What is owed, once the debit notes are set off.
        net: due.net,
        oldestDate: oldest || null,
        oldestDays: oldest
          ? Math.floor((Date.now() - new Date(`${oldest}T00:00:00Z`)) / 86400000)
          : 0,
      };
    })
    .sort((a, b) => b.net - a.net);
}

// The totals the bills page shows across every supplier.
//
// The same rule as everywhere else: what is owed is the unpaid bills less the
// debit notes that come off them.
function billTotals(rows) {
  const due = dueBySupplier(rows);

  let unpaid = 0;
  let paid = 0;
  let returns = 0;
  let returnsOpen = 0;
  let unpaidCount = 0;
  let billCount = 0;
  let vendorCount = 0;

  for (const line of due.values()) {
    paid += line.paid;
    returns += line.returns;
    returnsOpen += line.returnsOpen;
    billCount += line.billCount;
    if (line.unpaidCount === 0) continue;
    vendorCount += 1;
    unpaidCount += line.unpaidCount;
    unpaid += line.net;
  }

  return {
    unpaid: Math.round(unpaid * 100) / 100,
    // The unpaid bills before the debit notes come off them.
    unpaidGross: Math.round((unpaid + returnsOpen) * 100) / 100,
    paid: Math.round(paid * 100) / 100,
    returns: Math.round(returns * 100) / 100,
    returnsOpen: Math.round(returnsOpen * 100) / 100,
    total: Math.round((unpaid + paid) * 100) / 100,
    billCount,
    unpaidCount,
    vendorCount,
  };
}

/**
 * There is no way to write a bill straight into the books.
 *
 * A bill is written into the accountant's sheet and pulled in from there —
 * `POST /api/finance/expenses/sheet` — so the sheet is the record and there
 * is one way into the books. This endpoint reads the bills and can mark one
 * paid; it cannot create one.
 */
export async function POST(request) {
  const { denied } = await requirePermission(request, 'enter_bills');
  if (denied) return denied;

  return Response.json(
    {
      success: false,
      error:
        'Bills are entered on the Invoice Entry page, which writes them into the ' +
        'accountant’s sheet. This endpoint only reads bills.',
    },
    { status: 405 },
  );
}

export async function PATCH(request) {
  const { denied } = await requirePermission(request, 'enter_bills');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const body = await request.json();
    const { id, ...updates } = body;
    if (!id) throw new Error('ID is required');

    // Only the fields on the list are touched, and the ones that have a
    // house spelling are put into it. A field the request did not mention is
    // left exactly as it was.
    const row = cleanExpensePatch(updates);

    const { data, error } = await supabase
      .from('expenses')
      .update(row)
      .eq('id', id)
      .select();

    if (error) throw error;

    return Response.json({ success: true, data: data[0] });
  } catch (error) {
    // **A refusal is not a fault.** The change asked for something the books
    // will not hold — a bill without a date, say — and the answer says so.
    return Response.json(
      { success: false, error: error.message },
      { status: error.status || 500 },
    );
  }
}
