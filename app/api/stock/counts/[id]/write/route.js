/**
 * app/api/stock/counts/[id]/write/route.js — the sign-off, and the write.
 *
 * **This is the only route that writes to Petpooja.** It is the administrator's
 * alone, and it does the two things the owner asked for, in this order:
 *
 *   1. **the sign-off** — somebody looked at the count and accepted it. It
 *      changes no number; it says who looked and when.
 *   2. **the write** — the counted quantities become Petpooja's closing stock
 *      for that day, and only for the items that were counted.
 *
 * ## The count is read back, not assumed
 *
 * **What Petpooja held is read at the moment of the write**, not from the
 * mirror we keep — the mirror is a snapshot, and the variance has to be
 * counted against what Petpooja says *now*. The write is then **read back
 * from Petpooja** to confirm it landed.
 *
 * ## It cannot be done twice
 *
 * A count that has been written is finished. Writing it a second time would
 * count the variance against the stock the first write had already set, and
 * the variance would come out as nothing — so the route refuses.
 *
 * ## When Petpooja cannot be reached
 *
 * The count stays **submitted**, the sign-off is kept, and the page says what
 * went wrong. A count that is stuck waiting for Petpooja is a count that can
 * be signed off again, not a count that has been lost.
 */

import { requirePermission } from '../../../../../../lib/access.js';
import { getSupabase } from '../../../../../../lib/supabaseServer.js';
import { readCount, readCountLines, saveVariance } from '../../../../../../lib/stockStore.js';
import { COUNT_STATUS, buildVarianceReport, canWrite, lineValue, petpoojaDate } from '../../../../../../lib/stockCount.js';
import { todayInIST } from '../../../../../../lib/financePeriod.js';
import { openPetpoojaSession } from '../../../../../../lib/petpoojaBrowser.js';
import { writeClosingStock } from '../../../../../../lib/stockPetpooja.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request, { params }) {
  const { denied, profile } = await requirePermission(request, 'signoff_stock_count');
  if (denied) return denied;

  let session = null;
  try {
    const { id } = await params;
    const supabase = getSupabase();

    const count = await readCount(supabase, id);
    if (!count) {
      return Response.json({ error: 'That count was not found.' }, { status: 404 });
    }
    if (count.status === COUNT_STATUS.written) {
      return Response.json(
        { error: 'This count has already been written to Petpooja.' },
        { status: 409 },
      );
    }
    if (!canWrite(count.status)) {
      return Response.json(
        { error: 'This count has not been submitted yet.' },
        { status: 409 },
      );
    }

    const lines = await readCountLines(supabase, id);
    if (!lines.length) {
      return Response.json({ error: 'There is nothing in this count.' }, { status: 400 });
    }

    // **A day that has not ended cannot be closed.** Petpooja opens its
    // closing-stock screen on yesterday and answers a write for today with
    // "please select date within a 30 days". The count is kept and the day is
    // named, so the sign-off can be done again once the day is over.
    const today = todayInIST();
    if (String(count.count_date || '') >= today) {
      const message =
        `Petpooja closes the stock for a day that has ended, so ${petpoojaDate(count.count_date)} cannot be written yet. ` +
        'The count is saved — sign it off again once that day is over.';
      await supabase
        .from('stock_counts')
        .update({ write_error: message, updated_at: new Date().toISOString() })
        .eq('id', id);
      return Response.json({ error: message }, { status: 409 });
    }

    const dateLabel = petpoojaDate(count.count_date);

    // The sign-off is recorded before the write is attempted, so the count
    // says somebody accepted it even if Petpooja could not be reached.
    await supabase
      .from('stock_counts')
      .update({
        signed_off_at: new Date().toISOString(),
        signed_off_by: profile?.id || null,
        signed_off_by_name: profile?.display_name || profile?.email || 'An administrator',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    session = await openPetpoojaSession({ log: (line) => console.log(line) });
    const result = await writeClosingStock(
      session.page,
      lines.map((line) => ({ id: line.item_id, qty: Number(line.qty) || 0 })),
      dateLabel,
      { log: (line) => console.log(line) },
    );

    if (!result.ok) {
      await supabase
        .from('stock_counts')
        .update({ write_error: result.error, updated_at: new Date().toISOString() })
        .eq('id', id);
      return Response.json({ error: result.error }, { status: 502 });
    }

    // The variance, counted against what Petpooja held at the moment of the
    // write, and valued at the price the code was counted with.
    const lineById = new Map(lines.map((line) => [String(line.item_id), line]));
    const varianceRows = result.rows.map((row) => {
      const line = lineById.get(String(row.id)) || {};
      const valued = lineValue({ ...line, variance: row.variance });
      return {
        count_id: id,
        item_id: row.id,
        system_stock: row.system_stock,
        variance: row.variance,
        price: valued.price,
        price_source: valued.price_source,
        value: valued.value,
      };
    });

    await saveVariance(supabase, varianceRows);

    await supabase
      .from('stock_counts')
      .update({
        status: COUNT_STATUS.written,
        written_at: new Date().toISOString(),
        petpooja_date: dateLabel,
        write_note: result.note || null,
        write_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    const fresh = await readCountLines(supabase, id);
    const report = buildVarianceReport(fresh);

    return Response.json({
      success: true,
      count: { id, status: COUNT_STATUS.written, petpooja_date: dateLabel },
      note: result.note,
      report,
    });
  } catch (error) {
    return Response.json(
      { error: error?.message || 'Petpooja could not be reached, so nothing was written.' },
      { status: 500 },
    );
  } finally {
    if (session) await session.close();
  }
}
