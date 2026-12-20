/**
 * lib/stockPetpooja.js — the count's other half: Petpooja.
 *
 * ## What is read
 *
 * **The closing-stock screen is the item master.** It is one page, and it holds
 * every raw material the outlet carries — 810 of them — with the unit each is
 * counted in and the stock Petpooja believes it holds. It is the same screen
 * the count is later written to, so **the read and the write agree**: there is
 * no second list somewhere that could be out of step with the one we write to.
 *
 * Each row carries Petpooja's own id for the ingredient (`data-rm-id`), and
 * the class of the row is `{raw material}_{consumption unit}_{index}` — which
 * is where the unit id comes from.
 *
 * ## What is written
 *
 * The screen's own form, filled the way a person fills it: the count goes in
 * the "New stock" box of the row, and the form is saved. **Nothing is
 * hand-crafted** — the browser fills the boxes the same way it would for a
 * human, so every hidden field Petpooja keeps in step (the unit, the stock it
 * had, the batch code) is the one Petpooja itself put there.
 *
 * **Only the rows that were counted are touched.** Every other row's box is
 * left empty, which is what "not counted" means to Petpooja: it is not a zero,
 * and it is not a new number. The count is a partial count by design — the
 * owner said so: *"No — just the items scanned."*
 *
 * ## What is verified
 *
 * **The write is read back.** After the form is saved, the screen is opened
 * again from scratch and the counted rows are read once more. A write that
 * cannot be seen afterwards did not happen, however cheerful the page looked
 * when it was saved.
 */

import {
  PETPOOJA_CLOSING_STOCK_URL,
  PETPOOJA_MENU_URL,
  openInventoryModule,
} from './petpoojaBrowser.js';

/**
 * The raw materials, as Petpooja's closing-stock screen lists them.
 *
 * @param {object} page a signed-in Playwright page
 * @returns {Promise<Array<object>>} the rows
 */
export async function readClosingStockRows(page) {
  await page.goto(PETPOOJA_CLOSING_STOCK_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);

  const rows = await page.evaluate(() => {
    const form = document.getElementById('manual_stock_transfer');
    if (!form) return [];
    const value = (tr, name) => {
      const el = tr.querySelector(`input[name="${name}[]"]`);
      return el ? el.value : '';
    };
    const trs = Array.from(form.querySelectorAll('tr[data-rm-id]'));
    return trs.map((tr, index) => {
      const cells = Array.from(tr.querySelectorAll('td'));
      const cls = tr.className || '';
      const parts = cls.match(/^(\d+)_(\d+)_(\d+)$/);
      return {
        // **The row key.** Petpooja names the row by its class, and the class
        // says which ingredient, in which unit — which is the only way to tell
        // the two units of an ingredient apart.
        id: cls,
        row_index: index,
        rm_id: tr.getAttribute('data-rm-id'),
        category: tr.getAttribute('data-category') || null,
        // The first cell is the ingredient's name; the second is the stock it
        // holds, written with its unit ("4000 NOS").
        name: (cells[0]?.innerText || '').replace(/\s+/g, ' ').trim(),
        stock_text: (cells[1]?.innerText || '').replace(/\s+/g, ' ').trim(),
        unit: value(tr, 'data[ManualStock][currentstockname]'),
        consumption_unit_id: parts ? parts[2] : null,
        system_stock: value(tr, 'data[ManualStock][existingstock]'),
        existing_custock: value(tr, 'data[ManualStock][existingcustock]'),
        allow_decimal: value(tr, 'data[ManualStock][allow_decimal_qty]'),
      };
    });
  });

  return rows
    .filter((row) => row.rm_id && row.name)
    .map((row) => ({
      id: row.id,
      row_index: row.row_index,
      rm_id: row.rm_id,
      name: row.name,
      category: row.category,
      unit: row.unit || null,
      consumption_unit_id: row.consumption_unit_id,
      system_stock: Number(row.system_stock) || 0,
      allow_decimal: row.allow_decimal === '1',
    }));
}

/**
 * The billing menu — every dish, with the code it is filed under and the price
 * it sells for.
 *
 * **This is the billing module's own API**, not a page that is scraped: the
 * menu is a single-page app over a clean JSON endpoint, so the short codes
 * come from it directly.
 *
 * @param {object} context a Playwright context
 * @returns {Promise<Array<object>>} the menu items
 */
export async function readMenuItems(context) {
  const items = [];
  for (let pageNumber = 1; pageNumber <= 60; pageNumber++) {
    const response = await context.request.get(
      `${PETPOOJA_MENU_URL}?page=${pageNumber}&limit=100`,
      { timeout: 30000 },
    );
    if (!response.ok()) break;
    const json = await response.json();
    const rows = json?.data?.data || [];
    items.push(...rows);
    if (!rows.length) break;
  }

  return items.map((item) => ({
    id: item.id ?? null,
    name: item.name ?? null,
    price: Number(item.price) || 0,
    category: item.category?.name || item.category || null,
    short_name: item.info?.short_name || item.short_name || null,
  }));
}

/**
 * Open the closing-stock screen with the Inventory module reachable.
 *
 * @param {object} context
 * @param {object} page
 */
export async function openClosingStock(context, page) {
  await openInventoryModule(context);
  await page.goto(PETPOOJA_CLOSING_STOCK_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);
}

/**
 * Write the count into Petpooja's closing stock.
 *
 * The count is written for one day — the day the count is for — and only the
 * ingredients that were counted are written.
 *
 * **The box is found by the row's place on the page, not by the ingredient's
 * id.** Four ingredients are held in two units each, so the ingredient's id
 * alone does not say which of the two rows is meant — the row key does, and
 * the row's own place on the page says which of the two is which.
 *
 * @param {object} page a signed-in Playwright page
 * @param {Array<{id: string, qty: number}>} lines the counted lines
 * @param {string} dateLabel the day, as Petpooja writes it ("18 Dec 2026")
 * @param {{log?: (line: string) => void}} [options]
 * @returns {Promise<{ok: boolean, rows: Array<object>, missing: Array<string>, note: string, error: string|null}>}
 */
export async function writeClosingStock(page, lines, dateLabel, { log = () => {} } = {}) {
  const wanted = new Map();
  for (const line of lines || []) {
    if (!line?.id) continue;
    wanted.set(String(line.id), Number(line.qty) || 0);
  }
  if (!wanted.size) {
    return { ok: false, rows: [], missing: [], note: '', error: 'There was nothing to write.' };
  }

  // What Petpooja holds now, read before anything is typed — this is the
  // number the variance is counted against.
  const before = await readClosingStockRows(page);
  const beforeById = new Map(before.map((row) => [row.id, row]));

  const missing = [...wanted.keys()].filter((id) => !beforeById.has(id));
  if (missing.length) {
    return {
      ok: false,
      rows: [],
      missing,
      note: '',
      error:
        `${missing.length} of the ${wanted.size} items you counted are not on Petpooja's ` +
        'closing-stock screen any more, so nothing was written.',
    };
  }

  // The boxes. There is one for each row, in the rows' own order — so the
  // Nth box is the Nth row. That is checked before anything is typed, because
  // a box that belongs to another row would write the count against the
  // wrong ingredient.
  const boxes = page.locator('#manual_stock_transfer input[name="data[ManualStock][currentstock][]"]');
  const boxCount = await boxes.count();
  if (boxCount !== before.length) {
    return {
      ok: false,
      rows: [],
      missing: [],
      note: '',
      error:
        `Petpooja’s closing-stock screen has ${boxCount} rows where ${before.length} were read, ` +
        'so nothing was written.',
    };
  }

  // The day. Petpooja keeps the date on the form in its own words.
  if (dateLabel) {
    await page.evaluate((label) => {
      document.querySelectorAll('input[name="data[ManualStock][mdate]"]').forEach((el) => {
        el.value = label;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }, dateLabel);
  }

  let filled = 0;
  for (const [id, qty] of wanted.entries()) {
    const row = beforeById.get(id);
    await boxes.nth(row.row_index).fill(String(qty));
    filled += 1;
  }

  log(`  📝 Filled ${filled} row(s) with the count.`);

  // The save button that belongs to the count's own form — not the one that
  // downloads the sheet, and not "Save & Continue", which moves on to the
  // next row.
  const saveButton = page
    .locator('#manual_stock_transfer button[type="submit"], #manual_stock_transfer input[type="submit"]')
    .filter({ hasText: /^Save$/ })
    .first();
  const saveCount = await saveButton.count();
  if (!saveCount) {
    return {
      ok: false,
      rows: [],
      missing: [],
      note: '',
      error: 'Petpooja’s save button could not be found on the closing-stock screen, so nothing was written.',
    };
  }

  await saveButton.click();

  // The page answers by reloading. The wait is generous, because Petpooja's
  // own pages are slow to come back.
  await page.waitForLoadState('domcontentloaded', { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(5000);

  // **The write is read back.** The screen is opened again from scratch, so
  // what is read is what Petpooja kept and not what the page was still
  // holding.
  const after = await readClosingStockRows(page);
  const afterById = new Map(after.map((row) => [row.id, row]));

  const rows = [];
  const notApplied = [];
  for (const [id, qty] of wanted.entries()) {
    const was = beforeById.get(id);
    const now = afterById.get(id);
    if (!now || Number(now.system_stock) !== Number(qty)) {
      notApplied.push(id);
    }
    rows.push({
      id,
      name: was?.name || now?.name || null,
      unit: was?.unit || now?.unit || null,
      counted: qty,
      system_stock: was?.system_stock ?? null,
      variance: was ? Number((qty - was.system_stock).toFixed(3)) : null,
      applied: Boolean(now) && Number(now.system_stock) === Number(qty),
    });
  }

  if (notApplied.length) {
    return {
      ok: false,
      rows,
      missing: notApplied,
      note: '',
      error:
        `${notApplied.length} of the ${wanted.size} counts did not come back from Petpooja. ` +
        'The count is saved, and the sign-off can be tried again.',
    };
  }

  return {
    ok: true,
    rows,
    missing: [],
    note: `Petpooja’s closing stock for ${dateLabel} was updated with ${rows.length} item(s).`,
    error: null,
  };
}
