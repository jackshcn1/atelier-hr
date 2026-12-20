import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { canAdminOnly } from '../../../../lib/permissions.js';
import { pettyBalance, pettyVoucherNumber } from '../../../../lib/pettyCash.js';
import { cleanAttachment } from '../../../../lib/expenseHelpers.js';
import { fileFrom, safeFileName } from '../../../../lib/attachments.js';
import {
  PETTY_CASH_FOLDER_NAME,
  driveUploadFailure,
  uploadFileToFolder,
} from '../../../../lib/googleUserDrive.js';

// The petty cash ledger — the cash float.
//
// Two kinds of entry:
//   deposit  money loaded into the float — it goes up
//   expense  money spent out of the float — it comes down
//
// The balance is the running difference between the two: the money actually
// in the drawer.
//
// **The float is the cash in the drawer.** An expense paid in cash takes money
// out of it; an expense paid by UPI, by card or by bank transfer does not,
// because no cash went near the drawer. The rule lives in `lib/pettyCash.js`,
// so the page, this route and the checks cannot disagree about it.
//
// **Every entry carries a voucher number** — EXP0001 for an expense, CAS0001
// for a cash entry. The number is taken by the database, so two people saving
// at the same moment cannot end up with the same voucher.
//
// An expense can carry its **receipt**: a photograph or a PDF of the bill. It
// goes into a Drive folder of its own, named after the voucher, so the folder
// reads as the voucher book.

// The columns a person is allowed to fill in. Anything else is dropped, so
// a field the table does not have can never break the insert.
const WRITABLE = [
  'type',
  'amount',
  'vendor_name',
  'date',
  'description',
  'payment_method',
  'category',
  'reference',
  'receipt_url',
  'chellan_url',
];

/**
 * The voucher number, taken from the database.
 *
 * It cannot be worked out by the page: two people saving at the same moment
 * would then carry the same number.
 */
async function takeVoucher(supabase, kind) {
  const { data, error } = await supabase.rpc('next_petty_voucher', { p_kind: kind });
  if (error || !data) throw new Error('The voucher number could not be taken. Try again.');
  const serial = Number(data);
  return { serial, number: pettyVoucherNumber(kind, serial) };
}

/** The number given back, when nothing at all was written. */
async function releaseVoucher(supabase, kind, serial) {
  await supabase
    .rpc('release_petty_voucher', { p_kind: kind, p_serial: serial })
    .catch(() => {});
}

export async function GET(req) {
  const { profile, denied } = await requirePermission(req, 'enter_bills');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('petty_cash_ledger')
      .select('*')
      .order('date', { ascending: false });
    if (error) throw error;

    const rows = data || [];
    // **The float is the cash in the drawer** — the rule is in
    // `lib/pettyCash.js`, so this and the page say the same figure.
    const balance = pettyBalance(rows);

    // **The record of what was done to the float.** Every correction and every
    // entry taken out of it is written down, and the drawer is counted against
    // that record — so the two agree.
    const { data: corrections, error: correctionsError } = await supabase
      .from('petty_cash_corrections')
      .select('*')
      .order('created_at', { ascending: false });
    if (correctionsError) throw correctionsError;

    // **What this person may do.** The page is told, so the controls it draws
    // are the controls that are allowed. The correction is an administrator's
    // own hand — the float is the cash in the drawer, and a change to it is a
    // management act, not a biller's.
    const canEdit = canAdminOnly(profile, 'edit_petty_cash');

    return Response.json({
      success: true,
      data: rows,
      balance,
      canEdit,
      corrections: corrections || [],
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { denied } = await requirePermission(request, 'enter_bills');
  if (denied) return denied;

  let voucher = null;

  try {
    const supabase = getSupabase();

    // The form sends its details **with** the receipt, so the receipt can be
    // named after the voucher number it is about to carry.
    const contentType = request.headers.get('content-type') || '';
    const isForm = contentType.includes('multipart/form-data');
    const form = isForm ? await request.formData() : null;
    const body = form ? Object.fromEntries(form.entries()) : await request.json();

    const row = {};
    for (const column of WRITABLE) {
      if (column in body) row[column] = body[column];
    }

    // A field the person left empty is **not given**, not given as an empty
    // string — the two mean different things to the pages that read this.
    for (const column of ['description', 'reference']) {
      if (typeof row[column] === 'string' && !row[column].trim()) row[column] = null;
    }

    // A cash entry is money in; everything else is money out.
    row.type = row.type === 'deposit' ? 'deposit' : 'expense';

    // The link to the receipt is only ever a link, and only ever an https
    // one — anything else is dropped rather than written down. (A receipt that
    // was uploaded here replaces it below.)
    row.receipt_url = cleanAttachment(row.receipt_url);

    // A petty entry typed in by a person is not the sheet's, so the sheet
    // leaves it alone.
    row.source = 'manual';

    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return Response.json({ success: false, error: 'An amount above zero is needed.' }, { status: 400 });
    }
    row.amount = amount;

    if (!row.date) row.date = new Date().toISOString().slice(0, 10);

    // An expense must say who it was paid to — that is what the float is
    // spent on, and what the cost breakdown groups by.
    if (row.type === 'expense' && !String(row.vendor_name || '').trim()) {
      return Response.json({ success: false, error: 'Say who it was paid to.' }, { status: 400 });
    }

    // **The receipt**, if one was sent.
    const { file, error: receiptError } = fileFrom(form, 'file', 'receipt');
    if (receiptError) {
      return Response.json({ success: false, error: receiptError }, { status: 400 });
    }

    // **The voucher number.** It is taken before the receipt goes up, so the
    // file can be named after it.
    voucher = await takeVoucher(supabase, row.type);
    row.voucher_no = voucher.number;

    // **A petty bill paid by UPI is recorded on its own.**
    //
    // The owner paid the bill himself, by UPI, so **no cash passed through the
    // drawer** — but the expense is real and has to be counted against the
    // month. The float is the cash in the drawer, so an expense that did not
    // come out of the drawer leaves the float exactly as it was; there is
    // nothing to put right, and no second row to write.
    let receiptUploaded = false;
    if (file) {
      try {
        const uploaded = await uploadFileToFolder({
          folderName: PETTY_CASH_FOLDER_NAME,
          // The file is named after its voucher, so the folder reads as the
          // voucher book.
          fileName: `${voucher.number}-${safeFileName(file.file.name, file.extension, 'receipt')}`,
          mimeType: file.type,
          body: Buffer.from(await file.file.arrayBuffer()),
        });
        row.receipt_url = uploaded.link;
        // **What kind of file it is** — a photograph or a PDF. The receipt is
        // a record, not something that is printed: it stays attached to the
        // entry, and this says what it is.
        row.receipt_mime = file.type;
        receiptUploaded = true;
      } catch (error) {
        // Nothing was written, so the number is given back and the book has
        // no gap in it.
        await releaseVoucher(supabase, row.type, voucher.serial);
        voucher = null;
        const failure = await driveUploadFailure(error);
        return Response.json(failure.body, { status: failure.status });
      }
    }

    const { data, error } = await supabase
      .from('petty_cash_ledger')
      .insert([row])
      .select();
    if (error) {
      // The receipt, if one was uploaded, is already in Drive under this
      // number — so that number is spent and is **not** given back; the book
      // shows it as used.
      if (!receiptUploaded) await releaseVoucher(supabase, row.type, voucher.serial);
      throw error;
    }

    // The row, as it was written — with its own id, so it can be taken away
    // again by whatever wrote it.
    return Response.json({ success: true, data: data[0] });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
