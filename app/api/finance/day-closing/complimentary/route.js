/**
 * app/api/finance/day-closing/complimentary/route.js — the owner's own bills.
 *
 * **A bill the owner gives away closes under Cash in Petpooja.** The system
 * says cash came in and the drawer never had it, so the day looks short by
 * exactly that amount. These bills are registered here, and the gap they
 * explain comes off the gap.
 *
 * **The gross gap is still shown.** A day that looks tidy only because the
 * money was quietly written off is not a tidy day — it is an unexplained one.
 * So the register is a *known line*, not a silent adjustment.
 *
 * The signed copy goes into the restaurant's own Drive, in a folder of its
 * own, named after the bill — so the folder reads as the register does.
 */
import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';
import { fileFrom, safeFileName } from '../../../../../lib/attachments.js';
import {
  OWNER_COMPLIMENTARY_FOLDER_NAME,
  driveUploadFailure,
  uploadFileToFolder,
} from '../../../../../lib/googleUserDrive.js';

/** The columns a person is allowed to fill in. */
const WRITABLE = ['bill_no', 'bill_date', 'amount', 'note'];

export async function GET(request) {
  const { denied } = await requirePermission(request, 'view_owner_complimentary');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const params = new URL(request.url).searchParams;

    let query = supabase.from('owner_complimentary_bills').select('*');
    const from = params.get('from');
    const to = params.get('to');
    if (from) query = query.gte('bill_date', from);
    if (to) query = query.lte('bill_date', to);

    const { data, error } = await query.order('bill_date', { ascending: false }).order('created_at', { ascending: false });
    if (error) throw error;

    const rows = data || [];
    const total = Math.round(rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0) * 100) / 100;

    return Response.json({ success: true, data: rows, total });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { profile, denied } = await requirePermission(request, 'manage_owner_complimentary');
  if (denied) return denied;

  try {
    const supabase = getSupabase();

    // The form sends its details **with** the signed copy, so the file can be
    // named after the bill it belongs to.
    const contentType = request.headers.get('content-type') || '';
    const isForm = contentType.includes('multipart/form-data');
    const form = isForm ? await request.formData() : null;
    const body = form ? Object.fromEntries(form.entries()) : await request.json();

    const row = {};
    for (const column of WRITABLE) {
      if (column in body) row[column] = body[column];
    }

    const billNo = String(row.bill_no || '').trim();
    if (!billNo) {
      return Response.json({ success: false, error: 'Give the bill number.' }, { status: 400 });
    }

    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return Response.json({ success: false, error: 'An amount above zero is needed.' }, { status: 400 });
    }
    row.amount = Math.round(amount * 100) / 100;

    if (!row.bill_date) row.bill_date = new Date().toISOString().slice(0, 10);
    if (typeof row.note === 'string' && !row.note.trim()) row.note = null;

    // **The signed copy.**
    const { file, error: fileError } = fileFrom(form, 'file', 'receipt');
    if (fileError) {
      return Response.json({ success: false, error: fileError }, { status: 400 });
    }

    if (file) {
      try {
        // Named after the bill, so the folder reads as the register does.
        const safeBill = String(billNo).replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, 60) || 'bill';
        const uploaded = await uploadFileToFolder({
          folderName: OWNER_COMPLIMENTARY_FOLDER_NAME,
          fileName: `${safeBill}-${safeFileName(file.file.name, file.extension, 'bill')}`,
          mimeType: file.type,
          body: Buffer.from(await file.file.arrayBuffer()),
        });
        row.receipt_url = uploaded.link;
        row.receipt_file_id = uploaded.fileId;
        row.receipt_mime = file.type;
      } catch (error) {
        const failure = await driveUploadFailure(error);
        return Response.json(failure.body, { status: failure.status });
      }
    }

    row.created_by = profile?.id || null;

    const { data, error } = await supabase
      .from('owner_complimentary_bills')
      .insert(row)
      .select()
      .single();
    if (error) throw error;

    return Response.json({ success: true, data });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
