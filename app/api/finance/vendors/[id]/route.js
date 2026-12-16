import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase, readAllRows } from '../../../../../lib/supabaseServer.js';
import { normalizePaymentStatus, PAID } from '../../../../../lib/expenseHelpers.js';
import { vendorNameKey } from '../../../../../lib/vendorName.js';
import { supplierDue } from '../../../../../lib/debitNotes.js';

// One supplier, in full.
//
// The Suppliers page shows a line per supplier. This is what is behind that
// line: who the supplier is, every bill they have sent, every debit note
// against them, and what is still owed.
//
// **A bill is found by the supplier's NORMALISED name** (see
// `lib/vendorName.js`), the same rule the list uses and the same rule the
// site's own entry form goes by. One supplier can be spelled more than one
// way, and every spelling of it is the same supplier's bill — otherwise the
// money splits and half of a supplier's history is missing from their page.
//
// **A debit note is not a bill.** It is goods sent back to the supplier, and
// it comes off what is owed — but only the ones raised in the period the
// unpaid bills sit in, because a debit note in a period whose bills were
// already paid was already deducted from that payment. The rule is in
// `lib/debitNotes.js`, the same one the money-owed panel and the Bills page
// go by.

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

export async function GET(request, { params }) {
  const { denied } = await requirePermission(request, 'view_suppliers');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const { id } = await params;

    const { data: vendor, error: vendorError } = await supabase
      .from('vendors')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (vendorError) throw vendorError;

    if (!vendor) {
      return Response.json({ success: false, error: 'That supplier is not on the list.' }, { status: 404 });
    }

    // Every bill on record, not the first thousand. A plain read stops at a
    // thousand rows and says nothing when it does.
    const rows = await readAllRows((from, to) =>
      supabase
        .from('expenses')
        .select(
          'id, vendor_name, invoice_number, invoice_date, amount, debit_note, payment_status, ' +
            'payment_date, payment_mode, bank_reference, description, category, source, invoice_attachment, ' +
            'period_start, period_end, period_source'
        )
        .order('id')
        .range(from, to)
    );

    const key = vendorNameKey(vendor.name);
    const mine = (rows || []).filter((row) => {
      const name = (row.vendor_name || '').trim();
      if (!name) return false;
      return vendorNameKey(name) === key;
    });

    // What is owed, and the debit notes that come off it.
    const due = supplierDue(mine);

    const bills = [];
    const debitNotes = [];

    for (const row of mine) {
      const amount = Number(row.amount || 0);
      const note = Number(row.debit_note || 0);

      if (note > 0) {
        debitNotes.push({
          ...row,
          // What this debit note is worth. The row's own `amount` is zero —
          // a purchase return is not a bill of anything.
          value: round2(note),
          date: row.invoice_date,
          // Whether this one still has something to come off, or whether it
          // was already deducted from a payment made for its period.
          open:
            !!due.oldestUnpaidDate &&
            String(row.invoice_date || '').slice(0, 10) >= due.oldestUnpaidDate,
        });
        continue;
      }

      bills.push({
        ...row,
        amount: round2(amount),
        paid: normalizePaymentStatus(row.payment_status) === PAID,
      });
    }

    // Newest first — the bill that arrived last is the one being asked about.
    const byDateDesc = (a, b) => String(b.invoice_date || '').localeCompare(String(a.invoice_date || ''));
    bills.sort(byDateDesc);
    debitNotes.sort(byDateDesc);

    return Response.json({
      success: true,
      vendor,
      bills,
      debitNotes,
      totals: {
        // What is owed: the unpaid bills, less the debit notes that come off
        // them. This is the figure the "money owed to suppliers" panel and the
        // Bills page carry for this supplier.
        dues: due.net,
        // The unpaid bills, before the debit notes come off them.
        unpaid: due.unpaid,
        unpaidCount: due.unpaidCount,
        paid: due.paid,
        billCount: due.billCount,
        // Every debit note on file.
        returns: due.returns,
        returnsCount: due.returnsCount,
        // The ones that come off what is owed.
        returnsOpen: due.returnsOpen,
        returnsOpenCount: due.returnsOpenCount,
      },
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
