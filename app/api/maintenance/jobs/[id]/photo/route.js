import { requirePermission } from '../../../../../../lib/access.js';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import {
  uploadJobPhotoToDrive,
  downloadFromDrive,
  driveFileId,
  isDeadConnection,
  clearConnection,
} from '../../../../../../lib/googleUserDrive.js';
import { actorFromRequest } from '../../../../../../lib/actor.js';

// The photograph of a completed job.
//
// The picture lives in the restaurant's own Google Drive, owned by the account
// connected to the site — a service account cannot store files, so the upload
// is made as that account. The job keeps the link, and the site serves the
// picture back, so nobody needs a Google account to see it.
//
// The file id is **never** taken from the request. It is read from the job, so
// this route can only ever hand out a picture the site has on record — it is
// not a way to read anything else in that Drive.

const ALLOWED = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

// A photograph of a repair. Ten megabytes is plenty.
const MAX_BYTES = 10 * 1024 * 1024;

/** A safe file name — the one the file is given in Drive. */
function fileName(name, extension) {
  const base = String(name || 'photo')
    .replace(/\.[A-Za-z0-9]+$/, '')
    .replace(/[^A-Za-z0-9 _.-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'photo';
  return `${base}.${extension}`;
}

/** The account's own client — the write goes through it, so the database's rules decide. */
function userClient(token) {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: 'Bearer ' + token } },
    auth: { persistSession: false }
  });
}

export async function POST(req, { params }) {
  const { error: denied } = await requirePermission(req, 'view_maintenance');
  if (denied) return denied;

  const { id } = await params;
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return NextResponse.json({ error: 'Sign in to add a photograph.' }, { status: 401 });
  }

  try {
    const form = await req.formData();
    const file = form.get('file');
    if (!file || typeof file === 'string') {
      return NextResponse.json({ error: 'No photograph was sent.' }, { status: 400 });
    }

    const type = String(file.type || '').toLowerCase();
    const extension = ALLOWED[type];
    if (!extension) {
      return NextResponse.json(
        { error: 'The photograph has to be a JPEG, a PNG or a WebP image.' },
        { status: 400 },
      );
    }

    const body = Buffer.from(await file.arrayBuffer());
    if (body.length === 0) {
      return NextResponse.json({ error: 'The photograph is empty.' }, { status: 400 });
    }
    if (body.length > MAX_BYTES) {
      return NextResponse.json(
        { error: 'The photograph is too large — ten megabytes is the limit.' },
        { status: 400 },
      );
    }

    // The job is read first: a photograph is a photograph *of that job*.
    const supabase = userClient(token);
    const { data: job, error: jobErr } = await supabase
      .from('maintenance_jobs')
      .select('id, asset_serial')
      .eq('id', id)
      .maybeSingle();
    if (jobErr) return NextResponse.json({ error: jobErr.message }, { status: 500 });
    if (!job) {
      return NextResponse.json({ error: 'That job is not on the books.' }, { status: 404 });
    }

    const uploaded = await uploadJobPhotoToDrive({
      jobId: job.id,
      assetSerial: job.asset_serial,
      name: fileName(file.name, extension),
      mimeType: type,
      body,
    });

    const { error: saveErr } = await supabase
      .from('maintenance_jobs')
      .update({ completion_image: uploaded.link })
      .eq('id', id);
    if (saveErr) {
      return NextResponse.json({ error: saveErr.message }, { status: 500 });
    }

    // The change is written into the job's history by the server, naming the
    // person who made it.
    const who = await actorFromRequest(req);
    const { error: logErr } = await supabase.from('maintenance_audit_logs').insert({
      job_id: id,
      user_name: who,
      action: 'photo_added',
      details: 'Added a photograph of the completed job',
      comment: uploaded.name,
      timestamp: new Date().toISOString(),
    });
    if (logErr) {
      // The photograph is saved either way — but the record of it is not, and
      // that is said out loud rather than swallowed.
      console.error(`The photograph was added but its history was not written: ${logErr.message}`);
      return NextResponse.json({ ok: true, link: uploaded.link, historyWritten: false });
    }

    return NextResponse.json({ ok: true, link: uploaded.link, name: uploaded.name, historyWritten: true });
  } catch (error) {
    if (error?.code === 'NOT_CONNECTED') {
      return NextResponse.json(
        {
          error:
            'A Google account is not connected to the site yet. Open Settings → Google Drive and ' +
            'press "Connect Google Drive", then add the photograph again.',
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

/** The photograph itself, served to whoever is signed in. */
export async function GET(req, { params }) {
  const { error: denied } = await requirePermission(req, 'view_maintenance');
  if (denied) return denied;

  const { id } = await params;

  try {
    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false }
    });
    const { data: job, error } = await admin
      .from('maintenance_jobs')
      .select('completion_image')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!job) {
      return NextResponse.json({ error: 'That job is not on the books.' }, { status: 404 });
    }

    const fileId = driveFileId(job.completion_image);
    if (!fileId) {
      return NextResponse.json({ error: 'This job has no photograph.' }, { status: 404 });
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
