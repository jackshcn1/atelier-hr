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
import { openClosingStock, readClosingStockRows, readMenuItems } from '../../../../lib/stockPetpooja.js';
import { buildBarcodeBook } from '../../../../lib/stockItems.js';
import { writeBarcodeBook, writeItems } from '../../../../lib/stockStore.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request) {
  const { denied } = await requirePermission(request, 'refresh_stock_items');
  if (denied) return denied;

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

    const menu = await readMenuItems(session.context);
    const book = buildBarcodeBook(menu, items);

    const itemsWritten = await writeItems(supabase, items);
    const codesWritten = await writeBarcodeBook(supabase, book);

    return Response.json({
      success: true,
      items: itemsWritten,
      codes: codesWritten,
      bound: book.filter((entry) => entry.item_id).length,
      note: `Read ${itemsWritten} ingredient(s) and ${codesWritten} code(s) from Petpooja.`,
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
