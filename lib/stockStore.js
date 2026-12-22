/**
 * lib/stockStore.js — the stock count's own tables, read and written.
 *
 * The rules live in `lib/stockCount.js` and the codes live in
 * `lib/stockItems.js`; this file is the **books** — the four tables the count
 * is kept in, and the reads and writes that touch them.
 *
 * It is here rather than in the routes because there are seven routes and they
 * all need the same handful of reads, and a read written twice is a read that
 * will be changed in one place and not the other.
 *
 * Every read goes through the service role, because the route has already
 * asked the person for the permission, and the count is read whole — a table
 * of a few hundred rows is not a table that gets trimmed to what one policy
 * lets through.
 */

import { readAllRows } from './supabaseServer.js';

/**
 * The item master — every raw material Petpooja holds.
 *
 * @param {object} supabase
 * @returns {Promise<Array<object>>}
 */
export async function readItems(supabase) {
  return readAllRows((from, to) =>
    supabase
      .from('stock_items')
      .select('id, rm_id, name, category, unit, consumption_unit_id, row_index, system_stock, system_stock_at, updated_at')
      .order('name')
      .range(from, to),
  );
}

/**
 * The barcode book.
 *
 * @param {object} supabase
 * @returns {Promise<Array<object>>}
 */
export async function readBarcodeBook(supabase) {
  return readAllRows((from, to) =>
    supabase
      .from('stock_barcodes')
      .select(
        'barcode_key, barcode, item_id, menu_item_id, menu_name, price, price_source, ' +
          'outlet_price, mrp, menu_category, ingredients, nutrition, net_weight, source, confirmed',
      )
      .order('barcode_key')
      .range(from, to),
  );
}

/**
 * One code out of the barcode book.
 *
 * @param {object} supabase
 * @param {string} key the code, as it is looked up
 * @returns {Promise<object|null>}
 */
export async function readBarcode(supabase, key) {
  const { data, error } = await supabase
    .from('stock_barcodes')
    .select('barcode_key, barcode, item_id, menu_item_id, menu_name, price, price_source, source, confirmed')
    .eq('barcode_key', key)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

/**
 * The counts — every one of them, newest first.
 *
 * @param {object} supabase
 * @returns {Promise<Array<object>>}
 */
export async function readCounts(supabase) {
  return readAllRows((from, to) =>
    supabase
      .from('stock_counts')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to),
  );
}

/**
 * One count.
 *
 * @param {object} supabase
 * @param {string} id
 * @returns {Promise<object|null>}
 */
export async function readCount(supabase, id) {
  const { data, error } = await supabase.from('stock_counts').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

/**
 * The lines of one count, with the item master's own figure beside them.
 *
 * **The mirror's figure is a snapshot**, and it is dated — so a reader can see
 * how old it is rather than take it for the truth.
 *
 * @param {object} supabase
 * @param {string} countId
 * @returns {Promise<Array<object>>}
 */
export async function readCountLines(supabase, countId) {
  const { data, error } = await supabase
    .from('stock_count_lines')
    .select('*')
    .eq('count_id', countId)
    .order('created_at');
  if (error) throw new Error(error.message);
  const lines = data || [];
  if (!lines.length) return [];

  const itemIds = [...new Set(lines.map((line) => line.item_id).filter(Boolean))];
  const items = await readAllRows((from, to) =>
    supabase
      .from('stock_items')
      .select('id, system_stock, system_stock_at, updated_at')
      .in('id', itemIds)
      .range(from, to),
  );
  const byId = new Map(items.map((item) => [item.id, item]));

  return lines.map((line) => {
    const item = byId.get(line.item_id) || null;
    return {
      ...line,
      mirror_stock: item ? Number(item.system_stock) : null,
      mirror_at: item?.system_stock_at || item?.updated_at || null,
    };
  });
}

/**
 * Put the item master away — a fresh reading from Petpooja.
 *
 * **A row that Petpooja no longer has is marked, not deleted.** A count that
 * was taken against an ingredient must still be able to say what that
 * ingredient was, so the row stays and says it is no longer on the list.
 *
 * @param {object} supabase
 * @param {Array<object>} items
 */
export async function writeItems(supabase, items) {
  const rows = items.map((item) => ({
    id: item.id,
    rm_id: item.rm_id,
    row_index: item.row_index ?? null,
    name: item.name,
    category: item.category || null,
    unit: item.unit || null,
    consumption_unit_id: item.consumption_unit_id || null,
    system_stock: Number(item.system_stock) || 0,
    system_stock_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }));
  if (!rows.length) return 0;

  for (let from = 0; from < rows.length; from += 500) {
    const { error } = await supabase
      .from('stock_items')
      .upsert(rows.slice(from, from + 500), { onConflict: 'id' });
    if (error) throw new Error(error.message);
  }
  return rows.length;
}

/**
 * Put the barcode book away.
 *
 * **A binding somebody made by hand is never overwritten.** The name of a
 * dish may change and match a different ingredient; what a person said, by
 * scanning the code and picking the item, is the truth about that code.
 *
 * @param {object} supabase
 * @param {Array<object>} book
 */
export async function writeBarcodeBook(supabase, book) {
  if (!book?.length) return 0;

  const existing = await readBarcodeBook(supabase);
  const byKey = new Map(existing.map((row) => [row.barcode_key, row]));

  const rows = [];
  const written = new Set();
  for (const entry of book) {
    const was = byKey.get(entry.barcode_key);
    // A hand-learned binding stands.
    if (was && was.source === 'learned' && was.confirmed) continue;
    written.add(entry.barcode_key);
    rows.push({
      barcode_key: entry.barcode_key,
      barcode: entry.barcode,
      item_id: entry.item_id || null,
      menu_item_id: entry.menu_item_id ?? null,
      menu_name: entry.menu_name || null,
      price: entry.price ?? null,
      price_source: entry.price_source || null,
      // The two prices a label carries, and the category the item sits in.
      //
      // **A price that was not read is left as it was.** The MRP comes from a
      // read that can run out of time — one request per item — and a run that
      // stopped early must not take eight hundred prices with it. The outlet
      // price comes from the menu's list and is always known, but it is held
      // to the same rule.
      outlet_price: entry.outlet_price ?? was?.outlet_price ?? null,
      mrp: entry.mrp ?? was?.mrp ?? null,
      menu_category: entry.menu_category || was?.menu_category || null,
      // **What the details sticker carries**, and the same rule: a detail that
      // was not read is left as it was. The ingredients and the nutrition come
      // from the same read that can run out of time, and the net weight comes
      // from the item's name — so an item read halfway keeps what it had.
      ingredients: entry.ingredients ?? was?.ingredients ?? null,
      nutrition: entry.nutrition ?? was?.nutrition ?? null,
      net_weight: entry.net_weight ?? was?.net_weight ?? null,
      source: entry.source || 'billing',
      confirmed: Boolean(entry.confirmed),
      confirmed_at: entry.confirmed ? new Date().toISOString() : null,
    });
  }

  /**
   * **One product, one set of details — even where the books carry two codes
   * for it.**
   *
   * **The menu read returns each product once, under one of its codes.** So
   * where a product answers under two codes — Petpooja changed the short code
   * and the books still carry the old one — **the second code was left with
   * whatever it had**. That is how a code kept a nutrition panel that was
   * missing the salt and the sugars while the other code for the same product
   * had them.
   *
   * **So a code that points at a product we have just read takes that
   * product's details and prices.** Its own code and its own binding stay; it
   * is the same product, so it carries the same things.
   */
  const byMenuItem = new Map();
  for (const entry of book) {
    const id = entry.menu_item_id;
    if (id === null || id === undefined) continue;
    if (!byMenuItem.has(id)) byMenuItem.set(id, entry);
  }
  for (const was of existing) {
    if (written.has(was.barcode_key)) continue;
    if (was.source === 'learned' && was.confirmed) continue;
    const twin = byMenuItem.get(was.menu_item_id);
    if (!twin) continue;
    rows.push({
      barcode_key: was.barcode_key,
      barcode: was.barcode,
      item_id: was.item_id || twin.item_id || null,
      menu_item_id: was.menu_item_id ?? null,
      menu_name: twin.menu_name || was.menu_name || null,
      price: twin.price ?? was.price ?? null,
      price_source: twin.price_source || was.price_source || null,
      outlet_price: twin.outlet_price ?? was.outlet_price ?? null,
      mrp: twin.mrp ?? was.mrp ?? null,
      menu_category: twin.menu_category || was.menu_category || null,
      ingredients: twin.ingredients ?? was.ingredients ?? null,
      nutrition: twin.nutrition ?? was.nutrition ?? null,
      net_weight: twin.net_weight ?? was.net_weight ?? null,
      source: was.source || 'billing',
      confirmed: Boolean(was.confirmed),
      confirmed_at: was.confirmed ? new Date().toISOString() : null,
    });
  }

  if (!rows.length) return 0;

  for (let from = 0; from < rows.length; from += 500) {
    const { error } = await supabase
      .from('stock_barcodes')
      .upsert(rows.slice(from, from + 500), { onConflict: 'barcode_key' });
    if (error) throw new Error(error.message);
  }
  return rows.length;
}

/**
 * Remember what a code means.
 *
 * @param {object} supabase
 * @param {object} entry
 * @returns {Promise<object>}
 */
export async function saveBarcodeBinding(supabase, entry) {
  const row = {
    barcode_key: entry.barcode_key,
    barcode: entry.barcode,
    item_id: entry.item_id || null,
    menu_item_id: entry.menu_item_id ?? null,
    menu_name: entry.menu_name || null,
    price: entry.price ?? null,
    price_source: entry.price_source || null,
    source: entry.source || 'learned',
    confirmed: true,
    confirmed_at: new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('stock_barcodes')
    .upsert(row, { onConflict: 'barcode_key' })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data;
}

/**
 * Write one line of a count.
 *
 * **One ingredient is counted once in a count.** A rescan adds to the line
 * that is already there, and never makes a second one — so the count cannot
 * hold two numbers for the same thing.
 *
 * @param {object} supabase
 * @param {object} line
 * @returns {Promise<object>}
 */
export async function saveCountLine(supabase, line) {
  const row = {
    count_id: line.count_id,
    item_id: line.item_id,
    name: line.name,
    category: line.category || null,
    unit: line.unit || null,
    barcode: line.barcode || null,
    qty: Number(line.qty) || 0,
    price: line.price ?? null,
    price_source: line.price_source || null,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('stock_count_lines')
    .upsert(row, { onConflict: 'count_id,item_id' })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data;
}

/**
 * Write the variance onto the lines, after the count has been written back.
 *
 * @param {object} supabase
 * @param {Array<object>} rows
 */
export async function saveVariance(supabase, rows) {
  for (const row of rows) {
    const { error } = await supabase
      .from('stock_count_lines')
      .update({
        system_stock: row.system_stock,
        variance: row.variance,
        price: row.price ?? null,
        price_source: row.price_source || null,
        value: row.value ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('count_id', row.count_id)
      .eq('item_id', row.item_id);
    if (error) throw new Error(error.message);
  }
}
