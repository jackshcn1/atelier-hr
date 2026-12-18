/**
 * app/api/finance/day-closing/edc/route.js — the card machines, asked for.
 *
 * The two EDC machines at the counter keep their own list of the payments they
 * took. That list is the only place the money that really came in by card or
 * UPI is written down — Petpooja has no UPI column at all, and the card total
 * in Petpooja is what the cashier typed at day end.
 *
 * The owner's instruction:
 *
 * *"The total of Card from machine 1 and 2 will attribute to actual card and
 * total of UPI from machine 1 and 2 to UPI. Card will already be populated by
 * the cashier at day end so just verify and flag if there is a mismatch."*
 *
 * ## Where the reading happens
 *
 * **The machines are only reachable from India**, and the hosted site runs in
 * the United States — a check asked for there times out before it begins. So:
 *
 *   where the site can reach them   the site reads them and writes the books
 *   where it cannot                 the request is left for the **office
 *                                   machine**, which reads them and writes the
 *                                   books the same way (`lib/edcCheck.js`)
 *
 * The owner is told which happened: the page says whether the check has been
 * done or is waiting for the office machine.
 *
 * **Only the successful payments are counted**, and money taken some other way
 * (a prepaid wallet) is counted on its own and reported, never folded into the
 * card or the UPI.
 *
 * **Nothing is changed quietly.** If the figure the machines give is not the
 * figure that was on the day, a note is written saying so.
 */
import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';
import { readLastEdcCheck, writeEdcCheck } from '../../../../../lib/edcCheck.js';
import { edcCredentials, edcPullDay } from '../../../../../lib/edcClient.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * The day a closing belongs to, and the figures it already carries.
 *
 * @param {object} supabase
 * @param {string} closingId
 * @returns {Promise<object|null>}
 */
async function readClosing(supabase, closingId) {
  const { data, error } = await supabase
    .from('day_closings')
    .select('*')
    .eq('id', closingId)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

/**
 * Who is asking — the name is written down, so the check reads the same way in
 * a year as it does today.
 *
 * @param {object} supabase
 * @param {object} profile
 * @returns {Promise<string|null>}
 */
async function authorName(supabase, profile) {
  const { data: person } = await supabase
    .from('profiles')
    .select('display_name')
    .eq('id', profile.id)
    .maybeSingle();
  return person?.display_name || profile.display_name || null;
}

export async function POST(request) {
  // The person has to be able to open the day, and to write on it.
  const { profile, denied } = await requirePermission(request, 'check_edc_machines');
  if (denied) return denied;

  try {
    const body = await request.json().catch(() => ({}));
    const closingId = String(body.closing_id || '').trim();
    if (!closingId) {
      return Response.json({ success: false, error: 'Which day is this for?' }, { status: 400 });
    }

    const supabase = getSupabase();

    const closing = await readClosing(supabase, closingId);
    if (!closing) {
      return Response.json({ success: false, error: 'That day is not in the books.' }, { status: 404 });
    }

    const date = closing.closing_date;
    const name = await authorName(supabase, profile);

    // **Is there already a request waiting for this day?** Then the owner is
    // not asking twice — the answer is the same one.
    const { data: waiting } = await supabase
      .from('day_closing_edc_requests')
      .select('id, requested_at')
      .eq('closing_id', closingId)
      .is('done_at', null)
      .order('requested_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const machines = edcCredentials();
    const missing = machines.filter((machine) => !machine.username || !machine.password);

    // **The machines are read from wherever this is.** On the office machine
    // — and on a developer's computer — the reading is done here and now.
    if (!missing.length) {
      try {
        const pulled = await edcPullDay(date, machines);
        const previous = await readLastEdcCheck(supabase, closingId);
        const written = await writeEdcCheck(supabase, closing, pulled, previous, {
          id: profile.id,
          name,
        });

        if (waiting?.id) {
          await supabase
            .from('day_closing_edc_requests')
            .update({ done_at: new Date().toISOString() })
            .eq('id', waiting.id);
        }

        const machineLines = pulled.machines.map(
          (machine) =>
            `${machine.name}: card ${Number(machine.card).toLocaleString('en-IN')}, UPI ${Number(machine.upi).toLocaleString('en-IN')}`,
        );
        const apart = written.check.card_difference;

        return Response.json({
          success: true,
          data: {
            closing: written.closing,
            check: written.check,
            asked: false,
            lines: [
              `Card ${Number(pulled.card).toLocaleString('en-IN', { minimumFractionDigits: 2 })} · UPI ${Number(pulled.upi).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
              ...machineLines,
              ...(apart !== null && apart !== undefined && Math.abs(Number(apart)) >= 1
                ? [
                    `The cashier entered ${Number(written.check.cashier_card).toLocaleString('en-IN')}, which is ${Number(
                      Math.abs(apart),
                    ).toLocaleString('en-IN')} apart.`,
                  ]
                : []),
            ],
          },
        });
      } catch (error) {
        // **The machines could not be reached from here.** That is not a
        // failure of the check — it is the check being asked for.
        if (error?.code !== 'EDC_UNREACHABLE') throw error;
      }
    }

    // **The request is left for the office machine**, which reads the machines
    // and writes the books the same way.
    if (waiting?.id) {
      return Response.json({
        success: true,
        data: { asked: true, request: waiting, closing },
        message: 'The check has already been asked for — the office machine will do it.',
      });
    }

    const { data: asked, error: requestError } = await supabase
      .from('day_closing_edc_requests')
      .insert({
        closing_id: closingId,
        asked_by: profile.id,
        asked_by_name: name,
      })
      .select()
      .single();
    if (requestError) throw requestError;

    return Response.json({
      success: true,
      data: { asked: true, request: asked, closing },
      message:
        'The card machines can only be read from the office machine. The check has been asked for, and it will be done there.',
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
