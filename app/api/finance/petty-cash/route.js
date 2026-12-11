import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { pettyVoucherNumber } from '../../../../lib/pettyCash.js';
import { cleanAttachment } from '../../../../lib/expenseHelpers.js';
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

// A receipt is a page or a photograph. Ten megabytes is plenty.
const ALLOWED = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
};

const MAX_BYTES = 10 * 1024 * 1024;

/** A safe file name — the one the file is given in Drive. */
function safeFileName(name, extension) {
  const base = String(name || 'receipt')
    .replace(/\.[A-Za-z0-9]+$/, '')
    .replace(/[^A-Za-z0-9 _.-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'receipt';
  return `${base}.${extension}`;
}

/**
 * The receipt, read from the request.
 *
 * @returns {{file: File|null, error: string|null}}
 */
function receiptFrom(form) {
  const file = form?.get?.('file');
  if (!file || typeof file === 'string' || !file.size) return { file: null, error: null };

  const type = String(file.type || '').toLowerCase();
  const extension = ALLOWED[type];
  if (!extension) {
    return { file: null, error: 'The receipt has to be a PDF or a JPEG (or a PNG).' };
  }
  if (file.size > MAX_BYTES) {
    return { file: null, error: 'The receipt is too large — ten megabytes is the limit.' };
  }
  return { file: { file, type, extension }, error: null };
}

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
  const { denied } = await requirePermission(req, 'enter_bills');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('petty_cash_ledger')
      .select('*')
      .order('date', { ascending: false });
    if (error) throw error;

    const rows = data || [];
    const balance = rows.reduce(
      (sum, row) => (row.type === 'deposit' ? sum + Number(row.amount || 0) : sum - Number(row.amount || 0)),
      0
    );

    return Response.json({ success: true, data: rows, balance });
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
    const { file, error: receiptError } = receiptFrom(form);
    if (receiptError) {
      return Response.json({ success: false, error: receiptError }, { status: 400 });
    }

    // **The voucher number.** It is taken before the receipt goes up, so the
    // file can be named after it.
    voucher = await takeVoucher(supabase, row.type);
    row.voucher_no = voucher.number;

    // **A petty bill paid by UPI is recorded as a pair.**
    //
    // The owner paid the bill himself, by UPI, so **no cash passed through the
    // drawer** — but the expense is real and has to be counted. So the same
    // amount is recorded coming in as goes out, and the float is left exactly
    // as it was. Without this the expense would draw on the cash balance,
    // which is not what happened to the drawer.
    const paidByUpi = row.type === 'expense' && row.payment_method === 'UPI';
    let pairVoucher = null;
    let pairRow = null;
    if (paidByUpi) {
      pairVoucher = await takeVoucher(supabase, 'deposit');
      pairRow = {
        type: 'deposit',
        amount,
        date: row.date,
        description: 'Topped up by UPI — paid directly, not from the float',
        payment_method: 'UPI',
        // The bill's own reference, so the two halves can be found together.
        reference: row.reference,
        source: 'manual',
        voucher_no: pairVoucher.number,
      };
    }

    let receiptUploaded = false;
    if (file) {
      try {
        const uploaded = await uploadFileToFolder({
          folderName: PETTY_CASH_FOLDER_NAME,
          // The file is named after its voucher, so the folder reads as the
          // voucher book.
          fileName: `${voucher.number}-${safeFileName(file.file.name, file.extension)}`,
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
        // Nothing was written, so the numbers are given back and the book has
        // no gap in it.
        await releaseVoucher(supabase, row.type, voucher.serial);
        if (pairVoucher) await releaseVoucher(supabase, 'deposit', pairVoucher.serial);
        voucher = null;
        const failure = await driveUploadFailure(error);
        return Response.json(failure.body, { status: failure.status });
      }
    }

    const { data, error } = await supabase
      .from('petty_cash_ledger')
      .insert(pairRow ? [row, pairRow] : [row])
      .select();
    if (error) {
      // The receipt, if one was uploaded, is already in Drive under this
      // number — so that number is spent and is **not** given back; the book
      // shows it as used. The pair's number is given back, because nothing of
      // it was written.
      if (!receiptUploaded) await releaseVoucher(supabase, row.type, voucher.serial);
      if (pairVoucher) await releaseVoucher(supabase, 'deposit', pairVoucher.serial);
      throw error;
    }

    // The pair, as it was written — with its own id, so it can be taken away
    // again by whatever wrote it.
    return Response.json({ success: true, data: data[0], pair: pairRow ? data[1] || null : null });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
