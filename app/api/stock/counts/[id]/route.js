/**
 * app/api/stock/counts/[id]/route.js — one count, and the lines in it.
 *
 * ## The count is blind
 *
 * While the count is being taken, **the system figure is not in the answer.**
 * The owner was clear: the team must not see what Petpooja believes it holds
 * while they are counting, or the count is worth nothing.
 *
 * So an open count answers with the lines and nothing else — no system stock,
 * no variance, no value. Once the count has been submitted the mirror's own
 * figure is shown, **dated**, because it is a snapshot and a reader must be
 * able to see how old it is. Once Petpooja has been written, the variance is
 * final and is shown as it was counted.
 */

import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';
import { readCount, readCountLines } from '../../../../../lib/stockStore.js';
import { COUNT_STATUS, buildVarianceReport, canEdit, canSubmit, canWrite, countTable } from '../../../../../lib/stockCount.js';

export async function GET(request, { params }) {
  const { denied } = await requirePermission(request, 'view_stock_counting');
  if (denied) return denied;

  try {
    const { id } = await params;
    const supabase = getSupabase();

    const count = await readCount(supabase, id);
    if (!count) {
      return Response.json({ error: 'That count was not found.' }, { status: 404 });
    }

    const lines = await readCountLines(supabase, id);
    const blind = count.status === COUNT_STATUS.open;

    const table = countTable(lines);
    const answer = {
      success: true,
      count: {
        id: count.id,
        status: count.status,
        count_date: count.count_date,
        counted_by_name: count.counted_by_name,
        submitted_at: count.submitted_at,
        signed_off_at: count.signed_off_at,
        signed_off_by_name: count.signed_off_by_name,
        written_at: count.written_at,
        petpooja_date: count.petpooja_date,
        write_note: count.write_note,
        write_error: count.write_error,
        created_at: count.created_at,
        canEdit: canEdit(count.status),
        canSubmit: canSubmit(count.status, lines.length),
        canWrite: canWrite(count.status),
      },
      lines: table,
      blind,
    };

    if (!blind) {
      // The mirror's figure, and when it was read.
      answer.system = lines.map((line) => ({
        item_id: line.item_id,
        name: line.name,
        unit: line.unit,
        mirror_stock: line.mirror_stock ?? null,
        mirror_at: line.mirror_at || null,
      }));
    }

    if (count.status === COUNT_STATUS.written) {
      const report = buildVarianceReport(lines);
      answer.report = report;
    }

    return Response.json(answer);
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
