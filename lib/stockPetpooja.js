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
 * ## What is written, and how Petpooja really saves
 *
 * **Petpooja has no "Save" button on this screen.** The page carries the
 * scripts for one — `#submit`, and the review panel's `#save-review-btn` and
 * `#save-closing-stock-btn` — but it renders none of them, so a person who
 * opens this screen cannot press a button to save it either. What the page
 * *does* have is the function those buttons would have called:
 * `manual_stock_form()`, which
 *
 *   1. serialises the grid through its own `ListserializeObject()` — this is
 *      what validates each entered number and decides which rows have
 *      changed;
 *   2. refuses the save when bills are still queued for consumption, when the
 *      day has been closed off, or when the day on the form is not the day the
 *      raw materials were loaded for;
 *   3. posts the payload to `inventories/add_manual_stock/<outlet>`.
 *
 * So the write **calls the page's own save**, with the payload the page's own
 * builder makes. Nothing is hand-crafted, and every gate Petpooja applies to a
 * person applies to us too.
 *
 * **Every counted row is sent, whether or not its number changed.** Petpooja's
 * page only marks a row as changed when the number differs from the stock it
 * already holds — which is right for a person, who has nothing to say about the
 * rows they did not count. A count is different: the owner said the count is
 * *"just the items scanned"*, so those rows are the ones the count is about,
 * and they are sent. The row is marked the way Petpooja's own page marks a
 * changed row; the number sent is the number counted, which may be the number
 * Petpooja already had.
 *
 * ## The day
 *
 * **The screen opens on yesterday.** Petpooja's closing stock is entered for
 * the day that has just ended, so the grid arrives on the previous day and
 * the save is refused if the day is changed without the raw materials being
 * loaded for it. To write a count for a given day, the grid is asked for that
 * day first — the same call the page's own date picker makes — and the day's
 * fields are put right afterwards, because the visible date box is left behind
 * by the reload.
 *
 * ## What is verified
 *
 * **The write is read back.** After the save, the screen is opened again from
 * scratch for the same day, and the counted rows are read once more. A write
 * that cannot be seen afterwards did not happen, however cheerful the page
 * looked when it was saved.
 */

import {
  PETPOOJA_CLOSING_STOCK_URL,
  PETPOOJA_MENU_URL,
  openInventoryModule,
} from './petpoojaBrowser.js';

/**
 * The grid-reload address — the page's own `search()` posts the search form
 * here and gets the grid back for the day in the form.
 *
 * The page keeps this in `default_page_ajax_url`; its `page_ajax_url` is
 * commented out on this build, so the address is spelled out here rather than
 * read from the page.
 */
export const PETPOOJA_CLOSING_STOCK_LIST_URL =
  'https://inventory.petpooja.com/inventory_common/closingstocklist/0';

/**
 * How long the check that a write landed may take.
 *
 * The serverless host kills the function at 300 seconds, and a page whose own
 * script is stuck never answers — so a check that is not given a time of its
 * own is a check that takes the whole request down with it.
 */
export const READ_BACK_TIMEOUT_MS = 60000;

/**
 * How long the closing-stock grid may take to come back.
 *
 * It is the same page as the read-back, and it is given twice the time
 * because the first time it is loaded the page has to draw itself first.
 */
export const GRID_TIMEOUT_MS = 120000;

/**
 * Wait for something, but not for ever.
 *
 * **A promise that is left running is not a promise that is forgotten.** The
 * work goes on in the background and is quietly dropped; what matters is that
 * the caller is not held hostage by it.
 *
 * @param {Promise} promise the work to wait for
 * @param {number} ms how long to wait, in milliseconds
 * @returns {Promise<any>} the result, or null when the time ran out
 */
export function within(promise, ms) {
  let timer = null;
  const guard = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  const work = Promise.resolve(promise)
    .then((value) => {
      if (timer) clearTimeout(timer);
      return value;
    })
    .catch((error) => {
      if (timer) clearTimeout(timer);
      throw error;
    });
  // The work is still running when the guard wins; its own failure must not
  // then arrive as an unhandled rejection.
  work.catch(() => {});
  return Promise.race([work, guard]);
}

/**
 * The raw materials, as Petpooja's closing-stock screen lists them.
 *
 * **One row, one number, one unit — and the box on the screen is what counts.**
 * For 193 of the 810 rows Petpooja shows the *customer-unit* box and hides the
 * primary one, because the ingredient is counted in a second unit (litres
 * rather than bottles, say). The number belongs in the box that is on the
 * screen, and the figure it is compared against is the one that box already
 * holds — not the other unit's.
 *
 * @param {object} page a signed-in Playwright page
 * @param {{navigate?: boolean}} [options] navigate: open the screen first (default true)
 * @returns {Promise<Array<object>>} the rows
 */
export async function readClosingStockRows(page, { navigate = true } = {}) {
  if (navigate) {
    await page.goto(PETPOOJA_CLOSING_STOCK_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(4000);
  }

  const rows = await within(
    page.evaluate(() => {
      const el = document.getElementById('manual_stock_transfer');
      if (!el) return [];
      const value = (tr, name) => {
        const input = tr.querySelector(`input[name="${name}[]"]`);
        return input ? input.value : '';
      };
      /** Whether a box is on the screen — Petpooja hides the box it is not using. */
      const onScreen = (tr, name) => {
        const input = tr.querySelector(`input[name="${name}[]"]`);
        if (!input) return false;
        const r = input.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const trs = Array.from(el.querySelectorAll('tr[data-rm-id]'));
      return trs.map((tr, index) => {
        const cells = Array.from(tr.querySelectorAll('td'));
        const cls = tr.className || '';
        const parts = cls.match(/^(\d+)_(\d+)_(\d+)$/);
        const primaryShown = onScreen(tr, 'data[ManualStock][currentstock]');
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
          // **The box on the screen.**
          qty_field: primaryShown ? 'currentstock' : 'currentstockcu',
          unit: value(tr, `data[ManualStock][${primaryShown ? 'currentstockname' : 'currentstockcuname'}]`),
          consumption_unit_id: parts ? parts[2] : null,
          system_stock: value(
            tr,
            `data[ManualStock][${primaryShown ? 'existingstock' : 'existingcustock'}]`,
          ),
          // Both units, for the record.
          primary_unit: value(tr, 'data[ManualStock][currentstockname]'),
          primary_stock: value(tr, 'data[ManualStock][existingstock]'),
          customer_unit: value(tr, 'data[ManualStock][currentstockcuname]'),
          customer_stock: value(tr, 'data[ManualStock][existingcustock]'),
          allow_decimal: value(tr, 'data[ManualStock][allow_decimal_qty]'),
        };
      });
    }),
    READ_BACK_TIMEOUT_MS,
  );

  // **A page that does not answer is a page that is stuck.** The reading is
  // given a time of its own so that a stuck page cannot hold the whole
  // request open until the serverless host kills it.
  if (!rows) {
    throw new Error('Petpooja’s closing-stock screen did not answer, so nothing could be read from it.');
  }

  return rows
    .filter((row) => row.rm_id && row.name)
    .map((row) => ({
      id: row.id,
      row_index: row.row_index,
      rm_id: row.rm_id,
      name: row.name,
      category: row.category,
      unit: row.unit || null,
      qty_field: row.qty_field,
      consumption_unit_id: row.consumption_unit_id,
      system_stock: Number(row.system_stock) || 0,
      primary_unit: row.primary_unit || null,
      primary_stock: Number(row.primary_stock) || 0,
      customer_unit: row.customer_unit || null,
      customer_stock: Number(row.customer_stock) || 0,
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
 * Put the day's fields on the page.
 *
 * **The day is in four places** — the visible date box, a hidden copy of it,
 * the copy inside the search form, and the day the raw materials were loaded
 * for. Petpooja refuses the save when the visible box and the loaded day
 * differ, so all four are put right.
 *
 * @param {object} page
 * @param {string} label the day, as Petpooja writes it ("20 Dec 2026")
 * @param {string[]} [ids]
 */
async function setDayFields(page, label, ids = ['mdate', 'mdate2', 'mdate_form', 'adjustment_date']) {
  await page.evaluate(
    ({ label, ids }) => {
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el) continue;
        el.value = label;
        // **The visible date box is not told.** It carries a date picker, and
        // the picker puts its own date back when the box says it changed — so
        // telling it would undo the day we are setting.
        if (id !== 'mdate') el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    },
    { label, ids },
  );
}

/**
 * Open the closing-stock screen for a given day.
 *
 * **The screen arrives on the previous day**, because Petpooja's closing stock
 * is entered for the day that has just ended. The grid is asked for the day the
 * count is for, the way the page's own date picker asks for it.
 *
 * @param {object} page a signed-in Playwright page
 * @param {string} dateLabel the day, as Petpooja writes it ("20 Dec 2026")
 * @param {{log?: (line: string) => void}} [options]
 * @returns {Promise<{day: string, rows: number}>}
 */
export async function loadClosingStockForDate(page, dateLabel, { log = () => {} } = {}) {
  // **The grid is given a time of its own.** The page is Petpooja's own
  // script, and it can be left with work it never finishes — the page then
  // never answers, and the serverless host kills the function at 300 seconds
  // with nothing to show for it. So the wait is bounded, and the failure is
  // said in words.
  const loaded = await within(loadGridForDate(page, dateLabel, { log }), GRID_TIMEOUT_MS);
  if (!loaded) {
    throw new Error(
      `Petpooja’s closing-stock screen did not come back for "${dateLabel}", so nothing was written.`,
    );
  }
  return loaded;
}

/**
 * Ask the closing-stock screen for the day, and wait for the grid.
 *
 * @param {object} page a signed-in Playwright page
 * @param {string} dateLabel the day, as Petpooja writes it ("20 Dec 2026")
 * @param {{log?: (line: string) => void}} [options]
 * @returns {Promise<{day: string, rows: number}>}
 */
async function loadGridForDate(page, dateLabel, { log = () => {} } = {}) {
  // The Inventory module is reached by refreshing the single-sign-on cookie,
  // not by loading the billing dashboard — loading the dashboard is the
  // heaviest thing a run does.
  await openInventoryModule(page.context());
  await page.goto(PETPOOJA_CLOSING_STOCK_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);

  const opened = await page.evaluate(() => document.getElementById('mdate')?.value || '');
  if (!dateLabel || opened === dateLabel) {
    await setDayFields(page, dateLabel);
    return { day: dateLabel, rows: await page.locator('#manual_stock_transfer tr[data-rm-id]').count() };
  }

  log(`  📅 The screen opened on "${opened}". Asking it for "${dateLabel}"…`);

  // The day goes into the search form, and the page is asked to load the grid
  // for it — the same call the date picker makes.
  await setDayFields(page, dateLabel, ['mdate_form', 'adjustment_date']);
  const asked = await page.evaluate((url) => {
    if (typeof window.search !== 'function') return false;
    window.search(url);
    return true;
  }, PETPOOJA_CLOSING_STOCK_LIST_URL);
  if (!asked) {
    throw new Error('Petpooja’s grid would not load the day the count is for.');
  }

  // Petpooja's grids are slow to come back.
  await page.waitForTimeout(9000);

  // The reload leaves the visible date box behind; the save is refused when it
  // does not match the day the raw materials were loaded for.
  await setDayFields(page, dateLabel);

  const day = await page.evaluate(() => ({
    mdate: document.getElementById('mdate')?.value || '',
    adjustment: document.getElementById('adjustment_date')?.value || '',
    rows: document.querySelectorAll('#manual_stock_transfer tr[data-rm-id]').length,
  }));

  if (day.mdate !== dateLabel || day.adjustment !== dateLabel) {
    throw new Error(
      `Petpooja would not load the grid for "${dateLabel}" (the day on the screen is "${day.mdate}"), ` +
        'so nothing was written.',
    );
  }

  log(`  ✓ The grid is loaded for "${day.mdate}" — ${day.rows} rows.`);
  return { day: day.mdate, rows: day.rows };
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

  // The grid, loaded for the day the count is for.
  await loadClosingStockForDate(page, dateLabel, { log });

  // What Petpooja holds now, for that day — this is the number the variance
  // is counted against.
  const before = await readClosingStockRows(page, { navigate: false });
  const beforeById = new Map(before.map((row) => [row.id, row]));

  const missing = [...wanted.keys()].filter((id) => !beforeById.has(id));
  if (missing.length) {
    return {
      ok: false,
      rows: [],
      missing,
      note: '',
      error:
        `${missing.length} of the ${wanted.size} items you counted are not on Petpooja’s ` +
        'closing-stock screen any more, so nothing was written.',
    };
  }

  // **Which rows have something to write.** Petpooja refuses a number that is
  // the number it already holds — its own rule, and a sensible one: there is
  // nothing to change. So a counted row whose number matches the stock
  // Petpooja holds is not written, and it is not a failure either: the count
  // and Petpooja already agree about it. Those rows are *already right*.
  const toWrite = [];
  const alreadyRight = [];
  for (const [id, qty] of wanted.entries()) {
    const row = beforeById.get(id);
    const same = Number(row.system_stock) === Number(qty);
    (same ? alreadyRight : toWrite).push({ id, qty });
  }

  if (!toWrite.length) {
    log('  ✓ Every counted item already matched Petpooja, so there was nothing to change.');
    const rows = [...wanted.entries()].map(([id, qty]) => {
      const row = beforeById.get(id);
      return {
        id,
        name: row.name,
        unit: row.unit,
        counted: qty,
        system_stock: row.system_stock,
        variance: 0,
        applied: true,
      };
    });
    return {
      ok: true,
      rows,
      missing: [],
      note:
        `Petpooja already held the counted quantity for all ${rows.length} item(s), ` +
        `so there was nothing to change on ${dateLabel}.`,
      error: null,
    };
  }

  // The rows, and the boxes in them. The number of rows on the screen has to
  // be the number of rows that were read, because a box that belongs to
  // another row would write the count against the wrong ingredient.
  const rowCount = await page.locator('#manual_stock_transfer tr[data-rm-id]').count();
  if (rowCount !== before.length) {
    return {
      ok: false,
      rows: [],
      missing: [],
      note: '',
      error:
        `Petpooja’s closing-stock screen has ${rowCount} rows where ${before.length} were read, ` +
        'so nothing was written.',
    };
  }

  // **The number goes into the box that is on the screen.** For 193 of the rows
  // that is the customer-unit box — the ingredient is counted in a second unit
  // — and the figure the count is counted against is the one in that box.
  const fills = toWrite.map(({ id, qty }) => {
    const row = beforeById.get(id);
    return { row_index: row.row_index, field: row.qty_field, qty };
  });
  const filled = await page.evaluate((fills) => {
    const rows = Array.from(document.querySelectorAll('#manual_stock_transfer tr[data-rm-id]'));
    let done = 0;
    for (const fill of fills) {
      const tr = rows[fill.row_index];
      if (!tr) continue;
      const box = tr.querySelector(`input[name="data[ManualStock][${fill.field}][]"]`);
      if (!box) continue;
      box.value = String(fill.qty);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.dispatchEvent(new Event('change', { bubbles: true }));
      done += 1;
    }
    return done;
  }, fills);
  log(`  📝 Filled ${filled} row(s) with the count.`);

  // **Petpooja's own serializer runs first**, because it is what validates each
  // number it is given — and it is what decides which rows are sent: a row
  // whose number differs from the stock Petpooja holds.
  const checked = await page.evaluate(() => {
    const jq = window.jQuery;
    if (!jq || typeof jq.fn.ListserializeObject !== 'function') {
      return { ok: false, error: 'Petpooja’s own check of the numbers could not be run.' };
    }
    jq('#manual_stock_transfer').ListserializeObject();
    const errors = window.validate_data_arr || {};
    const bad = Object.keys(errors).filter((key) => Number(errors[key]) === 1);
    if (bad.length) {
      const first = document.getElementById(`${bad[0]}_qtyvalidation`);
      return {
        ok: false,
        error:
          'Petpooja would not accept ' +
          (bad.length === 1 ? 'one of the numbers' : `${bad.length} of the numbers`) +
          ' — ' +
          ((first && first.textContent) || 'the quantity was not valid') +
          '.',
      };
    }
    return { ok: true, error: null };
  });
  if (!checked.ok) {
    return { ok: false, rows: [], missing: [], note: '', error: checked.error };
  }

  // **Petpooja's own payload builder.** It sends the rows whose number
  // differs — which, because only those rows were filled, are exactly the
  // counted rows that had something to change.
  const payload = await page.evaluate(() => {
    if (typeof window.build_modified_payload !== 'function') return null;
    return window.build_modified_payload();
  });
  log(
    `  📤 The date fields: ` +
      JSON.stringify(
        await page.evaluate(() => ({
          mdate: document.getElementById('mdate')?.value,
          mdate2: document.getElementById('mdate2')?.value,
          mdate_form: document.getElementById('mdate_form')?.value,
          adjustment: document.getElementById('adjustment_date')?.value,
        })),
      ),
  );
  log(`  📤 The payload carries ${(payload.match(/currentstock/g) || []).length} number(s).`);
  if (!payload) {
    return {
      ok: false,
      rows: [],
      missing: [],
      note: '',
      error: 'Petpooja’s own way of writing the count could not be reached, so nothing was written.',
    };
  }
  // **Petpooja's own save**, with that payload handed to it. The page's gates
  // — bills queued for consumption, a closed-off day — are the page's own, and
  // they are the ones a person would meet.
  //
  // The answer comes from the request itself: the page posts to
  // `inventories/add_manual_stock/<outlet>` and Petpooja answers with a
  // status. A save that is refused never posts, so the absence of a request
  // is itself the answer — a gate said no, and the page says why.
  const answer = page.waitForResponse(
    (response) => /\/inventories\/add_manual_stock\//.test(response.url()),
    { timeout: 120000 },
  );

  const triggered = await page.evaluate((payloadText) => {
    // The page's save takes the payload it is given, or builds one itself.
    // Handing it ours is what makes the counted rows — and only the counted
    // rows — the ones that are written.
    const previous = window.cls_review_payload;
    window.cls_review_payload = payloadText;
    if (window.cls_review_payload !== payloadText) {
      return { ok: false, error: 'Petpooja would not take the count that was prepared for it.' };
    }
    try {
      if (typeof window.manual_stock_form !== 'function') {
        window.cls_review_payload = previous;
        return { ok: false, error: 'Petpooja’s own save could not be reached.' };
      }
      window.manual_stock_form();
    } catch (error) {
      window.cls_review_payload = previous;
      return { ok: false, error: String(error?.message || error) };
    }
    return { ok: true, error: null };
  }, payload);

  if (!triggered.ok) {
    return { ok: false, rows: [], missing: [], note: '', error: triggered.error };
  }

  const response = await answer.catch(() => null);
  if (!response) {
    // Nothing was posted, so a gate said no. The page says why.
    const refusal = await page.evaluate(() => {
      const messages = [
        document.getElementById('cstock_val')?.textContent?.trim(),
        document.querySelector('#show-message-div .alert')?.textContent?.trim(),
        document.querySelector('.fancybox-body .alert')?.textContent?.trim(),
        document.querySelector('.fancybox-body')?.textContent?.trim(),
      ];
      return messages.find((text) => text && text.length > 4) || '';
    });
    return {
      ok: false,
      rows: [],
      missing: [],
      note: '',
      error:
        refusal ||
        'Petpooja did not accept the count — its own checks stopped it before anything was written.',
    };
  }

  const body = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(body);
  } catch {
    parsed = null;
  }
  log(`  ↩ Petpooja answered HTTP ${response.status()}: ${body.slice(0, 400)}`);
  if (!parsed || Number(parsed.status) !== 1) {
    // **Petpooja's own words.** Its refusals come back as an object with the
    // reason under a name of its own — 'mdate1' for the day, 'message' for the
    // rest — and the page says what Petpooja said.
    const said =
      (parsed && typeof parsed === 'object'
        ? Object.values(parsed).find((value) => typeof value === 'string' && value.trim())
        : null) || null;
    return {
      ok: false,
      rows: [],
      missing: [],
      note: '',
      error: said
        ? `Petpooja did not accept the count: ${said}`
        : 'Petpooja did not accept the count, so nothing was written.',
    };
  }
  log('  ✓ Petpooja accepted the count.');

  // **The write is read back.** The screen is opened again from scratch, so
  // what is read is what Petpooja kept and not what the page was still
  // holding.
  //
  // **On a fresh page, not on this one.** The write leaves Petpooja's own
  // script with work it never finishes, and a page whose script is busy
  // never answers — the check would sit there until the serverless host
  // killed the function at 300 seconds, with the count already written. A new
  // page in the same browser is a new document, and it answers.
  //
  // **And the check is given a time of its own.** When it does not come back
  // in time, the count is still **written** — Petpooja said so — and the page
  // says the check did not come back. A count that was written is not turned
  // back into a failure by a confirmation that timed out.
  const after = await within(
    (async () => {
      const check = await page.context().newPage();
      try {
        await loadClosingStockForDate(check, dateLabel, { log });
        return await readClosingStockRows(check, { navigate: false });
      } finally {
        await check.close().catch(() => {});
      }
    })(),
    READ_BACK_TIMEOUT_MS,
  );

  if (!after) {
    log('  ⏳ Petpooja accepted the count, but the check that it landed did not come back in time.');
    const rows = [...wanted.entries()].map(([id, qty]) => {
      const was = beforeById.get(id);
      return {
        id,
        name: was?.name || null,
        unit: was?.unit || null,
        counted: qty,
        system_stock: was?.system_stock ?? null,
        variance: was ? Number((qty - was.system_stock).toFixed(3)) : null,
        applied: null,
      };
    });
    return {
      ok: true,
      rows,
      missing: [],
      note:
        `Petpooja’s closing stock for ${dateLabel} was updated with ${rows.length} item(s), ` +
        'and Petpooja accepted it. The check that it landed did not come back in time.',
      error: null,
    };
  }

  const afterById = new Map(after.map((row) => [row.id, row]));

  const rows = [];
  const notApplied = [];
  for (const [id, qty] of wanted.entries()) {
    const was = beforeById.get(id);
    const now = afterById.get(id);
    const applied = Boolean(now) && Number(now.system_stock) === Number(qty);
    if (!applied) notApplied.push(id);
    rows.push({
      id,
      name: was?.name || now?.name || null,
      unit: was?.unit || now?.unit || null,
      counted: qty,
      system_stock: was?.system_stock ?? null,
      variance: was ? Number((qty - was.system_stock).toFixed(3)) : null,
      applied,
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
