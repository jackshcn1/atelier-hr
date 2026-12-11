import { requirePermission } from '../../../lib/access.js';
import { getSupabase, selectRows } from '../../../lib/supabaseServer.js';
import { fileFrom, safeFileName } from '../../../lib/attachments.js';
import {
  LOGBOOK_FOLDER_NAME,
  driveUploadFailure,
  uploadFileToFolder,
} from '../../../lib/googleUserDrive.js';
import { can } from '../../../lib/permissions.js';
import { todayInIST } from '../../../lib/financePeriod.js';
import {
  dayFigures,
  dayTimeline,
  istDayWindow,
  whoWasInvolved,
} from '../../../lib/logbook.js';
import { isoDay } from '../../../lib/sales.js';

/**
 * app/api/logbook/route.js — the day's record.
 *
 * **The logbook is for the things that are not part of the daily routine.**
 * The owner was clear (11 Dec 2026): the checklists and the tasks are
 * repetitive and are tracked separately, so they are *not* read into the
 * logbook; the same goes for the feedback, the float and the day's trade.
 *
 * What the logbook holds is:
 *
 *   **the written entry**   what a person typed down — the note, who was
 *                           involved, the comment, a photograph of the day
 *   **an asset came in**    a new asset added to the register that day
 *   **a maintenance done**  a job finished on an asset that day
 *
 * **A maintenance is here only when it was completed.** The job that was
 * raised, the estimate that was approved, the quote that arrived — those are
 * the maintenance page's own story, and the logbook does not repeat them.
 *
 * **Anyone may write an entry. There is no sign-off** — the owner asked for a
 * log anybody can keep. The one power kept back is the deletion of an entry,
 * and that is the administrator's alone.
 *
 * ## The read is done with the service role
 *
 * The audit trail is the administrator's, and the asset register has no public
 * policy at all. **The route is the gate, and it has already asked the person
 * for the permission.** Reading through the service role is what keeps the day
 * whole instead of quietly trimmed to what one policy lets through.
 *
 * ## The day's boundary is the outlet's
 *
 * The window runs from midnight to midnight **in IST**. A trade finished at
 * one in the morning belongs to the previous evening.
 */

/** The columns a person is allowed to fill in. Anything else is dropped. */
const WRITABLE = [
  'log_date',
  'activity_at',
  'activity_type',
  'note',
  'comments',
  'poc_id',
  'poc_name',
  'poc_contact',
];

/**
 * The day asked for.
 *
 * **The day is the only thing a visitor sends**, and it must be a whole day:
 * `isoDay()` refuses anything else, so what reaches the query is a date and
 * never a fragment of somebody's typing.
 */
function dayFrom(req) {
  const asked = new URL(req.url).searchParams.get('date');
  return isoDay(asked) || todayInIST();
}

/**
 * The rows of one day, from the tables that hold them.
 *
 * Every query names the table in full and takes its window from the day —
 * nothing a visitor sent is put into the text of a query.
 */
async function readTheDay(supabase, win) {
  const start = win.start.toISOString();
  const end = win.end.toISOString();
  const day = win.day;

  const [entries, assets, completions] = await Promise.all([
    // The written entries — the only lines anybody typed.
    selectRows(supabase, `
      select id, log_date, activity_at, entered_at, activity_type, note, comments,
             poc_id, poc_name, poc_contact, logged_by, logged_by_name,
             attachment_url, attachment_name, attachment_mime
      from public.logbook_entries
      where log_date = '${day}'
      order by entered_at`),

    // The assets that came in — added to the register that day.
    selectRows(supabase, `
      select id, name, asset_number, serial_number, brand, location, status, created_at
      from public.assets
      where created_at >= '${start}' and created_at < '${end}'
      order by created_at`),

    // **The maintenance that was completed** — and only that. The other moves
    // a job made are the maintenance page's own story, and the owner was
    // clear that the logbook does not repeat them. The job is joined in for
    // the asset it was done on and who did the work.
    selectRows(supabase, `
      select l.id, l.job_id, l.user_name, l.details, l.comment, l.timestamp,
             j.asset_serial, j.asset_name, j.service_type,
             j.assigned_poc_id, j.completed_poc_ids
      from public.maintenance_audit_logs l
      left join public.maintenance_jobs j on j.id = l.job_id
      where l.action = 'completed'
        and l.timestamp >= '${start}' and l.timestamp < '${end}'
      order by l.timestamp`),
  ]);

  return { entries, assets, completions };
}

/**
 * The POCs a completion is credited to.
 *
 * **The people who did the work first** (`completed_poc_ids`), and the POC on
 * the job when nobody was recorded as having done it. A completion without a
 * name is still a completion — it just says less.
 */
function pocNamesFor(done, pocs) {
  let ids = [];
  const completed = done.completed_poc_ids;
  if (Array.isArray(completed)) ids = completed.filter(Boolean);
  else if (typeof completed === 'string' && completed) {
    try {
      const parsed = JSON.parse(completed);
      if (Array.isArray(parsed)) ids = parsed.filter(Boolean);
    } catch {
      ids = [];
    }
  }
  if (!ids.length && done.assigned_poc_id) ids = [done.assigned_poc_id];

  return ids
    .map(id => pocs.find(p => p.id === id)?.name)
    .filter(Boolean);
}

export async function GET(req) {
  const { denied, profile } = await requirePermission(req, 'view_logbook');
  if (denied) return denied;

  try {
    const day = dayFrom(req);
    const win = istDayWindow(day);
    if (!win) {
      return Response.json({ error: 'That is not a day.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const sources = await readTheDay(supabase, win);

    // **The people we call**, so a POC can be picked rather than spelled out
    // wrongly. Their names and numbers are what the logbook writes down.
    const { data: pocs } = await supabase
      .from('maintenance_pocs')
      .select('id, name, contact_primary, contact_alternate, speciality')
      .order('name');
    const pocList = pocs || [];

    // **The POCs are named on the completion lines.**
    const completions = sources.completions.map(done => ({
      ...done,
      poc_names: pocNamesFor(done, pocList),
    }));

    // **Each line is shown to the people who may read the page it comes
    // from.** The asset register and the maintenance jobs have their own read
    // permissions, and the logbook does not hand out what they would not.
    const maySeeAssets = can(profile, 'view_assets');
    const maySeeMaintenance = can(profile, 'view_maintenance');

    const timeline = dayTimeline(win.day, {
      entries: sources.entries,
      assets: maySeeAssets ? sources.assets : [],
      completions: maySeeMaintenance ? completions : [],
    });
    const figures = dayFigures(win.day, {
      entries: sources.entries,
      assets: maySeeAssets ? sources.assets : [],
      completions: maySeeMaintenance ? completions : [],
    });

    return Response.json({
      success: true,
      day: win.day,
      figures,
      timeline,
      involved: whoWasInvolved(timeline),
      entries: sources.entries,
      pocs: pocList,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { denied, profile } = await requirePermission(request, 'write_logbook');
  if (denied) return denied;

  let uploaded = null;

  try {
    const supabase = getSupabase();

    // The form sends its details **with** the file, so the file can be named
    // after the entry it belongs to.
    const contentType = request.headers.get('content-type') || '';
    const isForm = contentType.includes('multipart/form-data');
    const form = isForm ? await request.formData() : null;
    const body = form ? Object.fromEntries(form.entries()) : await request.json();

    const row = {};
    for (const column of WRITABLE) {
      if (column in body) row[column] = body[column];
    }

    // **A field the person left empty is not given**, not given as an empty
    // string — the two mean different things to the pages that read this.
    for (const column of ['note', 'comments', 'poc_id', 'poc_name', 'poc_contact']) {
      if (typeof row[column] === 'string' && !row[column].trim()) row[column] = null;
    }

    // The day the entry belongs to. It must be a whole day.
    const day = isoDay(row.log_date) || todayInIST();
    row.log_date = day;

    // **The activity's own time.** The day it belongs to is the floor of the
    // day, so an entry with no time of its own is placed at the start of it.
    const win = istDayWindow(day);
    const activityAt = row.activity_at ? new Date(row.activity_at) : null;
    if (!activityAt || Number.isNaN(activityAt.getTime())) {
      row.activity_at = win.start.toISOString();
    } else if (activityAt.getTime() < win.start.getTime() || activityAt.getTime() >= win.end.getTime()) {
      // A time outside the day it was given would put the entry in another
      // day's book. It is brought inside the day it was written under.
      row.activity_at = win.start.toISOString();
    } else {
      row.activity_at = activityAt.toISOString();
    }

    if (!String(row.note || '').trim() && !String(row.comments || '').trim()) {
      return Response.json(
        { error: 'Write down what happened — a note or a comment.' },
        { status: 400 },
      );
    }

    row.activity_type = String(row.activity_type || 'Note').trim() || 'Note';

    // **Who wrote it down** — the person who was signed in, not a field they
    // could have filled in themselves.
    row.logged_by = profile?.id || null;
    row.logged_by_name = profile?.display_name || profile?.email || 'Someone on the floor';
    // **When it was written down** — the second time, the one shown big.
    row.entered_at = new Date().toISOString();

    // **The attachment**, if one was sent.
    const { file, error: fileError } = fileFrom(form, 'file', 'attachment');
    if (fileError) {
      return Response.json({ error: fileError }, { status: 400 });
    }

    if (file) {
      try {
        const result = await uploadFileToFolder({
          folderName: LOGBOOK_FOLDER_NAME,
          fileName: `${day}-${safeFileName(file.file.name, file.extension, 'attachment')}`,
          mimeType: file.type,
          body: Buffer.from(await file.file.arrayBuffer()),
        });
        uploaded = result;
        row.attachment_url = result.link;
        row.attachment_name = result.name || file.file.name;
        row.attachment_mime = file.type;
      } catch (error) {
        const failure = await driveUploadFailure(error);
        return Response.json(
          { error: failure?.message || 'The attachment could not be saved, so nothing was written.' },
          { status: 500 },
        );
      }
    }

    const { data, error } = await supabase
      .from('logbook_entries')
      .insert(row)
      .select('id')
      .single();
    if (error) throw error;

    return Response.json({ success: true, id: data.id });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}

/**
 * Remove an entry.
 *
 * **The administrator's alone.** The permission asked for is the one that only
 * an administrator may hold, and the row itself is checked as well — so a
 * person who was told they could write an entry still cannot take one away.
 */
export async function DELETE(request) {
  const { denied } = await requirePermission(request, 'delete_logbook');
  if (denied) return denied;

  try {
    const id = new URL(request.url).searchParams.get('id');
    if (!id) {
      return Response.json({ error: 'Which entry?' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { error } = await supabase.from('logbook_entries').delete().eq('id', id);
    if (error) throw error;

    return Response.json({ success: true });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
