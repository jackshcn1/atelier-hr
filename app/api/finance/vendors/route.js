import { requirePermission } from '../../../../lib/access.js';
import { getSupabase, readAllRows } from '../../../../lib/supabaseServer.js';
import { findDuplicateVendor, vendorNameKey } from '../../../../lib/vendorName.js';
import { dueBySupplier } from '../../../../lib/debitNotes.js';
import { isBillPeriodRule, resolvePeriod } from '../../../../lib/costPeriod.js';

// The supplier list.
//
// Every bill carries the name of the supplier it came from, and those names
// are the truth about who the restaurant buys from. This route joins the two:
// the vendor list, and what each vendor on it is owed.
//
// The join is by the vendor's NORMALISED name (see `lib/vendorName.js`), not
// by the text as typed. One supplier can be spelled more than one way — a
// branch tag in brackets, a missing apostrophe — and a bill that arrives
// under the other spelling belongs to the same row. Joining on the exact
// text split that supplier's money across two rows, and showed a row as
// owing nothing while its bills sat elsewhere.
// The position of a supplier with no bills on record.
const empty = {
  unpaid: 0,
  paid: 0,
  returns: 0,
  returnsCount: 0,
  returnsOpen: 0,
  returnsOpenCount: 0,
  billCount: 0,
  unpaidCount: 0,
  net: 0,
  lastBillDate: null,
};

export async function GET(request) {
  const { denied } = await requirePermission(request, 'view_suppliers');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const params = new URL(request.url).searchParams;
    const search = (params.get('search') || '').trim().toLowerCase();

    // Every bill, not the first thousand. A plain read stops at a thousand
    // rows and says nothing when it does, so a supplier could be shown as
    // owing less than it does.
    const [vendorResult, bills] = await Promise.all([
      supabase.from('vendors').select('*').order('name', { ascending: true }),
      readAllRows((from, to) =>
        supabase
          .from('expenses')
          .select('vendor_name, amount, debit_note, payment_status, invoice_date')
          .order('id')
          .range(from, to),
      ),
    ]);

    if (vendorResult.error) throw vendorResult.error;
    const vendors = vendorResult.data || [];

    // What each supplier's bills add up to. Keyed by the normalised name, so
    // every spelling of one supplier lands on one row. The label kept beside
    // it is the name as written on the bill, which is what a person reads.
    //
    // A **debit note** — goods sent back to the supplier — is not a bill. It
    // comes off what is owed, but only the ones raised in the period the
    // unpaid bills sit in: a debit note in a period whose bills were already
    // paid was already deducted from that payment. The rule is in
    // `lib/debitNotes.js`, the same one the money-owed panel goes by.
    const due = dueBySupplier(bills || []);

    const rows = (vendors || []).map((vendor) => {
      const line = due.get(vendorNameKey(vendor.name)) || empty;
      return {
        ...vendor,
        bills: {
          // The unpaid bills, at their full amount.
          unpaid: line.unpaid,
          paid: line.paid,
          // Every debit note on file.
          returns: line.returns,
          returnsCount: line.returnsCount,
          // The ones that come off what is owed.
          returnsOpen: line.returnsOpen,
          returnsOpenCount: line.returnsOpenCount,
          billCount: line.billCount,
          unpaidCount: line.unpaidCount,
          // What is owed, once the debit notes are set off.
          net: line.net,
          lastBillDate: line.lastBillDate,
        },
      };
    });

    // Suppliers that have bills but are not on the list yet. They are shown
    // so a bill is never invisible because its supplier was never added.
    const known = new Set(rows.map(vendor => vendorNameKey(vendor.name)));
    const missing = [...due.values()]
      .filter(line => !known.has(line.key))
      .map(line => line.name);

    const filtered = search
      ? rows.filter((vendor) => vendor.name.toLowerCase().includes(search))
      : rows;

    return Response.json({
      success: true,
      data: filtered,
      totals: {
        vendorCount: rows.length,
        // The headline figure is the whole picture, not the searched part of
        // it — so it is the same figure the "money owed to suppliers" panel
        // carries, and a search does not change what the page says is owed.
        unpaid: Math.round(rows.reduce((sum, vendor) => sum + vendor.bills.net, 0) * 100) / 100,
        // The unpaid bills before the debit notes come off them.
        unpaidGross: Math.round(rows.reduce((sum, vendor) => sum + vendor.bills.unpaid, 0) * 100) / 100,
        returns: Math.round(rows.reduce((sum, vendor) => sum + vendor.bills.returns, 0) * 100) / 100,
        returnsOpen: Math.round(rows.reduce((sum, vendor) => sum + vendor.bills.returnsOpen, 0) * 100) / 100,
      },
      notOnList: missing,
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { denied } = await requirePermission(request, 'view_suppliers');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const body = await request.json();
    const name = String(body.name || '').trim();
    if (!name) {
      return Response.json({ success: false, error: 'A vendor needs a name.' }, { status: 400 });
    }

    // A supplier can be spelled more than one way, and two spellings of one
    // supplier are two rows — the money splits, and a certificate filed
    // against one is invisible on the other. So the same supplier is
    // refused here, and the one already on the list is named.
    const { data: existing, error: readError } = await supabase
      .from('vendors')
      .select('id, name');
    if (readError) throw readError;

    const twin = findDuplicateVendor(existing || [], name);
    if (twin) {
      return Response.json(
        {
          success: false,
          error: `"${twin.name}" is already on the list — that is the same supplier. Edit that one instead of adding a second.`,
          duplicate: twin,
        },
        { status: 409 }
      );
    }

    const { data, error } = await supabase
      .from('vendors')
      .insert([
        {
          name,
          description: body.description || null,
          contact_person: body.contact_person || null,
          email: body.email || null,
          phone: body.phone || null,
          website: body.website || null,
          gst_number: body.gst_number || null,
        },
      ])
      .select();

    if (error) throw error;
    return Response.json({ success: true, data: data[0] });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function PATCH(request) {
  const { denied } = await requirePermission(request, 'view_suppliers');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const body = await request.json();
    const id = body.id;
    if (!id) throw new Error('ID is required');

    const updates = {};
    for (const column of ['name', 'description', 'contact_person', 'email', 'phone', 'website', 'gst_number']) {
      if (column in body) {
        const value = String(body[column] ?? '').trim();
        updates[column] = value === '' ? null : value;
      }
    }

    // The month this supplier's bills are for.
    //
    // A supplier who always bills for the month before — KSEB, which raises
    // its power bill on the first — has that said once, here, and every bill
    // from them follows it.
    let newRule = null;
    if ('bill_period_rule' in body) {
      const value = String(body.bill_period_rule ?? '').trim();
      if (!isBillPeriodRule(value)) {
        return Response.json(
          {
            success: false,
            error: 'Say which month the bills are for: the month they are dated in, the one before, or the one after.',
          },
          { status: 400 }
        );
      }
      newRule = value;
      updates.bill_period_rule = value;
    }

    // A rename must not turn one vendor into two either.
    if (updates.name) {
      const { data: existing, error: readError } = await supabase
        .from('vendors')
        .select('id, name')
        .neq('id', id);
      if (readError) throw readError;

      const twin = findDuplicateVendor(existing || [], updates.name);
      if (twin) {
        return Response.json(
          {
            success: false,
            error: `"${twin.name}" is already on the list — that is the same supplier. Rename this one to "${twin.name}" only after the two are merged.`,
            duplicate: twin,
          },
          { status: 409 }
        );
      }
    }

    const { data, error } = await supabase
      .from('vendors')
      .update(updates)
      .eq('id', id)
      .select();

    if (error) throw error;
    if (!data || data.length === 0) {
      return Response.json({ success: false, error: 'Vendor not found.' }, { status: 404 });
    }

    // The bills of this supplier move with the rule.
    //
    // **The rule is a fact about the supplier**, so when it is changed the
    // bills that follow it are moved too — otherwise the books would keep
    // saying what the old rule said. A bill whose period was **set by hand**
    // is left exactly as it is: the owner's own figure stays where he put it.
    let retagged = 0;
    if (newRule) {
      retagged = await retagSupplierBills(supabase, data[0].name, newRule);
    }

    return Response.json({ success: true, data: data[0], retagged });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

/**
 * Move a supplier's bills to the month their new rule says.
 *
 * Only the bills that take the rule move. A bill whose period was set by hand
 * does not — that is the owner's own figure, and it stays where he put it.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {string} name the supplier's name
 * @param {string} rule 'same' | 'previous' | 'next'
 * @returns {Promise<number>} how many bills moved
 */
async function retagSupplierBills(supabase, name, rule) {
  const key = vendorNameKey(name);
  if (!key) return 0;

  // Every bill, so the supplier is found under any spelling of their name.
  const bills = await readAllRows((from, to) =>
    supabase
      .from('expenses')
      .select('id, vendor_name, invoice_date, period_source')
      .order('id')
      .range(from, to)
  );

  const mine = (bills || []).filter(
    (bill) => vendorNameKey(bill.vendor_name) === key && bill.period_source !== 'manual'
  );
  if (!mine.length) return 0;

  // The bills that land on the same period are moved in one go.
  const groups = new Map();
  for (const bill of mine) {
    const period = resolvePeriod({ invoice_date: bill.invoice_date }, rule);
    const groupKey = `${period.start}|${period.end}`;
    if (!groups.has(groupKey)) groups.set(groupKey, { ids: [], period });
    groups.get(groupKey).ids.push(bill.id);
  }

  let moved = 0;
  for (const group of groups.values()) {
    const { error } = await supabase
      .from('expenses')
      .update({
        period_start: group.period.start,
        period_end: group.period.end,
        period_source: group.period.source,
      })
      .in('id', group.ids);
    if (error) throw error;
    moved += group.ids.length;
  }
  return moved;
}

export async function DELETE(request) {
  const { denied } = await requirePermission(request, 'view_suppliers');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const params = new URL(request.url).searchParams;
    const id = params.get('id');
    if (!id) throw new Error('ID is required');

    const { error } = await supabase.from('vendors').delete().eq('id', id);
    if (error) throw error;
    return Response.json({ success: true });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
