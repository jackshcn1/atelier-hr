import { getSupabase, readAllRows } from '../../../../../lib/supabaseServer.js';
import { normalizePaymentStatus, PAID } from '../../../../../lib/expenseHelpers.js';
import { vendorNameKey } from '../../../../../lib/vendorName.js';

// One supplier, in full.
//
// The Suppliers page shows a line per supplier. This is what is behind that
// line: who the supplier is, every bill they have sent, every credit note
// against them, and what is still owed.
//
// **A bill is found by the supplier's NORMALISED name** (see
// `lib/vendorName.js`), the same rule the list uses and the same rule the
// site's own entry form goes by. One supplier can be spelled more than one
// way, and every spelling of it is the same supplier's bill — otherwise the
// money splits and half of a supplier's history is missing from their page.
//
// **A credit note is not a bill.** It is goods sent back, so it is money
// coming back rather than something owed. It is counted on its own and is
// never quietly netted off what is owed — the same rule the Bills page and
// the "money owed to suppliers" figure go by.

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

export async function GET(request, { params }) {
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
            'payment_date, payment_mode, bank_reference, description, category, source, invoice_attachment'
        )
        .order('id')
        .range(from, to)
    );

    const key = vendorNameKey(vendor.name);
    const bills = [];
    const creditNotes = [];
    let unpaid = 0;
    let paid = 0;
    let credit = 0;
    let unpaidCount = 0;

    for (const row of rows || []) {
      const name = (row.vendor_name || '').trim();
      if (!name) continue;
      if (vendorNameKey(name) !== key) continue;

      const amount = Number(row.amount || 0);
      const note = Number(row.debit_note || 0);

      if (note > 0) {
        creditNotes.push({
          ...row,
          credit: round2(note),
          date: row.invoice_date,
        });
        credit += note;
        continue;
      }

      const isPaid = normalizePaymentStatus(row.payment_status) === PAID;
      if (isPaid) paid += amount;
      else {
        unpaid += amount;
        unpaidCount += 1;
      }

      bills.push({
        ...row,
        amount: round2(amount),
        paid: isPaid,
      });
    }

    // Newest first — the bill that arrived last is the one being asked about.
    const byDateDesc = (a, b) => String(b.invoice_date || '').localeCompare(String(a.invoice_date || ''));
    bills.sort(byDateDesc);
    creditNotes.sort(byDateDesc);

    return Response.json({
      success: true,
      vendor,
      bills,
      creditNotes,
      totals: {
        // What is owed: the invoices that have not been paid, at their full
        // amount. This is the same figure the "money owed to suppliers"
        // panel and the Bills page carry for this supplier.
        dues: round2(unpaid),
        unpaidCount,
        paid: round2(paid),
        billCount: bills.length,
        // The credit on file — goods returned, to be set off or claimed.
        credit: round2(credit),
        creditCount: creditNotes.length,
        // What is left once the credit on file is set off against the dues.
        net: round2(unpaid - credit),
      },
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
