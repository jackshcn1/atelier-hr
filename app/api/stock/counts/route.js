/**
 * app/api/stock/counts/route.js — the counts, and starting one.
 *
 * A count is one counting session: the day it is for, who is counting, and
 * where it stands. The lines of the count live in `stock_count_lines` and are
 * written through their own route.
 *
 * ## The list
 *
 * **Every count, newest first.** The landing page is a directory of the counts
 * that have been taken, so it holds the whole record and says how many items
 * each one has in it.
 */

import { requirePermission } from '../../../../lib/access.js';
import { getSupabase, selectRows } from '../../../../lib/supabaseServer.js';
import { yesterdayInIST } from '../../../../lib/financePeriod.js';
import { COUNT_STATUS } from '../../../../lib/stockCount.js';

export async function GET(request) {
  const { denied } = await requirePermission(request, 'view_stock_counting');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const counts = await selectRows(
      supabase,
      `select c.id, c.status, c.count_date, c.counted_by, c.counted_by_name,
              c.submitted_at, c.signed_off_at, c.signed_off_by_name,
              c.written_at, c.petpooja_date, c.write_note, c.write_error, c.created_at,
              (select count(*)::int from public.stock_count_lines l where l.count_id = c.id) as lines
       from public.stock_counts c
       order by c.created_at desc`,
    );

    return Response.json({ success: true, counts, default_count_date: yesterdayInIST() });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { denied, profile } = await requirePermission(request, 'manage_stock_counting');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const body = await request.json().catch(() => ({}));
    const date = String(body?.count_date || '').trim() || yesterdayInIST();

    const { data, error } = await supabase
      .from('stock_counts')
      .insert({
        status: COUNT_STATUS.open,
        count_date: date,
        counted_by: profile?.id || null,
        counted_by_name: profile?.display_name || profile?.email || 'Someone on the floor',
      })
      .select()
      .single();
    if (error) throw new Error(error.message);

    return Response.json({ success: true, count: data });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
