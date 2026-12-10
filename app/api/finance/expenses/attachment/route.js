import { requirePermission } from '../../../../../lib/access.js';
import { uploadInvoiceToDrive, driveUploadFailure } from '../../../../../lib/googleUserDrive.js';
import { INVOICE_FOLDER_ID } from '../../../../../lib/googleDrive.js';

// The invoice upload.
//
// A bill typed in by hand can have the invoice itself attached — a PDF or a
// photograph of it. The file goes into the restaurant's own Drive folder, and
// the bill keeps the link to it.
//
// The upload is made as the restaurant's **own Google account**, not as the
// service account: Google gives a service account no Drive storage of its
// own, so a file it creates is refused with "Service Accounts do not have
// storage quota". The account connects once, through Google's own sign-in
// (Settings → Google Drive), and from then on the upload goes in as that
// account — the file is owned by the account, it lands in the folder, and
// the person can open it.
//
// Two things have to be in place on the Google side, and both are said
// plainly when they are not:
//
//   1. the **Drive API** has to be switched on in the Google Cloud project
//      `atelier-hr-drive` (the Sheets API alone cannot store files);
//   2. the restaurant's Google account has to be connected, in Settings.

const ALLOWED = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
};

// A bill's invoice is a page or a photograph. Ten megabytes is plenty.
const MAX_BYTES = 10 * 1024 * 1024;

/** A safe file name — the one the file is given in Drive. */
function fileName(name, extension) {
  const base = String(name || 'invoice')
    .replace(/\.[A-Za-z0-9]+$/, '')
    .replace(/[^A-Za-z0-9 _.-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'invoice';
  return `${base}.${extension}`;
}

export async function POST(request) {
  const { denied } = await requirePermission(request, 'enter_bills');
  if (denied) return denied;

  try {
    const form = await request.formData();
    const file = form.get('file');
    const name = String(form.get('name') || '').trim();

    if (!file || typeof file === 'string') {
      return Response.json({ success: false, error: 'No file was sent.' }, { status: 400 });
    }

    const type = String(file.type || '').toLowerCase();
    const extension = ALLOWED[type];
    if (!extension) {
      return Response.json(
        { success: false, error: 'The invoice has to be a PDF or a JPEG (or a PNG).' },
        { status: 400 },
      );
    }

    const body = Buffer.from(await file.arrayBuffer());
    if (body.length === 0) {
      return Response.json({ success: false, error: 'The file is empty.' }, { status: 400 });
    }
    if (body.length > MAX_BYTES) {
      return Response.json(
        { success: false, error: 'The invoice is too large — ten megabytes is the limit.' },
        { status: 400 },
      );
    }

    const uploaded = await uploadInvoiceToDrive({
      folderId: INVOICE_FOLDER_ID,
      name: fileName(name || file.name, extension),
      mimeType: type,
      body,
    });

    return Response.json({ success: true, data: uploaded });
  } catch (error) {
    // **What went wrong is said plainly.** The three things that can be wrong
    // — the account is not connected, the connection has stopped working, and
    // Google has refused the file — are the same for every kind of upload, so
    // the answer is worked out once, in one place.
    const failure = await driveUploadFailure(error);
    return Response.json(failure.body, { status: failure.status });
  }
}
