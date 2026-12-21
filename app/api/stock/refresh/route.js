/**
 * app/api/stock/refresh/route.js — read the ingredient list from Petpooja.
 *
 * **The item master is a mirror, and this is the mirror's refresh.** It reads
 * two things from Petpooja:
 *
 *   - the **closing-stock screen**, which is the list of every raw material
 *     the outlet carries, with the unit each is counted in and the stock
 *     Petpooja believes it holds;
 *   - the **billing menu**, which is where the code on each label comes from.
 *
 * From those two it builds the barcode book: the code that is scanned, and
 * the ingredient it stands for.
 *
 * ## What is never overwritten
 *
 * **A binding somebody made by hand stands.** The name of a dish may change
 * and match a different ingredient; what a person said — by scanning the code
 * and picking the item — is the truth about that code.
 *
 * This is the administrator's job, because it opens a browser on Petpooja and
 * rewrites the mirror every page counts against.
 */

import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { openPetpoojaSession } from '../../../../lib/petpoojaBrowser.js';
import { loadPetpoojaSession, savePetpoojaSession } from '../../../../lib/petpoojaSession.js';
import { openClosingStock, readClosingStockRows } from '../../../../lib/stockPetpooja.js';
import { readMenuItems } from '../../../../lib/petpoojaMenu.js';
import { buildBarcodeBook } from '../../../../lib/stockItems.js';
import { writeBarcodeBook, writeItems } from '../../../../lib/stockStore.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * **The whole job has one clock.**
 *
 * On the serverless host the function is killed at 300 seconds, and the
 * browser alone can take eighty of them. So every step is measured against
 * the same deadline, and the step that can run long — reading eight hundred
 * item prices — **stops at it** rather than being killed halfway with the
 * function still running.
 *
 * **Thirty seconds are left for the answer itself**, so the note the employee
 * reads is never the thing that gets cut off.
 */
const JOB_BUDGET_MS = 270000;

export async function POST(request) {
  const { denied } = await requirePermission(request, 'refresh_stock_items');
  if (denied) return denied;

  const deadlineAt = Date.now() + JOB_BUDGET_MS;
  let session = null;
  try {
    const supabase = getSupabase();

    // **The session is restored, not made.** On the serverless host the login
    // is the whole cost of the job — the browser takes about 84 seconds to
    // come up — and Petpooja turns away a login from an address it does not
    // recognise as the one holding the live session. A saved session that is
    // still alive costs a second.
    const saved = await loadPetpoojaSession(supabase, { log: (line) => console.log(line) });
    session = await openPetpoojaSession({
      log: (line) => console.log(line),
      sessionCookies: saved,
    });
    await savePetpoojaSession(supabase, session.cookies, { log: (line) => console.log(line) });

    await openClosingStock(session.context, session.page);
    const items = await readClosingStockRows(session.page);
    if (!items.length) {
      return Response.json(
        { error: 'Petpooja’s closing-stock screen came back empty, so the item list was left as it was.' },
        { status: 502 },
      );
    }

    const menu = await readMenuItems(session.context, {
      log: (line) => console.log(line),
      deadlineAt,
    });
    const book = buildBarcodeBook(menu.items, items);

    const itemsWritten = await writeItems(supabase, items);
    const codesWritten = await writeBarcodeBook(supabase, book);
    const priced = book.filter((entry) => Number(entry.outlet_price) > 0).length;

    // **The note says what actually happened.** A read that stopped early is
    // said so — the codes and the outlet prices are all there, and the MRPs
    // that were not reached kept the ones they already had.
    const note = menu.ranOutOfTime
      ? `Read ${itemsWritten} ingredient(s) and ${codesWritten} code(s) from Petpooja, ` +
        `${priced} of them with the outlet price. The run reached ${menu.pricesRead} of ` +
        `the app prices before the time was up; the rest kept the prices they had.`
      : `Read ${itemsWritten} ingredient(s) and ${codesWritten} code(s) from Petpooja, ` +
        `${priced} of them with the outlet price and the MRP.`;

    return Response.json({
      success: true,
      items: itemsWritten,
      codes: codesWritten,
      priced,
      pricesRead: menu.pricesRead,
      ranOutOfTime: menu.ranOutOfTime,
      bound: book.filter((entry) => entry.item_id).length,
      note,
    });
  } catch (error) {
    return Response.json(
      { error: error?.message || 'Petpooja could not be read.' },
      { status: 500 },
    );
  } finally {
    if (session) await session.close();
  }
}
