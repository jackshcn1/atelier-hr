/**
 * app/api/stock/items/route.js — the item master, and the search over it.
 *
 * The item master is Petpooja's own list of raw materials, mirrored here so a
 * code that is scanned can be answered with the ingredient's name **before**
 * anything is written back.
 *
 * ## Why the whole list is not handed over
 *
 * There are 810 raw materials. The counting page does not need all of them at
 * once — it needs the **one** the scanned code stands for, and a shortlist
 * when the code is not known. So:
 *
 *   - with no search, the answer is a **summary** — how many items are held,
 *     when the mirror was last read, and how many codes are known;
 *   - with `?q=`, the answer is the handful of items whose names match.
 *
 * The mirror's stock figure is **never** in this answer while a count is
 * running. The count is blind.
 */

import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { readBarcodeBook, readItems } from '../../../../lib/stockStore.js';
import { searchItems } from '../../../../lib/stockItems.js';

/** How many items a search answers with. */
const SEARCH_LIMIT = 20;

export async function GET(request) {
  const { denied } = await requirePermission(request, 'view_stock_counting');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const q = String(new URL(request.url).searchParams.get('q') || '').trim();

    if (!q) {
      const items = await readItems(supabase);
      const book = await readBarcodeBook(supabase);
      const lastRead = items.reduce((latest, item) => {
        const at = item.updated_at ? new Date(item.updated_at).getTime() : 0;
        return at > latest ? at : latest;
      }, 0);
      return Response.json({
        success: true,
        summary: {
          items: items.length,
          codes: book.length,
          bound: book.filter((entry) => entry.item_id).length,
          lastRead: lastRead ? new Date(lastRead).toISOString() : null,
        },
      });
    }

    const items = await readItems(supabase);
    const found = searchItems(q, items, SEARCH_LIMIT);
    return Response.json({
      success: true,
      query: q,
      items: found.map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category || null,
        unit: item.unit || null,
      })),
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
