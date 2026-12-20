/**
 * app/api/stock/counts/[id]/lines/route.js — one line of the count.
 *
 * The owner's own words for the rescan: *"If an item is rescanned, it will
 * pull back what was entered previously, giving them the option to add or
 * reduce."* So a line is written in one of three ways:
 *
 *   set      the number in the rack, typed afresh
 *   add      that many more than what is already entered
 *   reduce   that many fewer than what is already entered
 *
 * **One ingredient is counted once in a count.** A rescan changes the line
 * that is already there; it never makes a second line, so the count cannot end
 * up holding two numbers for the same thing.
 *
 * **A count cannot go below nothing.** There is no such thing as a negative
 * number of cakes in a rack, and a line that says so is a mistake, not a
 * finding.
 */

import { requirePermission } from '../../../../../../lib/access.js';
import { getSupabase } from '../../../../../../lib/supabaseServer.js';
import { readBarcode, readCount, readCountLines, saveCountLine } from '../../../../../../lib/stockStore.js';
import { COUNT_STATUS, canEdit, parseQty } from '../../../../../../lib/stockCount.js';
import { barcodeKey } from '../../../../../../lib/stockItems.js';

/** The ways a line may be written. */
const MODES = ['set', 'add', 'reduce'];

export async function POST(request, { params }) {
  const { denied, profile } = await requirePermission(request, 'manage_stock_counting');
  if (denied) return denied;

  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const itemId = String(body?.item_id || '').trim();
    const code = String(body?.code || '').trim();
    const mode = MODES.includes(body?.mode) ? body.mode : 'set';

    if (!itemId) {
      return Response.json({ error: 'No item was given.' }, { status: 400 });
    }

    const qty = parseQty(body?.qty);
    if (!qty.ok) {
      return Response.json({ error: qty.error }, { status: 400 });
    }

    const supabase = getSupabase();
    const count = await readCount(supabase, id);
    if (!count) {
      return Response.json({ error: 'That count was not found.' }, { status: 404 });
    }
    if (!canEdit(count.status)) {
      return Response.json(
        { error: 'This count has been submitted, so it cannot be changed.' },
        { status: 409 },
      );
    }

    const { data: ingredient, error: itemError } = await supabase
      .from('stock_items')
      .select('id, rm_id, name, category, unit')
      .eq('id', itemId)
      .maybeSingle();
    if (itemError) throw new Error(itemError.message);
    if (!ingredient) {
      return Response.json({ error: 'That item is not in the item list.' }, { status: 400 });
    }

    const lines = await readCountLines(supabase, id);
    const existing = lines.find((line) => line.item_id === itemId);

    let finalQty = qty.qty;
    if (mode !== 'set') {
      if (!existing) {
        return Response.json(
          { error: 'Nothing has been entered for this item yet, so there is nothing to add to or take off.' },
          { status: 400 },
        );
      }
      const before = Number(existing.qty) || 0;
      finalQty = mode === 'add' ? before + qty.qty : before - qty.qty;
      if (finalQty < 0) {
        return Response.json(
          {
            error: `There are only ${before} entered for ${ingredient.name} — you cannot take ${qty.qty} off.`,
          },
          { status: 400 },
        );
      }
    }

    // **The price comes from the code that was scanned.** It is the menu price
    // of the dish the ingredient became — what it sells for, not what the
    // ingredient cost — and it is carried with its source so the report can
    // say which it is.
    let price = null;
    let priceSource = null;
    if (code) {
      const entry = await readBarcode(supabase, barcodeKey(code));
      if (entry) {
        price = entry.price ?? null;
        priceSource = entry.price_source || null;
      }
    }

    const saved = await saveCountLine(supabase, {
      count_id: id,
      item_id: itemId,
      name: ingredient.name,
      category: ingredient.category || null,
      unit: ingredient.unit || null,
      barcode: code || existing?.barcode || null,
      qty: finalQty,
      price,
      price_source: priceSource,
    });

    return Response.json({
      success: true,
      line: {
        item_id: saved.item_id,
        name: saved.name,
        category: saved.category,
        unit: saved.unit,
        barcode: saved.barcode,
        qty: Number(saved.qty),
      },
      countedBy: profile?.display_name || null,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
