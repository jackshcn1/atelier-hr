import { requirePermission } from '../../../../lib/access.js';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import {
  ASSET_INVOICE_FOLDER_NAME,
  ASSET_PHOTO_FOLDER_NAME,
  uploadAssetFileToDrive,
  isDeadConnection,
  clearConnection,
} from '../../../../lib/googleUserDrive.js';
import { actorFromRequest } from '../../../../lib/actor.js';
import { safeFileName, assetFileName, ASSET_FILE_COLUMN } from '../../../../lib/assetFiles.js';

// A file that belongs to an asset — its photograph, or the invoice it was
// bought on.
//
// The file goes into the restaurant's own Google Drive, in a folder of its
// own, and the asset keeps the link to it. The site serves the file back, so
// nobody needs a Google account to see it.
//
// **One file can belong to several assets.** Twelve chairs bought on one
// invoice share the invoice, and one photograph of the model covers all
// twelve — so the file is written once and the link goes on every asset it
// belongs to.
//
// The file is uploaded as the **connected account**, not the service account:
// Google gives a service account no Drive storage of its own, so a file it
// creates is refused with "Service Accounts do not have storage quota".

/** What may be uploaded, and where it goes. */
const KINDS = {
  photo: {
    column: ASSET_FILE_COLUMN.photo,
    folder: ASSET_PHOTO_FOLDER_NAME,
    label: 'photograph',
    types: {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
    },
  },
  invoice: {
    column: ASSET_FILE_COLUMN.invoice,
    folder: ASSET_INVOICE_FOLDER_NAME,
    label: 'invoice',
    types: {
      'application/pdf': 'pdf',
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/png': 'png',
    },
  },
};

// A photograph or an invoice. Ten megabytes is plenty.
const MAX_BYTES = 10 * 1024 * 1024;

/** The word a person sees when the write was refused because of who they are. */
function writeRefused(error) {
  const message = error?.message || '';
  if (/row-level security|permission denied|not authorized/i.test(message)) {
    return 'Only an administrator, or someone with the settings permission, can change the asset register.';
  }
  return message;
}

export async function POST(req) {
  const { error: denied } = await requirePermission(req, 'view_assets');
  if (denied) return denied;

  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return NextResponse.json({ error: 'Sign in to attach a file to an asset.' }, { status: 401 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      global: { headers: { Authorization: 'Bearer ' + token } },
      auth: { persistSession: false },
    },
  );

  try {
    const form = await req.formData();
    const file = form.get('file');
    const kind = String(form.get('kind') || '').trim();
    const numbers = String(form.get('asset_numbers') || '')
      .split(',')
      .map(n => n.trim())
      .filter(Boolean);

    if (!file || typeof file === 'string') {
      return NextResponse.json({ error: 'No file was sent.' }, { status: 400 });
    }
    if (!KINDS[kind]) {
      return NextResponse.json({ error: 'That kind of file is not one we keep.' }, { status: 400 });
    }
    if (numbers.length === 0) {
      return NextResponse.json({ error: 'The file was not attached to any asset.' }, { status: 400 });
    }

    const spec = KINDS[kind];
    const type = String(file.type || '').toLowerCase();
    const extension = spec.types[type];
    if (!extension) {
      return NextResponse.json(
        {
          error: kind === 'photo'
            ? 'The photograph has to be a JPEG, a PNG or a WebP image.'
            : 'The invoice has to be a PDF or an image (JPEG or PNG).',
        },
        { status: 400 },
      );
    }

    const body = Buffer.from(await file.arrayBuffer());
    if (body.length === 0) {
      return NextResponse.json({ error: 'The file is empty.' }, { status: 400 });
    }
    if (body.length > MAX_BYTES) {
      return NextResponse.json(
        { error: 'The file is too large — ten megabytes is the limit.' },
        { status: 400 },
      );
    }

    // The assets are read first: a file is a file *of those assets*.
    const { data: assets, error: assetsErr } = await supabase
      .from('assets')
      .select(`asset_number, ${spec.column}`)
      .in('asset_number', numbers);
    if (assetsErr) {
      return NextResponse.json({ error: writeRefused(assetsErr) }, { status: 403 });
    }
    const found = (assets || []).map(a => a.asset_number);
    const missing = numbers.filter(n => !found.includes(n));
    if (missing.length) {
      return NextResponse.json(
        { error: `Not on the register: ${missing.join(', ')}.` },
        { status: 404 },
      );
    }

    const uploaded = await uploadAssetFileToDrive({
      folderName: spec.folder,
      fileName: assetFileName(found, safeFileName(file.name, extension), extension),
      mimeType: type,
      body,
    });

    // The link goes on every asset the file belongs to.
    const { error: updateErr } = await supabase
      .from('assets')
      .update({ [spec.column]: uploaded.link })
      .in('asset_number', found);
    if (updateErr) {
      return NextResponse.json({ error: writeRefused(updateErr) }, { status: 403 });
    }

    // The change is written into the asset's history by the server, naming the
    // person who made it.
    const who = await actorFromRequest(req);
    const previousByNumber = new Map((assets || []).map(a => [a.asset_number, a[spec.column]]));
    const { error: logErr } = await supabase.from('asset_audit_log').insert(
      found.map(number => ({
        asset_id: number,
        action: 'updated',
        previous_value: previousByNumber.get(number) || null,
        new_value: uploaded.name,
        notes: `Added the ${spec.label}${found.length > 1 ? ` for ${found.length} assets` : ''}`,
        performed_by: who,
        created_at: new Date().toISOString(),
      })),
    );
    if (logErr) {
      console.error(`The file was attached but its history was not written: ${logErr.message}`);
    }

    return NextResponse.json({
      ok: true,
      link: uploaded.link,
      name: uploaded.name,
      assets: found,
      historyWritten: !logErr,
    });
  } catch (error) {
    if (error?.code === 'NOT_CONNECTED') {
      return NextResponse.json(
        {
          error:
            'A Google account is not connected to the site yet. Open Settings → Google Drive and ' +
            'press "Connect Google Drive", then attach the file again.',
          connectUrl: '/api/google-drive/connect',
        },
        { status: 503 },
      );
    }
    if (isDeadConnection(error)) {
      await clearConnection().catch(() => {});
      return NextResponse.json(
        {
          error:
            'The Google connection has stopped working — it may have expired or been revoked. ' +
            'Open Settings → Google Drive and press "Connect Google Drive" again.',
          connectUrl: '/api/google-drive/connect',
        },
        { status: 503 },
      );
    }
    const status = error?.response?.status;
    if (status === 403) {
      return NextResponse.json(
        { error: 'Google refused the upload (403). The connected account may not have access to Drive.' },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
