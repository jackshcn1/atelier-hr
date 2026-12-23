/**
 * app/api/finance/petty-cash/[id]/route.js — the administrator's correction.
 *
 * An entry in the float can be **corrected** — the amount, the date, who it
 * was paid to, what it was for, the category, how it was paid and the receipt
 * reference — and it can be **taken out of the float** altogether.
 *
 * Two rules hold here:
 *
 *   **Only an administrator may do either.** The float is the cash in the
 *   drawer, and a change to it is a management act, not a biller's.
 *
 *   **The kind of the entry is fixed.** A cash entry and an expense are two
 *   separate books — CAS0001 and EXP0001 — so the voucher number says which
 *   book the entry is in. The owner's own answer: *"the kind is fixed"*.
 *
 * **The voucher number never changes.** It is the entry's identity in its
 * book, and a number is not reissued. The receipt is not changed either: the
 * file sits in Drive under the voucher number, and a correction does not move
 * it.
 *
 * **Every change is written down.** A correction says what was changed, who
 * changed it and why, and an entry that is taken out of the float is kept in
 * the record — so the drawer can be counted against the float and the two
 * agree.
 *
 * **An entry that came from the accountant's sheet is corrected in the
 * sheet.** The sheet is the record of its own rows, and the next pull would
 * put the sheet's figures back over any correction made here.
 */

import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';
import { canAdminOnly } from '../../../../../lib/permissions.js';
import { PETTY_CORRECTABLE, pettyCorrections } from '../../../../../lib/pettyCash.js';

/** The entry, and the refusal when it is not there. */
async function readEntry(supabase, id) {
  const { data, error } = await supabase
    .from('petty_cash_ledger')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

/**
 * The refusal when the entry is the accountant's sheet's own.
 *
 * The sheet is the record of its rows, so the correction is made there and
 * comes in on the next pull. Any correction made here would be put back over
 * by that pull.
 */
function sheetRefusal(entry) {
  return Response.json(
    {
      success: false,
      error:
        'This entry came from the accountant’s sheet, so it is corrected there. ' +
        'The next pull brings it in.',
    },
    { status: 409 },
  );
}

/**
 * The name of the person making the change, so the record says who.
 *
 * **The name, or the email if the app knows no name.** A record of what was
 * done is only worth keeping if it says who did it — and an account with no
 * display name would leave the record saying nothing at all. The rule is the
 * one in `lib/actor.js`.
 */
async function authorName(supabase, profile) {
  const { data } = await supabase
    .from('profiles')
    .select('display_name, email')
    .eq('id', profile.id)
    .maybeSingle();
  return data?.display_name || data?.email || profile.email || null;
}

export async function PATCH(request, { params }) {
  const { profile, denied } = await requirePermission(request, 'edit_petty_cash');
  if (denied) return denied;

  // **An administrator's own hand.** The permission is an administrator's
  // power, and the check is made here too — so the route says plainly who may
  // do this rather than leaning on the catalogue alone.
  if (!canAdminOnly(profile, 'edit_petty_cash')) {
    return Response.json(
      { success: false, error: 'Only an administrator can correct an entry in the float.' },
      { status: 403 },
    );
  }

  try {
    const { id } = await params;
    const supabase = getSupabase();

    const entry = await readEntry(supabase, id);
    if (!entry) {
      return Response.json({ success: false, error: 'That entry is not in the float.' }, { status: 404 });
    }
    if (entry.source === 'sheet') return sheetRefusal(entry);

    const body = await request.json();

    // **The kind of the entry is fixed.** A request that tries to change it is
    // told so — the voucher number says which book the entry is in.
    if ('type' in body && String(body.type) !== String(entry.type)) {
      return Response.json(
        {
          success: false,
          error:
            'The kind of an entry is fixed — a cash entry and an expense are two separate books, ' +
            'and the voucher number says which one this is in.',
        },
        { status: 400 },
      );
    }

    // **The voucher number is the entry's identity.** It is not reissued, so
    // a request that tries to change it is told so as well.
    if ('voucher_no' in body && String(body.voucher_no) !== String(entry.voucher_no ?? '')) {
      return Response.json(
        { success: false, error: 'The voucher number is not changed — it is the entry’s identity.' },
        { status: 400 },
      );
    }

    // **Only the fields that may be corrected are read.** Anything else the
    // request carries is left alone — the receipt, the source, the folder.
    const update = {};
    for (const field of PETTY_CORRECTABLE) {
      if (!(field in body)) continue;
      update[field] = body[field];
    }

    // The amount is money: it has to be a number above zero.
    if ('amount' in update) {
      const amount = Number(update.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        return Response.json({ success: false, error: 'An amount above zero is needed.' }, { status: 400 });
      }
      update.amount = amount;
    }

    // An expense must say who it was paid to — that is what the float is
    // spent on, and what the cost breakdown groups by.
    if ('vendor_name' in update) {
      update.vendor_name = String(update.vendor_name ?? '').trim() || null;
    }
    const vendor = 'vendor_name' in update ? update.vendor_name : entry.vendor_name;
    if (entry.type === 'expense' && !String(vendor || '').trim()) {
      return Response.json({ success: false, error: 'Say who it was paid to.' }, { status: 400 });
    }

    // The date is a date, and a mistyped one is refused in words rather than
    // left to the database to complain about.
    if ('date' in update) {
      const value = String(update.date || '').slice(0, 10);
      const parsed = new Date(`${value}T00:00:00`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.getTime())) {
        return Response.json({ success: false, error: 'Give the date as a real date.' }, { status: 400 });
      }
      update.date = value;
    }

    // A field left empty is not given, not given as an empty string.
    for (const field of ['description', 'reference']) {
      if (field in update && typeof update[field] === 'string' && !update[field].trim()) {
        update[field] = null;
      }
    }

    // **What actually changes.** A field the request names but does not change
    // is not a change, and is not recorded.
    const changes = pettyCorrections(entry, update);
    if (changes.length === 0) {
      return Response.json({
        success: true,
        data: entry,
        message: 'Nothing was different, so nothing was changed.',
      });
    }

    const reason = String(body.reason || '').trim() || null;
    const stamp = new Date().toISOString();
    const name = await authorName(supabase, profile);

    // **The change is written down first.** A correction that nobody can see
    // is a silent change, and the float is the cash in the drawer — so the
    // record of it is written before the entry is touched, and if the entry
    // cannot be changed the record of it is taken back with it.
    const rows = changes.map((change) => ({
      entry_id: entry.id,
      voucher_no: entry.voucher_no || null,
      action: 'corrected',
      field: change.field,
      old_value: change.old_value,
      new_value: change.new_value,
      reason,
      created_by: profile.id,
      created_by_name: name,
      created_at: stamp,
    }));
    const { data: written, error: recordError } = await supabase
      .from('petty_cash_corrections')
      .insert(rows)
      .select('id');
    if (recordError) throw recordError;

    const { data: updated, error: updateError } = await supabase
      .from('petty_cash_ledger')
      .update(update)
      .eq('id', entry.id)
      .select()
      .single();
    if (updateError) {
      // **The change was not made, so the record of it is taken back** — the
      // record may not say a thing happened that did not.
      const ids = (written || []).map((row) => row.id).filter(Boolean);
      if (ids.length) await supabase.from('petty_cash_corrections').delete().in('id', ids);
      throw updateError;
    }

    return Response.json({ success: true, data: updated, changes });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function DELETE(request, { params }) {
  const { profile, denied } = await requirePermission(request, 'edit_petty_cash');
  if (denied) return denied;

  if (!canAdminOnly(profile, 'edit_petty_cash')) {
    return Response.json(
      { success: false, error: 'Only an administrator can take an entry out of the float.' },
      { status: 403 },
    );
  }

  try {
    const { id } = await params;
    const supabase = getSupabase();

    const entry = await readEntry(supabase, id);
    if (!entry) {
      return Response.json({ success: false, error: 'That entry is not in the float.' }, { status: 404 });
    }
    if (entry.source === 'sheet') return sheetRefusal(entry);

    const body = await request.json().catch(() => ({}));

    // **A removal says why.** It is money out of a book, and the reason is
    // what the drawer is counted against later.
    const reason = String(body.reason || '').trim();
    if (!reason) {
      return Response.json(
        { success: false, error: 'Say why the entry is being taken out of the float.' },
        { status: 400 },
      );
    }

    const stamp = new Date().toISOString();
    const name = await authorName(supabase, profile);

    // **The removal is written down first.** The entry is gone from the
    // ledger, so the record of it has to be somewhere else — and if the
    // record fails, the entry stays where it is.
    const { data: written, error: recordError } = await supabase
      .from('petty_cash_corrections')
      .insert({
        entry_id: entry.id,
        voucher_no: entry.voucher_no || null,
        action: 'removed',
        reason,
        removed_amount: entry.amount,
        removed_date: entry.date,
        removed_description: entry.description || null,
        removed_vendor_name: entry.vendor_name || null,
        created_by: profile.id,
        created_by_name: name,
        created_at: stamp,
      })
      .select('id')
      .single();
    if (recordError) throw recordError;

    const { error: deleteError } = await supabase
      .from('petty_cash_ledger')
      .delete()
      .eq('id', entry.id);
    if (deleteError) {
      // **The entry is still in the float, so the record of its removal is
      // taken back** — the record may not say a thing happened that did not.
      const id = written?.id;
      if (id) await supabase.from('petty_cash_corrections').delete().eq('id', id);
      throw deleteError;
    }

    return Response.json({ success: true, data: { id: entry.id, voucher_no: entry.voucher_no } });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
