/**
 * app/api/finance/day-closing/route.js — the closed days.
 *
 * The day closing is the outlet's own closing, read back from Petpooja. The
 * employee closes the day there — the opening float, the notes counted, the
 * card total typed — and this route hands the result to the pages, with the
 * variance worked out.
 *
 * **What the route reads**
 *
 *   the closings     one row per closed day, with the cash and the card the
 *                    system expected against what was counted
 *   the notes        the thread on each day — what a biller saw, and what each
 *                    correction accounts for
 *   the register     the owner's complimentary bills for the day, whose total
 *                    comes off a cash **short**
 *   the adjustments  what an administrator wrote down by hand to reduce a
 *                    variance, and why
 *
 * The four are read together because the variance is only knowable with all
 * four: the gross variance, what explains it, and what is left over.
 *
 * **Two ways in**
 *
 *   GET   the list, or one day, with the figures worked out
 *   POST  the owner's actual UPI for a day — the one figure the system
 *         cannot know
 *
 * **The actual UPI may be entered once, and changed by an administrator
 * after that.** The owner's rule: *"Offer the option to enter UPI from the
 * summary view itself… Once entered, only give admin the right to edit or
 * change."* The first figure is the person's own to write; the second one is
 * the books' own, and only an administrator may put it right.
 *
 * The rules are in `lib/dayClosing.js`, so the page, this route and the
 * checks cannot disagree about what a day is saying.
 */
import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { can, canAdminOnly, isSuperAdmin } from '../../../../lib/permissions.js';
import {
  closingFigures,
  closingStatusLine,
  DAY_CLOSING_STATUS,
} from '../../../../lib/dayClosing.js';

/** How many days a page of the list holds. */
export const DAY_CLOSING_PAGE_SIZE = 10;

/**
 * The list of the days, or one day.
 *
 * The filters are the dates — from and to, either end open — and a page.
 *
 * @param {object} supabase
 * @param {object} filters {from, to, date, page, size}
 * @returns {Promise<object>}
 */
async function readClosings(supabase, filters) {
  let query = supabase.from('day_closings').select('*');
  if (filters.date) {
    query = query.eq('closing_date', filters.date);
  } else {
    if (filters.from) query = query.gte('closing_date', filters.from);
    if (filters.to) query = query.lte('closing_date', filters.to);
  }
  const { data, error } = await query.order('closing_date', { ascending: false }).order('day_end_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

/**
 * The notes on a set of closings.
 *
 * @param {object} supabase
 * @param {Array<string>} ids
 * @returns {Promise<object>} the notes, keyed by closing id
 */
async function readNotes(supabase, ids) {
  if (!ids.length) return {};
  const { data, error } = await supabase
    .from('day_closing_notes')
    .select('*')
    .in('closing_id', ids)
    .order('created_at', { ascending: true });
  if (error) throw error;
  const byClosing = {};
  for (const note of data || []) {
    (byClosing[note.closing_id] = byClosing[note.closing_id] || []).push(note);
  }
  return byClosing;
}

/**
 * The owner's complimentary bills for a set of days.
 *
 * @param {object} supabase
 * @param {Array<string>} dates
 * @returns {Promise<object>} the bills, keyed by date
 */
async function readComplimentary(supabase, dates) {
  if (!dates.length) return {};
  const { data, error } = await supabase
    .from('owner_complimentary_bills')
    .select('*')
    .in('bill_date', dates);
  if (error) throw error;
  const byDate = {};
  for (const bill of data || []) {
    (byDate[bill.bill_date] = byDate[bill.bill_date] || []).push(bill);
  }
  return byDate;
}

/**
 * What an administrator wrote down by hand, for a set of closings.
 *
 * @param {object} supabase
 * @param {Array<string>} ids
 * @returns {Promise<object>} the adjustments, keyed by closing id
 */
async function readAdjustments(supabase, ids) {
  if (!ids.length) return {};
  const { data, error } = await supabase
    .from('day_closing_adjustments')
    .select('*')
    .in('closing_id', ids);
  if (error) throw error;
  const byClosing = {};
  for (const row of data || []) {
    (byClosing[row.closing_id] = byClosing[row.closing_id] || []).push(row);
  }
  return byClosing;
}

/**
 * The last check made on each day, keyed by closing id.
 *
 * **Only the latest check of each day is carried** — the history is in the
 * checks themselves, and the day only needs to say what the machines said the
 * last time they were read.
 *
 * @param {object} supabase
 * @param {Array<string>} ids
 * @returns {Promise<object>}
 */
async function readChecks(supabase, ids) {
  if (!ids.length) return {};
  const { data, error } = await supabase
    .from('day_closing_edc_checks')
    .select('*')
    .in('closing_id', ids)
    .order('checked_at', { ascending: false });
  if (error) throw error;
  const byClosing = {};
  for (const row of data || []) {
    if (byClosing[row.closing_id]) continue;
    byClosing[row.closing_id] = row;
  }
  return byClosing;
}

/**
 * The days whose check is still waiting for the office machine.
 *
 * **The machines are only reachable from India**, so a check asked for on the
 * hosted site is left for the office machine — and the day says so, rather
 * than looking like nothing happened.
 *
 * @param {object} supabase
 * @param {Array<string>} ids
 * @returns {Promise<Set<string>>}
 */
async function readWaitingChecks(supabase, ids) {
  if (!ids.length) return new Set();
  const { data, error } = await supabase
    .from('day_closing_edc_requests')
    .select('closing_id')
    .in('closing_id', ids)
    .is('done_at', null);
  if (error) throw error;
  return new Set((data || []).map((row) => row.closing_id));
}

/**
 * A closing, with everything the pages need to say about it.
 *
 * @param {object} closing
 * @param {object} figures
 * @param {Array<object>} notes
 * @param {Array<object>} bills the owner's complimentary bills for the day
 * @param {Array<object>} adjustments what an administrator wrote by hand
 * @param {boolean} canEditUpi may this person change the actual UPI
 * @param {object|null} check the last check of the card machines
 * @param {boolean} edcWaiting is a check waiting for the office machine
 * @returns {object}
 */
function withFigures(closing, figures, notes, bills, adjustments, canEditUpi, check, edcWaiting) {
  return {
    ...closing,
    figures,
    notes: notes || [],
    ownerBills: bills || [],
    adjustments: adjustments || [],
    canEditUpi: Boolean(canEditUpi),
    edcCheck: check || null,
    edcWaiting: Boolean(edcWaiting),
    status: figures.status,
    statusLine: closingStatusLine(closing, figures),
  };
}

export async function GET(request) {
  const { profile, denied } = await requirePermission(request, 'view_day_closing');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const params = new URL(request.url).searchParams;

    const filters = {
      from: params.get('from') || null,
      to: params.get('to') || null,
      date: params.get('date') || null,
    };
    const size = Number(params.get('size') || DAY_CLOSING_PAGE_SIZE);
    const page = Math.max(1, Number(params.get('page') || 1));

    const all = await readClosings(supabase, filters);
    const dates = [...new Set(all.map((row) => row.closing_date))];
    const ids = all.map((row) => row.id);
    const [notesByClosing, billsByDate, adjustmentsByClosing, checksByClosing, waitingChecks] =
      await Promise.all([
        readNotes(supabase, ids),
        readComplimentary(supabase, dates),
        readAdjustments(supabase, ids),
        readChecks(supabase, ids),
        readWaitingChecks(supabase, ids),
      ]);

    // **What this person may do with a day.** The pages ask once and draw the
    // controls they are allowed to draw.
    const mayRecord = can(profile, 'record_day_closing');
    const mayAdjust = canAdminOnly(profile, 'adjust_day_closing');
    const mayVerify = isSuperAdmin(profile);
    // **The card machines are read on the spot** — a check that runs only for
    // the person allowed to write the day's figures.
    const mayCheck = can(profile, 'check_edc_machines');

    const rows = all.map((row) => {
      // **The actual UPI may be entered once; after that only an
      // administrator may change it.**
      const upiIsThere = row.actual_upi !== null && row.actual_upi !== undefined;
      return withFigures(
        row,
        closingFigures(row, {
          notes: notesByClosing[row.id] || [],
          complimentary: billsByDate[row.closing_date] || [],
          adjustments: adjustmentsByClosing[row.id] || [],
        }),
        notesByClosing[row.id] || [],
        billsByDate[row.closing_date] || [],
        adjustmentsByClosing[row.id] || [],
        upiIsThere ? mayAdjust : mayRecord,
        checksByClosing[row.id] || null,
        waitingChecks.has(row.id),
      );
    });

    // **One page of days at a time**, with the whole set counted beside it —
    // so the page can say how many there are and what is on the next page.
    const start = (page - 1) * size;
    const slice = filters.date ? rows : rows.slice(start, start + size);

    return Response.json({
      success: true,
      data: slice,
      total: rows.length,
      page,
      size,
      pages: Math.max(1, Math.ceil(rows.length / size)),
      statuses: DAY_CLOSING_STATUS,
      powers: { record: mayRecord, adjust: mayAdjust, verify: mayVerify, check: mayCheck },
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { profile, denied } = await requirePermission(request, 'record_day_closing');
  if (denied) return denied;

  try {
    const body = await request.json();
    const closingId = String(body.closing_id || '').trim();
    if (!closingId) {
      return Response.json({ success: false, error: 'Which day is this for?' }, { status: 400 });
    }

    const supabase = getSupabase();

    // **The figure is the owner's own.** It is what came in by UPI on the day,
    // and no system knows it — so it is written here and nowhere else. The
    // pull from Petpooja never touches it.
    const raw = body.actual_upi;
    let actualUpi = null;
    if (raw !== null && raw !== undefined && String(raw).trim() !== '') {
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0) {
        return Response.json({ success: false, error: 'The actual UPI must be a number, or left empty.' }, { status: 400 });
      }
      actualUpi = Math.round(value * 100) / 100;
    }

    // **Once it is in, only an administrator may change it.** The owner's
    // rule: *"Once entered, only give admin the right to edit or change."*
    const { data: closing, error: readError } = await supabase
      .from('day_closings')
      .select('id, actual_upi')
      .eq('id', closingId)
      .maybeSingle();
    if (readError) throw readError;
    if (!closing) {
      return Response.json({ success: false, error: 'That day is not in the books.' }, { status: 404 });
    }

    const alreadyThere = closing.actual_upi !== null && closing.actual_upi !== undefined;
    if (alreadyThere && !canAdminOnly(profile, 'adjust_day_closing')) {
      return Response.json(
        { success: false, error: 'The actual UPI is already written down. Only an administrator can change it.' },
        { status: 403 },
      );
    }

    const { data, error } = await supabase
      .from('day_closings')
      .update({ actual_upi: actualUpi, updated_at: new Date().toISOString() })
      .eq('id', closingId)
      .select()
      .single();
    if (error) throw error;

    return Response.json({ success: true, data });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
