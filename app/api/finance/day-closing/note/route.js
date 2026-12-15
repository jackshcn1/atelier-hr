/**
 * app/api/finance/day-closing/note/route.js — the thread on a closed day.
 *
 * **A variance is unexplained until somebody says why.** So a day that is
 * short carries a thread: what the biller saw, and what a correction accounts
 * for.
 *
 * Two kinds of note:
 *
 *   note        what somebody saw — no amount, no tender
 *   correction  how much of the gap it accounts for, and for which tender
 *
 * The billers are the ones who see the drawer and know what happened, so the
 * note is not a management act: it is the person who was on the floor saying
 * what they saw. Anyone who may open a day may write on it.
 */
import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';
import { DAY_CLOSING_NOTE_KINDS, DAY_CLOSING_TENDERS } from '../../../../../lib/dayClosing.js';

export async function POST(request) {
  const { profile, denied } = await requirePermission(request, 'record_day_closing');
  if (denied) return denied;

  try {
    const body = await request.json();

    const closingId = String(body.closing_id || '').trim();
    if (!closingId) {
      return Response.json({ success: false, error: 'Which day is this note about?' }, { status: 400 });
    }

    const text = String(body.body || '').trim();
    if (!text) {
      return Response.json({ success: false, error: 'Write what was seen.' }, { status: 400 });
    }

    const kind = DAY_CLOSING_NOTE_KINDS.includes(body.kind) ? body.kind : 'note';

    let tender = null;
    let amount = null;

    if (kind === 'correction') {
      // **A correction must say which number it moves, and by how much.**
      tender = DAY_CLOSING_TENDERS.includes(body.tender) ? body.tender : null;
      if (!tender) {
        return Response.json(
          { success: false, error: 'Say which tender the correction is about — cash, card or UPI.' },
          { status: 400 },
        );
      }
      const value = Number(body.amount);
      if (!Number.isFinite(value)) {
        return Response.json(
          { success: false, error: 'A correction needs the amount it accounts for.' },
          { status: 400 },
        );
      }
      amount = Math.round(value * 100) / 100;
    }

    const supabase = getSupabase();

    // Who wrote it down. The name is written on the note, so the thread reads
    // the same way in a year as it does today.
    const { data: person } = await supabase
      .from('profiles')
      .select('name')
      .eq('id', profile.id)
      .maybeSingle();

    const { data, error } = await supabase
      .from('day_closing_notes')
      .insert({
        closing_id: closingId,
        kind,
        tender,
        body: text,
        amount,
        author_name: person?.name || profile.name || null,
      })
      .select()
      .single();
    if (error) throw error;

    return Response.json({ success: true, data });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
