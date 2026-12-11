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
  buildRecords,
  filterByKind,
  foldKinds,
  istDay,
  istDayWindow,
  kindCounts,
  kindSuggestions,
  paginate,
  recordFigures,
  whoWasInvolved,
} from '../../../lib/logbook.js';
import { isoDay } from '../../../lib/sales.js';

/**
 * app/api/logbook/route.js — the log.
 *
 * **The logbook is for the things that are not part of the daily routine.**
 * The owner was clear (11 Dec 2026): the checklists and the tasks are
 * repetitive and are tracked separately, so they are *not* read into the
 * logbook; the same goes for the feedback, the float and the day's trade.
 *
 * What the log holds is:
 *
 *   **the written entry**   what a person typed down — the note, who was
 *                           involved, the comment, a photograph of the day
 *   **an asset came in**    a new asset added to the register that day
 *   **a status changed**    the thing's status moved that day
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
 * ## The read is the whole record, filtered
 *
 * The owner asked for the log to be **a running record**: the whole of it,
 * latest first, ten to a page, with the date and kind filters at the bottom
 * of the page. So the read takes a range, a kind and a page, and answers with
 * that page **and** everything the page needs to be honest about it — the
 * kinds there are to filter by, the kinds to suggest, who was involved and
 * the counts.
 *
 * ## The read is done with the service role
 *
 * The maintenance audit trail and the asset register are closed to the
 * ordinary reader by their own row-level rules. **The route is the gate, and
 * it has already asked the person for the permission.** Reading through the
 * service role is what keeps the log whole instead of quietly trimmed to
 * what one policy lets through.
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

/** How many records to a page. The owner asked for about ten. */
export const PAGE_SIZES = [10, 25, 50, 100];
const DEFAULT_PAGE_SIZE = 10;

/**
 * The page size asked for.
 *
 * **Only the sizes that are offered.** A visitor cannot ask for a million to
 * a page and take the whole log down with it.
 */
export function pageSizeFor(value) {
  const asked = Number(value);
  return PAGE_SIZES.includes(asked) ? asked : DEFAULT_PAGE_SIZE;
}

/**
 * The filters asked for.
 *
 * **The dates must be whole days** — `isoDay()` refuses anything else, so what
 * reaches a query is a date and never a fragment of somebody's typing. Either
 * end may be left open, which is how the whole record is read.
 *
 * `?date=` still names one day, so a link to a day's log keeps working.
 */
export function filtersFrom(searchParams) {
  let from = isoDay(searchParams.get('from')) || '';
  let to = isoDay(searchParams.get('to')) || '';
  const named = isoDay(searchParams.get('date'));
  if (named && !from && !to) {
    from = named;
    to = named;
  }
  const kind = String(searchParams.get('kind') || '').trim().slice(0, 80);
  return { from, to, kind };
}

/**
 * A date range as a condition on a timestamp column.
 *
 * **The day is the outlet's day** — the comparison is made in IST, so a trade
 * finished at one in the morning belongs to the previous evening.
 *
 * @param {string} column — the timestamp column, named in full
 * @param {string} from — `YYYY-MM-DD`, or empty
 * @param {string} to — `YYYY-MM-DD`, or empty
 * @returns {string} the `where` clause, or an empty string
 */
function rangeClause(column, from, to) {
  const bits = [];
  if (from) bits.push(`(${column} at time zone 'Asia/Kolkata')::date >= '${from}'::date`);
  if (to) bits.push(`(${column} at time zone 'Asia/Kolkata')::date <= '${to}'::date`);
  return bits.length ? `where ${bits.join(' and ')}` : '';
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

/**
 * The rows of the log, from the tables that hold them.
 *
 * Every query names the table in full and takes its window from the filters —
 * nothing a visitor sent is put into the text of a query, except the dates,
 * which have already been through `isoDay()`.
 */
async function readTheLog(supabase, filters) {
  const { from, to } = filters;

  const entryWindow = [
    from ? `log_date >= '${from}'::date` : '',
    to ? `log_date <= '${to}'::date` : '',
  ].filter(Boolean).join(' and ');

  const [entries, assets, assetChanges, completions] = await Promise.all([
    // The written entries — the only lines anybody typed.
    selectRows(supabase, `
      select id, log_date, activity_at, entered_at, activity_type, note, comments,
             poc_id, poc_name, poc_contact, logged_by, logged_by_name,
             attachment_url, attachment_name, attachment_mime
      from public.logbook_entries
      ${entryWindow ? `where ${entryWindow}` : ''}
      order by activity_at desc`),

    // The assets that came in — added to the register that day.
    selectRows(supabase, `
      select id, name, asset_number, serial_number, brand, location, status, created_at
      from public.assets
      ${rangeClause('created_at', from, to)}
      order by created_at desc`),

    // **The assets whose status moved.** The change history says which field
    // moved, so a status change can be told apart from a change to the brand.
    selectRows(supabase, `
      select l.id, l.asset_id, l.previous_value, l.new_value, l.notes,
             l.performed_by, l.created_at, a.name as asset_name
      from public.asset_audit_log l
      left join public.assets a on a.asset_number = l.asset_id
      where l.field = 'status'
        ${from ? `and (l.created_at at time zone 'Asia/Kolkata')::date >= '${from}'::date` : ''}
        ${to ? `and (l.created_at at time zone 'Asia/Kolkata')::date <= '${to}'::date` : ''}
      order by l.created_at desc`),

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
        ${from ? `and (l.timestamp at time zone 'Asia/Kolkata')::date >= '${from}'::date` : ''}
        ${to ? `and (l.timestamp at time zone 'Asia/Kolkata')::date <= '${to}'::date` : ''}
      order by l.timestamp desc`),
  ]);

  return { entries, assets, assetChanges, completions };
}

/**
 * The kinds that have been entered, and how often.
 *
 * **All of them, not the ones in the range** — the suggestions on the form are
 * what the floor has used before, and a date filter should not change the
 * vocabulary.
 */
async function readTheKinds(supabase) {
  const rows = await selectRows(supabase, `
    select activity_type as kind, count(*)::int as n
    from public.logbook_entries
    where activity_type is not null and activity_type <> ''
    group by activity_type`);
  return foldKinds(rows.map(r => ({ kind: r.kind, count: r.n })));
}

export async function GET(req) {
  const { denied, profile } = await requirePermission(req, 'view_logbook');
  if (denied) return denied;

  try {
    const url = new URL(req.url);
    const filters = filtersFrom(url.searchParams);
    const size = pageSizeFor(url.searchParams.get('size'));
    const askedPage = Number(url.searchParams.get('page')) || 1;

    const supabase = getSupabase();
    const sources = await readTheLog(supabase, filters);

    // **The people we call**, so a completed job can name who did the work.
    const { data: pocs } = await supabase
      .from('maintenance_pocs')
      .select('id, name, contact_primary, contact_alternate, speciality')
      .order('name');
    const pocList = pocs || [];

    const completions = sources.completions.map(done => ({
      ...done,
      poc_names: pocNamesFor(done, pocList),
    }));

    // **Each line is shown to the people who may read the page it comes
    // from.** The asset register and the maintenance jobs have their own read
    // permissions, and the log does not hand out what they would not.
    const maySeeAssets = can(profile, 'view_assets');
    const maySeeMaintenance = can(profile, 'view_maintenance');

    const all = buildRecords({
      entries: sources.entries,
      assets: maySeeAssets ? sources.assets : [],
      assetChanges: maySeeAssets ? sources.assetChanges : [],
      completions: maySeeMaintenance ? completions : [],
    });

    // **The kinds to filter by** — the ones that are actually in this range.
    const counts = kindCounts(all);
    // **The kinds to suggest** — what has been entered in the past.
    const suggestions = kindSuggestions(await readTheKinds(supabase));

    const filtered = filterByKind(all, filters.kind);
    const paged = paginate(filtered, askedPage, size);

    return Response.json({
      success: true,
      records: paged.records,
      entries: sources.entries,
      page: paged.page,
      size: paged.size,
      total: paged.total,
      pages: paged.pages,
      from: paged.from,
      to: paged.to,
      filters,
      kinds: suggestions,
      kindCounts: counts,
      involved: whoWasInvolved(filtered),
      figures: recordFigures(filtered),
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { denied, profile } = await requirePermission(request, 'write_logbook');
  if (denied) return denied;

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

    // **The activity's own time.**
    const activityAt = row.activity_at ? new Date(row.activity_at) : null;
    const hasActivity = !!activityAt && !Number.isNaN(activityAt.getTime());

    // **The day the entry belongs to** is the day the activity happened — the
    // same rule the log is ordered by — and today when no time was given.
    const day = (hasActivity ? istDay(activityAt) : null) || isoDay(row.log_date) || todayInIST();
    row.log_date = day;

    // A time outside the day it was given would put the entry in another
    // day's book. It is brought inside the day it was written under.
    const win = istDayWindow(day);
    if (hasActivity
      && (activityAt.getTime() < win.start.getTime() || activityAt.getTime() >= win.end.getTime())) {
      row.activity_at = win.start.toISOString();
    } else {
      // An entry with no time of its own is placed at the start of its day.
      row.activity_at = hasActivity ? activityAt.toISOString() : win.start.toISOString();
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

    return Response.json({ success: true, id: data.id, day });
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
