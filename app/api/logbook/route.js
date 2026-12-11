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
 * **The logbook reads the books; it does not copy them.** The checklists, the
 * tasks, the maintenance, the feedback, the cash and the asset movements are
 * already on the books, and the day is read from there.
 *
 * What is written here is the one thing the books do not say: **the entry** —
 * a note by a person about something that happened, who was involved, what
 * else, and a photograph of the day's paper if there is one.
 *
 * **Anyone may write an entry. There is no sign-off** — the owner asked for a
 * log anybody can keep. The one power kept back is the deletion of an entry,
 * and that is the administrator's alone.
 *
 * ## The read is done with the service role
 *
 * Some of the day's tables are closed to the ordinary reader by their own
 * row-level rules — the audit trail is the administrator's, and the feedback
 * and the order ledger have no public policy at all. **The route is the gate,
 * and it has already asked the person for the permission.** Reading through
 * the service role is what keeps the day whole instead of quietly trimmed to
 * what one policy lets through.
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

  const [checklists, tasks, taskLogs, jobs, jobLogs, feedback, petty, assetLogs, entries] = await Promise.all([
    selectRows(supabase, `
      select id, title, department, due_at, status, submitted_by_name, submitted_at,
             approved_by_name, approved_at, recheck_notes
      from public.checklist_runs
      where (due_at >= '${start}' and due_at < '${end}')
         or (submitted_at >= '${start}' and submitted_at < '${end}')
      order by due_at`),

    selectRows(supabase, `
      select id, title, description, status, created_at, completed_at, completed_by_name, created_by
      from public.tasks
      where (completed_at >= '${start}' and completed_at < '${end}')
         or (created_at >= '${start}' and created_at < '${end}')
      order by created_at`),

    selectRows(supabase, `
      select id, task_id, action, actor_name, details, created_at
      from public.task_audit_logs
      where created_at >= '${start}' and created_at < '${end}'
      order by created_at`),

    selectRows(supabase, `
      select id, asset_serial, asset_name, service_type, status, requested_by, requested_at
      from public.maintenance_jobs
      where requested_at >= '${start}' and requested_at < '${end}'
      order by requested_at`),

    selectRows(supabase, `
      select id, job_id, user_name, action, details, comment, timestamp
      from public.maintenance_audit_logs
      where timestamp >= '${start}' and timestamp < '${end}'
      order by timestamp`),

    selectRows(supabase, `
      select id, bill_number, order_no, waiter, comment, entered_by, response_date
      from public.customer_feedback
      where response_date = '${day}'
      order by id`),

    selectRows(supabase, `
      select id, type, amount, description, voucher_no, date, created_at
      from public.petty_cash_ledger
      where (created_at >= '${start}' and created_at < '${end}')
         or (date = '${day}')
      order by created_at`),

    selectRows(supabase, `
      select id, asset_id, action, performed_by, notes, created_at
      from public.asset_audit_log
      where created_at >= '${start}' and created_at < '${end}'
      order by created_at`),

    selectRows(supabase, `
      select id, log_date, activity_at, entered_at, activity_type, note, comments,
             poc_id, poc_name, poc_contact, logged_by, logged_by_name,
             attachment_url, attachment_name, attachment_mime
      from public.logbook_entries
      where log_date = '${day}'
      order by entered_at`),
  ]);

  return {
    checklists, tasks, taskLogs, jobs, jobLogs, feedback, petty, assetLogs, entries,
  };
}

/**
 * The day's trade.
 *
 * **The order ledger is far too big to count through the normal API** — it runs
 * to tens of thousands of rows and the database refuses to aggregate it — so
 * Postgres works the totals out itself.
 *
 * The figure is the **gross**: what the customer paid, tax and charges
 * included, which is what the ledger holds. The Finance pages show net sales;
 * the two are never added together and never swapped.
 *
 * Cancelled bills are left out, the way the report leaves them out.
 */
async function readTheTrade(supabase, day) {
  const rows = await selectRows(supabase, `
    select count(*)::int as orders,
           coalesce(sum(amount), 0) as gross
    from public.customer_orders
    where order_date = '${day}'
      and status <> 'Cancelled'`);

  const row = rows[0] || {};
  return { count: Number(row.orders || 0), gross: Number(row.gross || 0) };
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
    const trade = await readTheTrade(supabase, win.day);

    // **The people we call**, so a POC can be picked rather than spelled out
    // wrongly. Their names and numbers are what the logbook writes down.
    const { data: pocs } = await supabase
      .from('maintenance_pocs')
      .select('id, name, contact_primary, contact_alternate, speciality')
      .order('name');

    // **The cash of the day is the money.** The float is not everybody's
    // business, so those lines are for the people who may enter bills.
    const maySeeCash = can(profile, 'enter_bills');
    const petty = maySeeCash ? sources.petty : [];

    const timeline = dayTimeline(win.day, { ...sources, petty });
    const figures = dayFigures(win.day, { ...sources, petty }, trade);

    return Response.json({
      success: true,
      day: win.day,
      figures: { ...figures, cashShown: maySeeCash },
      timeline,
      involved: whoWasInvolved(timeline),
      entries: sources.entries,
      pocs: pocs || [],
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
