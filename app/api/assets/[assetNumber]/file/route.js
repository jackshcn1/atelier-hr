import { requirePermission } from '../../../../../lib/access.js';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import {
  downloadFromDrive,
  driveFileId,
  isDeadConnection,
  clearConnection,
} from '../../../../../lib/googleUserDrive.js';
import { ASSET_FILE_COLUMN } from '../../../../../lib/assetFiles.js';

// The file that belongs to an asset — its photograph, or its invoice.
//
// The picture lives in the restaurant's own Google Drive, owned by the account
// connected to the site. The site serves it back, so nobody needs a Google
// account to see it.
//
// The file id is **never** taken from the request. It is read from the asset,
// so this route can only ever hand out a file the site has on record — it is
// not a way to read anything else in that Drive.

export async function GET(req, { params }) {
  const { error: denied } = await requirePermission(req, 'view_assets');
  if (denied) return denied;

  const { assetNumber } = await params;
  const kind = (new URL(req.url).searchParams.get('kind') || 'photo').trim();
  const column = ASSET_FILE_COLUMN[kind];
  if (!column) {
    return NextResponse.json({ error: 'That kind of file is not one we keep.' }, { status: 400 });
  }

  try {
    const admin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false } },
    );
    const { data: asset, error } = await admin
      .from('assets')
      .select(column)
      .eq('asset_number', assetNumber)
      .maybeSingle();
    if (error) throw error;
    if (!asset) {
      return NextResponse.json({ error: 'That asset is not on the register.' }, { status: 404 });
    }

    const fileId = driveFileId(asset[column]);
    if (!fileId) {
      return NextResponse.json(
        { error: `This asset has no ${kind === 'photo' ? 'photograph' : 'invoice'}.` },
        { status: 404 },
      );
    }

    const file = await downloadFromDrive(fileId);

    return new Response(file.body, {
      status: 200,
      headers: {
        'Content-Type': file.mimeType,
        'Content-Disposition': `inline; filename="${String(file.name).replace(/["\\]/g, '')}"`,
        'Cache-Control': 'private, max-age=300',
      },
    });
  } catch (error) {
    if (error?.code === 'NOT_CONNECTED') {
      return NextResponse.json(
        {
          error:
            "The restaurant's Google account is not connected yet. Open Settings → Google Drive " +
            'and press "Connect Google Drive".',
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
        },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
