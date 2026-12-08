import { requirePermission } from '../../../../../lib/access.js';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { currentActor } from '../../../../../lib/actor.js';

function formatQuote(q) {
  if (!q) return q;
  try {
    if (q.estimated_delivery && q.estimated_delivery.startsWith('{')) {
      const parsed = JSON.parse(q.estimated_delivery);
      let items = parsed.line_items;
      if (typeof items === 'string') {
        try { items = JSON.parse(items); } catch (_) { items = []; }
      }
      return {
        ...q,
        line_items: Array.isArray(items) ? items : [],
        date: parsed.date || q.created_at,
        poc_id: parsed.poc_id || null,
        estimated_delivery: parsed.estimated_delivery || ''
      };
    }
  } catch (_) {}

  if (q.line_items && typeof q.line_items === 'string') {
    try { q.line_items = JSON.parse(q.line_items); } catch (_) { q.line_items = []; }
  }
  return q;
}

/** The service-role client — it reads the parts of a job that RLS keeps from the browser. */
function serviceClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false }
  });
}

/**
 * The job as the page needs it: the job itself, the POC on it, its quotes and
 * its history.
 *
 * **The GET and the PATCH both answer with this.** A change used to answer
 * with the bare job row — no POC, no quotes, no history — and the page put
 * that straight into its state. So completing a job made its POC, its
 * estimates and its whole audit log disappear from the screen, even though
 * every one of them was still on the books. The row the page gets back is now
 * always the whole job.
 *
 * @param {object} supabase a service-role client
 * @param {string} id the job's id
 */
async function readJob(supabase, id) {
  const { data: job, error: jobErr } = await supabase
    .from('maintenance_jobs')
    .select('*')
    .eq('id', id)
    .single();
  if (jobErr) throw jobErr;

  const completedIds = Array.isArray(job.completed_poc_ids) ? job.completed_poc_ids.filter(Boolean) : [];

  const [{ data: pocs }, { data: quotes }, { data: logs }, { data: completedPocs }] = await Promise.all([
    job.assigned_poc_id
      ? supabase.from('maintenance_pocs').select('*').eq('id', job.assigned_poc_id).maybeSingle()
      : { data: null },
    supabase.from('job_quotes').select('*').eq('job_id', id),
    supabase.from('maintenance_audit_logs').select('*').eq('job_id', id),
    // The POCs who did the work, named — so the page can say who closed it
    // without looking anybody up itself.
    completedIds.length
      ? supabase.from('maintenance_pocs').select('id, name, speciality, contact_primary').in('id', completedIds)
      : { data: [] },
  ]);

  return {
    ...job,
    maintenance_pocs: pocs || null,
    job_quotes: (quotes || []).map(formatQuote),
    maintenance_audit_logs: logs || [],
    completed_pocs: completedPocs || [],
  };
}

/**
 * The whole job, for the answer.
 *
 * If the read back fails, the changed row on its own is still better than
 * nothing — so it is used, and the failure is said out loud in the log.
 */
async function wholeJob(adminSupabase, id, fallback) {
  try {
    return await readJob(adminSupabase, id);
  } catch (err) {
    console.error(`The job could not be read back: ${err.message}`);
    return fallback;
  }
}

export async function GET(req, { params }) {
  const { error: denied } = await requirePermission(req, 'view_maintenance');
  if (denied) return denied;

  const { id } = await params;

  // Use service role to bypass RLS for audit logs
  const supabase = serviceClient();

  try {
    const job = await readJob(supabase, id);
    return NextResponse.json({ job });
  } catch (err) {
    if (err?.code === 'PGRST116') {
      return NextResponse.json({ error: 'That job is not on the books.' }, { status: 404 });
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/** The fields that are said in the audit log, in words. */
const FIELD_WORDS = {
  service_type: 'service type',
  comments: 'comments',
  priority: 'priority',
  issues: 'issues',
  asset_name: 'asset name',
  requested_by: 'raised by',
};

export async function PATCH(req, { params }) {
  const { error: denied } = await requirePermission(req, 'view_maintenance');
  if (denied) return denied;

  const { id } = await params;
  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return NextResponse.json({ error: 'Sign in to change a maintenance job.' }, { status: 401 });
  }

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: 'Bearer ' + token } },
    auth: { persistSession: false }
  });
  // The answer is read back with the service role, so the job comes back whole.
  const adminSupabase = serviceClient();
  const body = await req.json();
  // asset_status is a UI-only field: which status the asset gets when the job completes.
  // The completion record — who did the work, and what it really cost — is
  // written onto the job, so it is taken out of the free-form changes and
  // handled on its own below.
  const {
    asset_status: assetStatus,
    completed_poc_ids: completedPocs,
    actual_items: actualItems,
    actual_cost: actualCost,
    ...updates
  } = body;

  // What the job looks like before the change — the audit log is written
  // against this, not against what was asked for.
  const { data: before, error: readErr } = await supabase
    .from('maintenance_jobs')
    .select('id, status, assigned_poc_id, service_type, comments, priority, issues, asset_serial, rejection_reason')
    .eq('id', id)
    .maybeSingle();
  if (readErr) return NextResponse.json({ error: readErr.message }, { status: 500 });
  if (!before) {
    return NextResponse.json({ error: 'That job is not on the books.' }, { status: 404 });
  }

  const changes = { ...updates };

  // **The completion record**: who did the work, and what it really cost.
  //
  // A completed job is locked, so this is written at the moment the job is
  // finished — and it can be put right later, because a cost that was
  // guessed at closing time is often known better the next morning.
  const completing = changes.status === 'Completed' || before.status === 'Completed';
  const recordChanged = completing
    && (completedPocs !== undefined || actualItems !== undefined || actualCost !== undefined);
  if (completing) {
    if (completedPocs !== undefined) changes.completed_poc_ids = completedPocs;
    if (actualItems !== undefined) changes.actual_items = actualItems;
    if (actualCost !== undefined) changes.actual_cost = actualCost;
  }

  // **Choosing a POC puts the job in Assigned.**
  //
  // A job that has been approved but has nobody on it is a job that waits.
  // So picking the person who will do the work moves it on by itself, and
  // taking that person off puts it back in the queue.
  const pocChanged = Object.prototype.hasOwnProperty.call(changes, 'assigned_poc_id')
    && String(changes.assigned_poc_id ?? '') !== String(before.assigned_poc_id ?? '');
  if (pocChanged) {
    if (changes.assigned_poc_id && before.status === 'Approved') {
      changes.status = 'Assigned';
    } else if (!changes.assigned_poc_id && before.status === 'Assigned') {
      changes.status = 'Approved';
    }
  }

  const { data, error } = await supabase.from('maintenance_jobs').update(changes).eq('id', id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // ---- the change history -------------------------------------------------
  // Every change is written down here, on the server, by whoever made it —
  // so a change made from the asset page, the job page or a script is all
  // recorded the same way.
  const actor = await currentActor(supabase, token);
  const now = new Date().toISOString();
  const rows = [];

  // The names of the POCs who did the work, for the history to say out loud.
  let completedNames = [];
  if (Array.isArray(completedPocs) && completedPocs.length) {
    const { data: pocRows } = await supabase
      .from('maintenance_pocs')
      .select('id, name')
      .in('id', completedPocs);
    completedNames = (pocRows || []).map(p => p.name);
  }

  if (pocChanged) {
    const pocId = changes.assigned_poc_id;
    const poc = pocId
      ? (await supabase.from('maintenance_pocs').select('id, name, speciality, contact_primary').eq('id', pocId).maybeSingle()).data
      : null;
    const previous = before.assigned_poc_id
      ? (await supabase.from('maintenance_pocs').select('id, name').eq('id', before.assigned_poc_id).maybeSingle()).data
      : null;

    if (poc) {
      rows.push({
        job_id: id,
        user_name: actor,
        action: 'poc_assigned',
        details: `Assigned ${poc.name}${poc.speciality ? ` (${poc.speciality})` : ''} as the maintenance POC`,
        comment: poc.contact_primary ? `Contact ${poc.contact_primary}` : null,
        timestamp: now,
      });
    } else {
      rows.push({
        job_id: id,
        user_name: actor,
        action: 'poc_removed',
        details: previous
          ? `Removed ${previous.name} from the job`
          : 'Removed the maintenance POC from the job',
        comment: null,
        timestamp: now,
      });
    }
  }

  if (changes.status && changes.status !== before.status) {
    const action = {
      Approved: 'approved',
      Rejected: 'rejected',
      Completed: 'completed',
    }[changes.status] || 'stage_changed';
    // A job closed with nothing said about who closed it is a job nobody can
    // ask a question of later.
    const who = completedNames.length ? ` by ${completedNames.join(' and ')}` : '';
    const details = {
      Approved: 'Maintenance request approved',
      Rejected: changes.rejection_reason
        ? `Rejected — ${changes.rejection_reason}`
        : 'Maintenance request rejected',
      Completed: `Job completed${who}`,
    }[changes.status] || `Stage changed from ${before.status} to ${changes.status}`;
    rows.push({
      job_id: id,
      user_name: actor,
      action,
      details,
      comment: changes.status === 'Completed' && actualCost != null ? `Actual cost ₹${actualCost}` : null,
      timestamp: now,
    });
  } else if (recordChanged) {
    // The job was already closed and the completion record has been put right.
    rows.push({
      job_id: id,
      user_name: actor,
      action: 'completion_updated',
      details: completedNames.length
        ? `Updated the completion record — completed by ${completedNames.join(' and ')}`
        : 'Updated the completion record',
      comment: actualCost != null ? `Actual cost ₹${actualCost}` : null,
      timestamp: now,
    });
  }

  const otherFields = Object.keys(changes).filter(
    field => !['status', 'assigned_poc_id', 'rejection_reason',
      'completed_poc_ids', 'actual_items', 'actual_cost'].includes(field)
      && String(changes[field] ?? '') !== String(before[field] ?? ''),
  );
  if (otherFields.length) {
    rows.push({
      job_id: id,
      user_name: actor,
      action: 'overview_updated',
      details: `Updated the ${otherFields.map(f => FIELD_WORDS[f] || f).join(', the ')}`,
      comment: null,
      timestamp: now,
    });
  }

  if (rows.length) {
    const { error: logErr } = await supabase.from('maintenance_audit_logs').insert(rows);
    if (logErr) {
      // A change that was saved but not recorded is worse than one that was
      // refused — the record would lie. It is said out loud, and the change
      // itself is still saved.
      console.error(`The job was changed but its history was not written: ${logErr.message}`);
      return NextResponse.json({
        job: await wholeJob(adminSupabase, id, data),
        historyWritten: false,
        historyError: logErr.message,
      });
    }
  }

  if (changes.status === 'Approved' || changes.status === 'Rejected'
    || changes.status === 'Completed' || before.status === 'Completed') {
    try {
      const { data: jobData } = await adminSupabase.from('maintenance_jobs').select('asset_serial, service_type').eq('id', id).single();
      if (jobData && jobData.asset_serial) {
        const { data: assetRow } = await adminSupabase
          .from('assets')
          .select('status, pre_maintenance_status')
          .eq('asset_number', jobData.asset_serial)
          .maybeSingle();

        if (assetRow) {
          if (changes.status === 'Approved') {
            // Remember the status the asset had before maintenance so it can be restored on rejection.
            const pre = assetRow.pre_maintenance_status || (assetRow.status && assetRow.status !== 'Maintenance' ? assetRow.status : null);
            await adminSupabase
              .from('assets')
              .update({ status: 'Maintenance', pre_maintenance_status: pre })
              .eq('asset_number', jobData.asset_serial);
          } else if (changes.status === 'Rejected') {
            // Rejected: revert to the status the asset had before maintenance.
            await adminSupabase
              .from('assets')
              .update({ status: assetRow.pre_maintenance_status || 'Available', pre_maintenance_status: null })
              .eq('asset_number', jobData.asset_serial);
          } else if (changes.status === 'Completed') {
            // Completed: the user picks the status the asset now carries.
            const update = {
              status: assetStatus || assetRow.pre_maintenance_status || 'Available',
              pre_maintenance_status: null,
            };
            // **A routine service that is finished moves the asset's cycle on.**
            //
            // The service actually happened today, so the next one is a cadence
            // from today — which is what puts the asset back on the calendar
            // at the right time instead of where it was before the work.
            if (jobData.service_type === 'Routine Service') {
              const doneOn = new Date().toISOString().slice(0, 10);
              update.last_maintenance_date = doneOn;
              update.maintenance_since = doneOn;
            }
            await adminSupabase
              .from('assets')
              .update(update)
              .eq('asset_number', jobData.asset_serial);
          } else if (before.status === 'Completed' && assetStatus) {
            // A completed job being put right: the asset's status only moves
            // if the person says so — a record being corrected must not
            // quietly put the asset back on the shelf.
            await adminSupabase
              .from('assets')
              .update({ status: assetStatus, pre_maintenance_status: null })
              .eq('asset_number', jobData.asset_serial);
          }
        }
      }
    } catch (e) {
      console.error('Asset status sync error:', e);
    }
  }
  return NextResponse.json({ job: await wholeJob(adminSupabase, id, data), historyWritten: true });
}
