/**
 * app/api/stock/counts/[id]/submit/route.js — the count is finished.
 *
 * **Submitting saves the count. It does not write Petpooja.** The owner was
 * clear about the order: *"Save it, then an administrator signs off"* before
 * the closing stock is updated in Petpooja.
 *
 * So submitting does three things and no more:
 *
 *   1. the count is closed — it cannot be counted on any more;
 *   2. it is stamped with the time it was submitted and by whom;
 *   3. it waits for an administrator.
 *
 * **A count with nothing in it is not a count**, so an empty one is refused.
 */

import { requirePermission } from '../../../../../../lib/access.js';
import { getSupabase } from '../../../../../../lib/supabaseServer.js';
import { readCount, readCountLines } from '../../../../../../lib/stockStore.js';
import { COUNT_STATUS, canSubmit } from '../../../../../../lib/stockCount.js';

export async function POST(request, { params }) {
  const { denied, profile } = await requirePermission(request, 'manage_stock_counting');
  if (denied) return denied;

  try {
    const { id } = await params;
    const supabase = getSupabase();

    const count = await readCount(supabase, id);
    if (!count) {
      return Response.json({ error: 'That count was not found.' }, { status: 404 });
    }

    const lines = await readCountLines(supabase, id);
    if (!canSubmit(count.status, lines.length)) {
      if (count.status !== COUNT_STATUS.open) {
        return Response.json(
          { error: 'This count has already been submitted.' },
          { status: 409 },
        );
      }
      return Response.json(
        { error: 'There is nothing in this count yet — count something first.' },
        { status: 400 },
      );
    }

    const { data, error } = await supabase
      .from('stock_counts')
      .update({
        status: COUNT_STATUS.submitted,
        submitted_at: new Date().toISOString(),
        submitted_by: profile?.id || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('status', COUNT_STATUS.open)
      .select()
      .single();
    if (error) throw new Error(error.message);

    return Response.json({
      success: true,
      count: { id: data.id, status: data.status, submitted_at: data.submitted_at },
      lines: lines.length,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
