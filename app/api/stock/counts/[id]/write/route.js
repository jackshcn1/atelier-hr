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
import { loadPetpoojaSession, savePetpoojaSession } from '../../../../../../lib/petpoojaSession.js';
import { writeClosingStock } from '../../../../../../lib/stockPetpooja.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request, { params }) {
  const { denied, profile } = await requirePermission(request, 'signoff_stock_count');
  if (denied) return denied;

  let session = null;
  let countId = null;
  try {
    const { id } = await params;
    countId = id;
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

    // **The session is restored, not made.** Petpooja turns away a login from
    // an address it does not recognise as the one holding the live session,
    // and on the serverless host the login is the whole cost of the write —
    // the browser takes about 84 seconds to come up and the write itself takes
    // about 11. A saved session that is still alive costs a second.
    const saved = await loadPetpoojaSession(supabase, { log: (line) => console.log(line) });
    session = await openPetpoojaSession({
      log: (line) => console.log(line),
      sessionCookies: saved,
    });
    // The session is kept as soon as it is ours, so a later failure still
    // leaves the next run without a login to do.
    await savePetpoojaSession(supabase, session.cookies, { log: (line) => console.log(line) });

    // **A session that took all the time there is cannot be followed by a
    // write.** The serverless function is killed at 300 seconds and answers a
    // bare `504` — which tells the person waiting nothing. So the count says
    // what happened instead, and can be written again.
    if (session.deadline && Date.now() > session.deadline) {
      throw new Error('Petpooja took too long to answer, so the count was not written.');
    }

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
    // **The count is kept.** Petpooja could not be reached — or would not let
    // us in in time — so nothing was written, and the count says so. It stays
    // signed off and it can be written again; it is not lost, and it is not
    // half written.
    const message =
      (error?.message || 'Petpooja could not be reached, so nothing was written.') +
      ' The count is saved — try the write again in a few minutes.';
    if (countId) {
      try {
        await getSupabase()
          .from('stock_counts')
          .update({ write_error: message, updated_at: new Date().toISOString() })
          .eq('id', countId);
      } catch {
        // The error is still returned to the page.
      }
    }
    return Response.json({ error: message }, { status: 500 });
  } finally {
    if (session) await session.close();
  }
}
