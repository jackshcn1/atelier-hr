/**
 * app/api/barcode/items/route.js — the items a label can be printed for.
 *
 * **The dropdown searches what Petpooja last told us.** The barcode book is
 * the list of the outlet's items with the short code each one is filed under
 * and the two prices a label carries — so the search is over the same rows
 * the label is printed from, and the two cannot disagree.
 *
 * The search is by **name or by code**: the person may type either, and a
 * code is what a label carries.
 */

import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** How many suggestions to offer at once. */
const LIMIT = 25;

/** What a suggestion carries. */
const COLUMNS =
  'barcode_key, barcode, menu_item_id, menu_name, menu_category, price, outlet_price, mrp, ' +
  'ingredients, nutrition, net_weight';

export async function GET(request) {
  const { denied } = await requirePermission(request, 'view_barcode_printing');
  if (denied) return denied;

  const url = new URL(request.url);
  const query = String(url.searchParams.get('q') || '').trim();

  const supabase = getSupabase();
  let queryBuilder = supabase
    .from('stock_barcodes')
    .select(COLUMNS)
    .not('menu_name', 'is', null)
    .order('menu_name')
    .limit(LIMIT);

  // **The name or the code** — the person types either. The `or` filter is
  // the only way Supabase will look in two columns at once.
  //
  // **And the pattern is cleaned first.** A comma and a bracket are the
  // filter's own punctuation, and a percent sign is a wildcard — so they are
  // taken out of what the person typed.
  const safe = query.replace(/[%,()]/g, ' ').trim();
  if (safe) {
    queryBuilder = queryBuilder.or(
      `menu_name.ilike.%${safe}%,barcode.ilike.%${safe}%`,
    );
  }

  const { data, error } = await queryBuilder;
  if (error) {
    return Response.json({ error: 'The item list could not be read.' }, { status: 500 });
  }
  const rows = data || [];

  /**
   * **The code itself, exactly.**
   *
   * **A code with a bracket in it is found by typing it.** The books hold
   * codes like *"126 (A)"* — and because the bracket is taken out of the
   * pattern above, the cleaned pattern no longer matches the code it came
   * from. So the code is looked for on its own, with no cleaning at all.
   */
  if (query && query !== safe) {
    const exact = await supabase
      .from('stock_barcodes')
      .select(COLUMNS)
      .eq('barcode', query)
      .limit(1);
    for (const row of exact.data || []) {
      if (!rows.some((one) => one.barcode_key === row.barcode_key)) rows.unshift(row);
    }
  }

  const items = rows.map((row) => ({
    key: row.barcode_key,
    code: row.barcode,
    name: row.menu_name,
    category: row.menu_category || null,
    outlet_price: row.outlet_price ?? null,
    mrp: row.mrp ?? null,
    // **What the details sticker carries** — what Petpooja holds about this
    // item, so the sticker can be pre-filled instead of typed from nothing.
    ingredients: row.ingredients ?? null,
    nutrition: row.nutrition ?? null,
    net_weight: row.net_weight ?? null,
  }));

  return Response.json({
    items,
    count: items.length,
    message: items.length
      ? null
      : query
        ? 'No item in the list matches that.'
        : 'The list is empty — sync with Petpooja first.',
  });
}
