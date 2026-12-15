/**
 * app/api/finance/day-closing/complimentary/[id]/receipt/route.js — the signed
 * copy of an owner complimentary bill.
 *
 * The copy lives in the restaurant's own Google Drive, owned by the account
 * connected to the site. **The site serves it back**, so nobody needs a
 * Google account to see it.
 *
 * **The file id is never taken from the request.** It is read from the bill,
 * so this route can only ever hand out a copy the site has on record — it is
 * not a way to read anything else in that Drive.
 */
import { requirePermission } from '../../../../../../../lib/access.js';
import { getSupabase } from '../../../../../../../lib/supabaseServer.js';
import {
  clearConnection,
  downloadFromDrive,
  driveFileId,
  isDeadConnection,
} from '../../../../../../../lib/googleUserDrive.js';

export async function GET(request, { params }) {
  const { denied } = await requirePermission(request, 'view_owner_complimentary');
  if (denied) return denied;

  try {
    const { id } = await params;

    const { data: bill, error } = await getSupabase()
      .from('owner_complimentary_bills')
      .select('receipt_url, receipt_file_id')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;

    const fileId = bill?.receipt_file_id || driveFileId(bill?.receipt_url);
    if (!fileId) {
      return Response.json({ error: 'This bill has no signed copy.' }, { status: 404 });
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
      return Response.json(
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
      return Response.json(
        {
          error:
            'The Google connection has stopped working — it may have expired or been revoked. ' +
            'Open Settings → Google Drive and press "Connect Google Drive" again.',
        },
        { status: 503 },
      );
    }
    return Response.json({ error: error.message }, { status: 500 });
  }
}
