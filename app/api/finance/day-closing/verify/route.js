/**
 * app/api/finance/day-closing/verify/route.js — the flag, lifted.
 *
 * The owner's rule: *"give the super admin the option to lift the flag. We
 * can mark that status as Admin verified."*
 *
 * **A super administrator's alone.** An ordinary administrator may reduce a
 * variance by hand; lifting the flag says the day has been looked at and
 * accepted, and that is the top one's call.
 *
 * **It changes no number.** The gross variance, what explains it and what is
 * left over are all still there — a day that is verified and still says the
 * drawer is short is a day somebody should be able to read the reason for.
 * The mark is a separate thing: when it was made, by whom, and why.
 *
 * The mark can be taken away again, because an administrator who has looked at
 * a day twice may change their mind about it.
 */
import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';
import { isSuperAdmin } from '../../../../../lib/permissions.js';

export async function POST(request) {
  const { profile, denied } = await requirePermission(request, 'verify_day_closing');
  if (denied) return denied;

  // **Only a super administrator may lift the flag.** The permission itself is
  // an administrator's power, and this is the stricter half of it.
  if (!isSuperAdmin(profile)) {
    return Response.json(
      { success: false, error: 'Only a super administrator can mark a day as admin verified.' },
      { status: 403 },
    );
  }

  try {
    const body = await request.json();
    const closingId = String(body.closing_id || '').trim();
    if (!closingId) {
      return Response.json({ success: false, error: 'Which day is this for?' }, { status: 400 });
    }

    const verified = body.verified !== false;
    const note = String(body.note || '').trim() || null;

    const supabase = getSupabase();

    const { data: closing } = await supabase
      .from('day_closings')
      .select('id')
      .eq('id', closingId)
      .maybeSingle();
    if (!closing) {
      return Response.json({ success: false, error: 'That day is not in the books.' }, { status: 404 });
    }

    // Who marked it. The name is written on the row, so the mark reads the
    // same way in a year as it does today.
    const { data: person } = await supabase
      .from('profiles')
      .select('display_name')
      .eq('id', profile.id)
      .maybeSingle();
    const authorName = person?.display_name || profile.display_name || null;

    const stamp = new Date().toISOString();
    const mark = verified
      ? {
          verified_at: stamp,
          verified_by: profile.id,
          verified_by_name: authorName,
          verified_note: note,
        }
      : { verified_at: null, verified_by: null, verified_by_name: null, verified_note: null };

    const { data, error } = await supabase
      .from('day_closings')
      .update({ ...mark, updated_at: stamp })
      .eq('id', closingId)
      .select()
      .single();
    if (error) throw error;

    return Response.json({ success: true, data });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
