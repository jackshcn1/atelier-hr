/**
 * app/api/finance/day-closing/adjust/route.js — the administrator's own hand.
 *
 * **A variance can be reduced by hand, with a reason.** The owner's words:
 * *"if an employee provides a good reason (a bill entered in error or
 * something) and I want to manually adjust so the variance can be reduced
 * since it's a reasonable reason, give me, as an admin, option to manually
 * adjust each variance."*
 *
 * Two rules hold here:
 *
 *   **Only an administrator may write one.** The adjustment is a management
 *   act — it says a difference has been explained — so it is not a biller's.
 *
 *   **Nothing is written until the page's Save button is pressed.** The page
 *   holds the figures in the browser and sends them here in one go; a stray
 *   keystroke changes nothing, because nothing reaches this route until
 *   somebody means it.
 *
 * The adjustment is a row on the day — one figure per tender — so the amount
 * in force is always the amount on the row, and the reason is kept with it.
 * An empty figure takes the adjustment away again, which is how an
 * administrator undoes one.
 */
import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';
import { canAdminOnly } from '../../../../../lib/permissions.js';
import { DAY_CLOSING_TENDERS } from '../../../../../lib/dayClosing.js';

export async function POST(request) {
  const { profile, denied } = await requirePermission(request, 'adjust_day_closing');
  if (denied) return denied;

  // **An administrator's own hand.** The permission itself is an
  // administrator's power, but the check is made here too — so the route says
  // plainly who may do this rather than leaning on the catalogue alone.
  if (!canAdminOnly(profile, 'adjust_day_closing')) {
    return Response.json(
      { success: false, error: 'Only an administrator can adjust a variance.' },
      { status: 403 },
    );
  }

  try {
    const body = await request.json();
    const closingId = String(body.closing_id || '').trim();
    if (!closingId) {
      return Response.json({ success: false, error: 'Which day is this for?' }, { status: 400 });
    }

    const supabase = getSupabase();

    const { data: closing } = await supabase
      .from('day_closings')
      .select('id')
      .eq('id', closingId)
      .maybeSingle();
    if (!closing) {
      return Response.json({ success: false, error: 'That day is not in the books.' }, { status: 404 });
    }

    // Who is writing it down. The name is on the row, so the adjustment reads
    // the same way in a year as it does today — and the email stands in when
    // the app knows no name, because a record that says nothing about who
    // made it is not a record (the rule in `lib/actor.js`).
    const { data: person } = await supabase
      .from('profiles')
      .select('display_name, email')
      .eq('id', profile.id)
      .maybeSingle();
    const authorName = person?.display_name || person?.email || profile.email || null;

    const rows = Array.isArray(body.adjustments) ? body.adjustments : [];
    const written = [];

    for (const tender of DAY_CLOSING_TENDERS) {
      const row = rows.find((r) => String(r?.tender || '').trim() === tender);
      if (!row) continue;

      const amount = Number(row.amount);
      if (!Number.isFinite(amount) || amount < 0) {
        return Response.json(
          { success: false, error: `The ${tender} figure must be a number, or left empty.` },
          { status: 400 },
        );
      }

      const note = String(row.note || '').trim() || null;
      const stamp = new Date().toISOString();

      if (amount === 0) {
        // **An empty figure takes the adjustment away.** An administrator can
        // undo their own, and the day goes back to saying what it said.
        const { error } = await supabase
          .from('day_closing_adjustments')
          .delete()
          .eq('closing_id', closingId)
          .eq('tender', tender);
        if (error) throw error;
        continue;
      }

      const { data, error } = await supabase
        .from('day_closing_adjustments')
        .upsert(
          {
            closing_id: closingId,
            tender,
            amount: Math.round(amount * 100) / 100,
            note,
            created_by: profile.id,
            created_by_name: authorName,
            updated_at: stamp,
          },
          { onConflict: 'closing_id, tender' },
        )
        .select()
        .single();
      if (error) throw error;
      written.push(data);
    }

    return Response.json({ success: true, data: written });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
