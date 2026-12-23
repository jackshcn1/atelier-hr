import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';

// The CV of a candidate.
//
// The CV lives in the site's own Supabase Storage bucket, `documents`, and the
// bucket is **private** — so the browser cannot fetch it by itself, and a
// public URL would either serve a CV to anybody who guessed the path or fail
// outright. The site serves it back, the way it serves a petty cash receipt
// from the restaurant's Drive.
//
// **The path is never taken from the request.** The request names a candidate
// and nothing else; the path is read from that candidate's own row, so this
// route can only ever hand out a CV the site has on record.
//
// **The file is named after the candidate, not after itself.** The upload
// stored the file under a name of its own making — `resumes/1793257152769_47bd2.pdf` —
// and the original name of the file was never kept. A CV that downloads as
// `1793257152769_47bd2.pdf` is not a document anybody can file; one that
// downloads as `CAN0023-Rakesh-Kunwar.pdf` is.
//
// The bucket holds more than CVs, so the path is checked to be one of the
// site's own resume paths before it is read.

const BUCKET = 'documents';

/** The paths this route is willing to read. */
const RESUME = /^resumes\/[A-Za-z0-9._-]+$/;

/** What a file of this name is, when the browser is not told. */
const MIME = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/**
 * The name the file goes out under — the candidate's own identity, and the
 * extension the file already carries.
 */
function fileNameFor(candidate, path) {
  const ext = String(path).split('.').pop().toLowerCase();
  const names = [candidate.serial, candidate.first_name, candidate.last_name]
    .filter(Boolean)
    .join('-')
    .replace(/[^A-Za-z0-9.-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${names || 'cv'}.${ext}`;
}

export async function GET(request, { params }) {
  const { denied } = await requirePermission(request, 'view_recruitment');
  if (denied) return denied;

  try {
    const { id } = await params;
    const candidateId = Number(id);
    if (!Number.isInteger(candidateId) || candidateId <= 0) {
      return Response.json({ error: 'That candidate is not one of ours.' }, { status: 400 });
    }

    const supabase = getSupabase();

    // The candidate, and the path on his own row. The request does not get to
    // say which path.
    const { data: candidate, error } = await supabase
      .from('candidates')
      .select('id, serial, first_name, last_name, cv_url')
      .eq('id', candidateId)
      .maybeSingle();
    if (error) throw error;

    if (!candidate) {
      return Response.json({ error: 'That candidate is not in the book.' }, { status: 404 });
    }
    if (!candidate.cv_url) {
      return Response.json(
        { error: `${candidate.first_name || 'This candidate'} has no CV attached.` },
        { status: 404 },
      );
    }
    if (!RESUME.test(candidate.cv_url)) {
      return Response.json({ error: 'That CV is not one of ours.' }, { status: 404 });
    }

    const { data: file, error: downloadError } = await supabase.storage
      .from(BUCKET)
      .download(candidate.cv_url);
    if (downloadError) {
      if (downloadError.message?.includes('not found') || downloadError.statusCode === 404) {
        return Response.json(
          { error: 'The CV was attached but the file itself is missing.' },
          { status: 404 },
        );
      }
      throw downloadError;
    }

    const path = candidate.cv_url;
    const ext = path.split('.').pop().toLowerCase();

    return new Response(file, {
      status: 200,
      headers: {
        'Content-Type': file.type || MIME[ext] || 'application/octet-stream',
        'Content-Disposition': `inline; filename="${fileNameFor(candidate, path)}"`,
        'Cache-Control': 'private, max-age=300',
      },
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
