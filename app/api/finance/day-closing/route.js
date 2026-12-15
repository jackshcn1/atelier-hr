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
 *   the closings   one row per closed day, with the cash and the card the
 *                  system expected against what was counted
 *   the notes      the thread on each day — what a biller saw, and what each
 *                  correction accounts for
 *   the register   the owner's complimentary bills for the day, whose total
 *                  comes off the cash gap
 *
 * The three are read together because the gap is only knowable with all
 * three: the gross gap, what the owner's bills explain, and what is left over.
 *
 * **Two ways in**
 *
 *   GET   the list, or one day, with the figures worked out
 *   POST  the owner's actual UPI for a day — the one figure the system
 *         cannot know
 *
 * The rules are in `lib/dayClosing.js`, so the page, this route and the
 * checks cannot disagree about what a day is saying.
 */
import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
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
 * A closing, with everything the pages need to say about it.
 *
 * @param {object} closing
 * @param {object} figures
 * @param {Array<object>} notes
 * @param {Array<object>} bills the owner's complimentary bills for the day
 * @returns {object}
 */
function withFigures(closing, figures, notes, bills) {
  return {
    ...closing,
    figures,
    notes: notes || [],
    ownerBills: bills || [],
    status: figures.status,
    statusLine: closingStatusLine(closing, figures),
  };
}

export async function GET(request) {
  const { denied } = await requirePermission(request, 'view_day_closing');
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
    const [notesByClosing, billsByDate] = await Promise.all([
      readNotes(supabase, all.map((row) => row.id)),
      readComplimentary(supabase, dates),
    ]);

    const rows = all.map((row) =>
      withFigures(
        row,
        closingFigures(row, {
          notes: notesByClosing[row.id] || [],
          complimentary: billsByDate[row.closing_date] || [],
        }),
        notesByClosing[row.id] || [],
        billsByDate[row.closing_date] || [],
      ),
    );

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
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { denied } = await requirePermission(request, 'record_day_closing');
  if (denied) return denied;

  try {
    const body = await request.json();
    const closingId = String(body.closing_id || '').trim();
    if (!closingId) {
      return Response.json({ success: false, error: 'Which day is this for?' }, { status: 400 });
    }

    // **The actual UPI is the owner's own figure.** It is what came in by UPI
    // on the day, and no system knows it — so it is written here and nowhere
    // else. The pull from Petpooja never touches it.
    const raw = body.actual_upi;
    let actualUpi = null;
    if (raw !== null && raw !== undefined && String(raw).trim() !== '') {
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0) {
        return Response.json({ success: false, error: 'The actual UPI must be a number, or left empty.' }, { status: 400 });
      }
      actualUpi = Math.round(value * 100) / 100;
    }

    const supabase = getSupabase();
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
