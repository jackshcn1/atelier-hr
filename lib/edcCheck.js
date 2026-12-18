/**
 * lib/edcCheck.js — what a check of the card machines leaves behind.
 *
 * **The machines can only be read from here.** Their own API is in India and
 * does not answer from the region the hosted site runs in, so the reading
 * happens on the office machine — and this module is the writing, so that the
 * site and the office machine write the books in exactly the same way.
 *
 * A check leaves three things:
 *
 *   the check row   what the machines took, and what the cashier had written
 *                   down at day end, and the difference between them
 *   the day's own figures   the card total becomes the day's actual card and
 *                   the UPI total becomes the day's actual UPI — the money
 *                   that came in
 *   the notes       what the machines said, when it is not what the day said
 *
 * **Nothing is changed quietly.** If the figure the machines give is not the
 * figure that was on the day, a note is written saying so — because a day that
 * looks tidy only because a number was quietly replaced is not a tidy day.
 *
 * The rules live in `lib/edcMachines.js` and the reading in `lib/edcClient.js`.
 */

import { edcCardCheck } from './edcMachines.js';

/**
 * The words a note is written in.
 *
 * @param {object} check what the machines said
 * @param {object} closing the day as it was
 * @returns {Array<string>} the notes to write
 */
export function edcNotesFor(check, closing) {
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
    const what = (check.others || []).map((row) => `${rupees(row.amount)} on ${row.method}`).join(', ');
    notes.push(
      `${rupees(check.otherTotal)} was taken some other way — ${what}. It is neither card nor UPI, so it is counted on its own.`,
    );
  }

  return notes;
}

/**
 * The figures a check works out.
 *
 * **The cashier's figure is the one that was on the day** — and the first
 * check keeps it, so reading the machines twice does not lose it.
 *
 * @param {object} pulled what the machines said
 * @param {object} closing the day as it was
 * @param {object|null} previous the last check of this day, if there was one
 * @returns {object}
 */
export function edcCheckFor(pulled, closing, previous) {
  // **The first check keeps the cashier's figure**, so reading the machines
  // twice does not lose it. It is read from the row in the books, and from a
  // check that has not been written down yet.
  const kept = previous?.cashier_card ?? previous?.cashierCard ?? null;
  const cashierCard =
    kept !== null && kept !== undefined
      ? Number(kept)
      : closing.actual_card !== null && closing.actual_card !== undefined
        ? Number(closing.actual_card)
        : null;

  const cardCheck = edcCardCheck(pulled.card, cashierCard);
  const others = (pulled.machines || []).flatMap((machine) =>
    (machine.others || []).map((row) => ({ ...row, machine: machine.name })),
  );

  return {
    cardTotal: pulled.card,
    upiTotal: pulled.upi,
    otherTotal: pulled.other,
    cashierCard,
    cardDifference: cardCheck.difference,
    matches: cardCheck.matches,
    others,
    machines: pulled.machines || [],
  };
}

/**
 * Write a check into the books.
 *
 * @param {object} supabase
 * @param {object} closing the day's row
 * @param {object} pulled what the machines said
 * @param {object|null} previous the last check of this day, if there was one
 * @param {object|null} author who asked for it: `{id, name}`
 * @returns {Promise<object>} the check that was written
 */
export async function writeEdcCheck(supabase, closing, pulled, previous, author) {
  const check = edcCheckFor(pulled, closing, previous);
  const stamp = new Date().toISOString();
  const who = author || {};

  const { data: saved, error: checkError } = await supabase
    .from('day_closing_edc_checks')
    .insert({
      closing_id: closing.id,
      checked_at: stamp,
      card_total: check.cardTotal,
      upi_total: check.upiTotal,
      other_total: check.otherTotal,
      cashier_card: check.cashierCard,
      card_difference: check.cardDifference,
      machines: check.machines,
      others: check.others,
      created_by: who.id || null,
      created_by_name: who.name || null,
    })
    .select()
    .single();
  if (checkError) throw checkError;

  // **The day's own figures.** The card is what the machines took and the UPI
  // is what they took by UPI — the money that came in.
  const { data: updated, error: updateError } = await supabase
    .from('day_closings')
    .update({
      actual_card: check.cardTotal,
      actual_upi: check.upiTotal,
      updated_at: stamp,
    })
    .eq('id', closing.id)
    .select()
    .single();
  if (updateError) throw updateError;

  // **Nothing is changed quietly.** The notes say what the machines said and
  // what was on the day before.
  const notes = edcNotesFor(check, closing);
  if (notes.length) {
    await supabase.from('day_closing_notes').insert(
      notes.map((body) => ({
        closing_id: closing.id,
        kind: 'note',
        body,
        author_id: who.id || null,
        author_name: who.name || null,
      })),
    );
  }

  return { check: saved, closing: updated, notes };
}

/**
 * The last check made on a day, if there was one.
 *
 * @param {object} supabase
 * @param {string} closingId
 * @returns {Promise<object|null>}
 */
export async function readLastEdcCheck(supabase, closingId) {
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
