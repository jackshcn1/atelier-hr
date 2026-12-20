/**
 * app/api/stock/barcode/route.js — what does this code mean?
 *
 * **Petpooja does not hold the link between a label's code and an
 * ingredient**, so this route is where the answer lives — and where it is
 * learned.
 *
 * ## The three answers
 *
 *   **known**      the code has been bound to an ingredient before. The name
 *                 comes straight back, and the count goes on.
 *   **a proposal** the code is in the billing list but has never been bound,
 *                 or it is not in the billing list at all. The page says what
 *                 it knows and offers the ingredients the code could be — it
 *                 does not pick one and go quiet.
 *   **learned**    a person picked the ingredient. The code is remembered for
 *                 good, so the next count of that code is straight back.
 *
 * A code is looked up **trimmed and upper-cased**, so a scanner that sends
 * `pc798` finds the code written `PC798`.
 */

import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { readBarcode, readBarcodeBook, readItems, saveBarcodeBinding } from '../../../../lib/stockStore.js';
import { barcodeKey, proposeItems } from '../../../../lib/stockItems.js';

/** The longest a code may be. A scanner sends a code, not a paragraph. */
const MAX_CODE = 64;

/**
 * The ingredient behind a bound code.
 *
 * @param {object} supabase
 * @param {string} itemId the row key of the ingredient
 * @returns {Promise<object|null>}
 */
async function ingredientFor(supabase, itemId) {
  if (!itemId) return null;
  const { data, error } = await supabase
    .from('stock_items')
    .select('id, rm_id, name, category, unit')
    .eq('id', itemId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

export async function GET(request) {
  const { denied } = await requirePermission(request, 'view_stock_counting');
  if (denied) return denied;

  try {
    const code = String(new URL(request.url).searchParams.get('code') || '').trim();
    if (!code) {
      return Response.json({ error: 'No code was given.' }, { status: 400 });
    }
    if (code.length > MAX_CODE) {
      return Response.json({ error: 'That is not a code a scanner would send.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const key = barcodeKey(code);
    const entry = await readBarcode(supabase, key);

    if (entry?.item_id) {
      const ingredient = await ingredientFor(supabase, entry.item_id);
      if (ingredient) {
        return Response.json({
          success: true,
          code: entry.barcode,
          known: true,
          item: ingredient,
          menuName: entry.menu_name || null,
          price: entry.price ?? null,
          priceSource: entry.price_source || null,
          learned: entry.source === 'learned',
        });
      }
    }

    // **Nothing is known about this code.** Say so, and offer what it could be.
    const items = await readItems(supabase);
    const book = await readBarcodeBook(supabase);
    const menuItems = book
      .filter((row) => row.menu_name)
      .map((row) => ({ id: row.menu_item_id, name: row.menu_name, short_name: row.barcode, price: row.price }));
    const { menuItem, candidates } = proposeItems(code, menuItems, items);

    return Response.json({
      success: true,
      code,
      known: false,
      menuName: menuItem?.name || entry?.menu_name || null,
      candidates: candidates.map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category || null,
        unit: item.unit || null,
        score: item.score,
      })),
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { denied } = await requirePermission(request, 'manage_stock_counting');
  if (denied) return denied;

  try {
    const body = await request.json();
    const code = String(body?.code || '').trim();
    const itemId = String(body?.item_id || '').trim();

    if (!code) {
      return Response.json({ error: 'No code was given.' }, { status: 400 });
    }
    if (code.length > MAX_CODE) {
      return Response.json({ error: 'That is not a code a scanner would send.' }, { status: 400 });
    }
    if (!itemId) {
      return Response.json({ error: 'No item was chosen.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const ingredient = await ingredientFor(supabase, itemId);
    if (!ingredient) {
      return Response.json({ error: 'That item is not in the item list.' }, { status: 400 });
    }

    const key = barcodeKey(code);
    const was = await readBarcode(supabase, key);

    const saved = await saveBarcodeBinding(supabase, {
      barcode_key: key,
      barcode: was?.barcode || code,
      item_id: itemId,
      menu_item_id: was?.menu_item_id ?? null,
      menu_name: was?.menu_name ?? null,
      price: was?.price ?? null,
      price_source: was?.price_source ?? null,
      source: 'learned',
    });

    return Response.json({
      success: true,
      code: saved.barcode,
      item: ingredient,
      menuName: saved.menu_name || null,
      price: saved.price ?? null,
      priceSource: saved.price_source || null,
      learned: true,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
