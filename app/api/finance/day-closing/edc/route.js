/**
 * app/api/finance/day-closing/edc/route.js — the card machines, read now.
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
 * So this route:
 *
 *   reads both machines   for the trading day of the closing it is given
 *   writes the card      the machines' card total is the day's **actual card**
 *                         — the money that came in
 *   writes the UPI       the machines' UPI total is the day's **actual UPI** —
 *                         the one figure the system could not give
 *   flags a mismatch     the cashier's own card figure is kept and compared
 *                         with the machines', and a difference is written into
 *                         the day's thread
 *
 * **The day is named by its trading, and the trading runs to four in the
 * morning** — the books' own rule, so the machines and Petpooja are talking
 * about the same day.
 *
 * **Only the successful payments are counted**, and money taken some other way
 * (a prepaid wallet) is counted on its own and reported, never folded into the
 * card or the UPI.
 *
 * **Nothing is changed quietly.** If the figure the machines give is not the
 * figure that was on the day, a note is written saying so — because a day that
 * looks tidy only because a number was quietly replaced is not a tidy day.
 */
import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';
import { edcCardCheck } from '../../../../../lib/edcMachines.js';
import { edcCredentials, edcPullDay } from '../../../../../lib/edcClient.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * **The machines are in India, and the function has to be near them.**
 *
 * The machines' own API does not answer from the region the hosted site runs
 * in — the connection simply times out, because the host is only reachable
 * from here. So the function is asked to run in Mumbai, and it reads the
 * machines from next door.
 */
export const preferredRegion = 'bom1';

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
 * The last check made on a day, if there was one.
 *
 * **The cashier's figure is kept in the first check** — it is the number that
 * was typed at day end, and it must not be replaced by the machines' own
 * number the second time the button is pressed.
 *
 * @param {object} supabase
 * @param {string} closingId
 * @returns {Promise<object|null>}
 */
async function readLastCheck(supabase, closingId) {
  const { data, error } = await supabase
    .from('day_closing_edc_checks')
    .select('*')
    .eq('closing_id', closingId)
    .order('checked_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

/**
 * The words a note is written in.
 *
 * @param {object} check what the machines said
 * @param {object} closing the day as it was
 * @returns {Array<string>} the notes to write
 */
function notesFor(check, closing) {
  const notes = [];
  const rupees = (value) => `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

  if (
    check.cardDifference !== null &&
    check.cardDifference !== undefined &&
    Math.abs(Number(check.cardDifference)) >= 1
  ) {
    notes.push(
      `The card machines took ${rupees(check.cardTotal)}; the cashier entered ${rupees(check.cashierCard)} at day end — ${rupees(Math.abs(check.cardDifference))} apart.`,
    );
  }

  if (
    closing.actual_upi !== null &&
    closing.actual_upi !== undefined &&
    Number(closing.actual_upi) !== Number(check.upiTotal)
  ) {
    notes.push(
      `The actual UPI was written down as ${rupees(closing.actual_upi)}; the card machines took ${rupees(check.upiTotal)} by UPI.`,
    );
  }

  if (check.otherTotal > 0) {
    const what = check.others
      .map((row) => `${rupees(row.amount)} on ${row.method}`)
      .join(', ');
    notes.push(
      `${rupees(check.otherTotal)} was taken some other way — ${what}. It is neither card nor UPI, so it is counted on its own.`,
    );
  }

  return notes;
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

    // **The machines are read for the trading day of this closing.**
    const machines = edcCredentials();
    const missing = machines.filter((machine) => !machine.username || !machine.password);
    if (missing.length) {
      return Response.json(
        {
          success: false,
          error: `The credentials for ${missing.map((machine) => machine.name).join(' and ')} are not set on this server.`,
        },
        { status: 500 },
      );
    }

    const pulled = await edcPullDay(date, machines);

    // **The cashier's figure is the one that was on the day** — and the first
    // check keeps it, so pressing the button twice does not lose it.
    const previous = await readLastCheck(supabase, closingId);
    const cashierCard =
      previous && previous.cashier_card !== null && previous.cashier_card !== undefined
        ? Number(previous.cashier_card)
        : closing.actual_card !== null && closing.actual_card !== undefined
          ? Number(closing.actual_card)
          : null;

    const cardCheck = edcCardCheck(pulled.card, cashierCard);
    const others = pulled.machines.flatMap((machine) =>
      (machine.others || []).map((row) => ({ ...row, machine: machine.name })),
    );

    const check = {
      cardTotal: pulled.card,
      upiTotal: pulled.upi,
      otherTotal: pulled.other,
      cashierCard,
      cardDifference: cardCheck.difference,
      matches: cardCheck.matches,
      others,
      machines: pulled.machines,
    };

    const stamp = new Date().toISOString();

    const { data: person } = await supabase
      .from('profiles')
      .select('display_name')
      .eq('id', profile.id)
      .maybeSingle();
    const authorName = person?.display_name || profile.display_name || null;

    // **The check is written first**, so a day that is being changed has the
    // record of the change on it even if the day itself cannot be written.
    const { data: saved, error: checkError } = await supabase
      .from('day_closing_edc_checks')
      .insert({
        closing_id: closingId,
        checked_at: stamp,
        card_total: pulled.card,
        upi_total: pulled.upi,
        other_total: pulled.other,
        cashier_card: cashierCard,
        card_difference: cardCheck.difference,
        machines: pulled.machines,
        others,
        created_by: profile.id,
        created_by_name: authorName,
      })
      .select()
      .single();
    if (checkError) throw checkError;

    // **The day's own figures.** The card is what the machines took and the UPI
    // is what they took by UPI — the money that came in.
    const { data: updated, error: updateError } = await supabase
      .from('day_closings')
      .update({
        actual_card: pulled.card,
        actual_upi: pulled.upi,
        updated_at: stamp,
      })
      .eq('id', closingId)
      .select()
      .single();
    if (updateError) throw updateError;

    // **Nothing is changed quietly.** The notes say what the machines said and
    // what was on the day before.
    const notes = notesFor(check, closing);
    if (notes.length) {
      await supabase.from('day_closing_notes').insert(
        notes.map((body_) => ({
          closing_id: closingId,
          kind: 'note',
          body: body_,
          author_id: profile.id,
          author_name: authorName,
        })),
      );
    }

    const machineLines = pulled.machines.map(
      (machine) =>
        `${machine.name}: card ${Number(machine.card).toLocaleString('en-IN')}, UPI ${Number(machine.upi).toLocaleString('en-IN')}`,
    );

    return Response.json({
      success: true,
      data: {
        closing: updated,
        check: saved,
        lines: [
          `Card ${Number(pulled.card).toLocaleString('en-IN', { minimumFractionDigits: 2 })} · UPI ${Number(pulled.upi).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
          ...machineLines,
          ...(cardCheck.matches === false
            ? [`The cashier entered ${Number(cashierCard).toLocaleString('en-IN')}, which is ${Number(Math.abs(cardCheck.difference)).toLocaleString('en-IN')} apart.`]
            : []),
        ],
      },
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
