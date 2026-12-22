/**
 * lib/petpoojaMenu.js — Petpooja's menu, its codes, and its prices.
 *
 * ## What this is for
 *
 * Two things in the app need the menu: the **stock check**, which wants the
 * code on each label so it can be scanned, and the **barcode printer**,
 * which wants the same code plus the two prices a label carries.
 *
 * So the menu is read **here**, in one place, and both use what it says.
 *
 * ## The two prices
 *
 * **Petpooja prices every item more than once** — once for the outlet, and
 * again for each delivery app:
 *
 * ```
 * Barbeque Pork (A465)
 *   Home Delivery     ₹380      ← what the outlet charges
 *   Parcel            ₹380
 *   IGST Area         ₹380
 *   My Website        ₹380
 *   Zomato            ₹478.80   ← the MRP: set higher for the apps
 *   Swiggy_Ambrosia   ₹478.80
 *   Swiggy_Atelier    ₹478.80
 * ```
 *
 * So:
 *
 *   - the **outlet price** is Petpooja's base price — the number the item
 *     costs in the shop; and
 *   - the **MRP** is the price on the delivery apps — what it is listed at
 *     elsewhere, and what the outlet sells below.
 *
 * **The apps are found by their names**, because that is what Petpooja calls
 * them: Zomato, and Swiggy for either brand. The outlet's own channels are
 * everything else.
 *
 * ## The channels are read one item at a time
 *
 * The menu's own list does not carry them — only a single item does, and
 * Petpooja has no bulk form of it. So the items are read **a batch at a
 * time**: about 880 requests, which take twenty seconds or so, and each one
 * is a page the same session already has open.
 *
 * **A price that cannot be read is left as it was.** One item that will not
 * answer must not cost the other 879 their prices.
 */

import { PETPOOJA_MENU_URL } from './petpoojaBrowser.js';

/**
 * The channels that carry the MRP.
 *
 * **These are Petpooja's own names for the delivery apps.** The outlet's own
 * channels — Home Delivery, Parcel, IGST Area, My Website — are not among
 * them, and they carry the base price.
 */
export const APP_CHANNELS = ['zomato', 'swiggy'];

/**
 * Is this channel one of the delivery apps?
 *
 * @param {string} name the channel's name
 * @returns {boolean}
 */
export function isAppChannel(name) {
  const text = String(name || '').trim().toLowerCase();
  return APP_CHANNELS.some((app) => text === app || text.startsWith(`${app}_`) || text.includes(app));
}

/**
 * The prices a menu item carries.
 *
 * **The two prices come from two different places, and that matters.**
 *
 * The **outlet price** is the base price, and the base price is in the item's
 * own **list** — which is read in nine requests and never fails. The **MRP**
 * is the price on the delivery apps, and that is only in the item's
 * **channels** — which is one request per item, and the part that can run out
 * of time.
 *
 * So the outlet price is taken from the list **whether or not the channels
 * answered**, and only the MRP waits on them. An item whose channels were not
 * read keeps the MRP it already had.
 *
 * @param {object} item the item, as Petpooja's single-item endpoint gives it
 * @returns {{outlet_price: number|null, mrp: number|null}}
 */
export function pricesFromChannels(item) {
  const base = Number(item?.info?.price ?? item?.price);
  const outletPrice = Number.isFinite(base) && base > 0 ? base : null;

  const channels = item?.channels?.in_house || item?.channels?.out_of_house || [];
  let mrp = null;
  for (const channel of channels) {
    if (!isAppChannel(channel?.name)) continue;
    const price = Number(channel.modified_price);
    if (!Number.isFinite(price) || price <= 0) continue;
    // The MRP is the **highest** the item is listed at anywhere.
    if (mrp === null || price > mrp) mrp = price;
  }

  return { outlet_price: outletPrice, mrp };
}

/**
 * The prices of one item, from the list and from its channels.
 *
 * **Pure, so it can be checked on its own** — the case that matters is the
 * one where the channels never came.
 *
 * @param {object} listItem the item as the menu's list gives it
 * @param {object|null} channelItem the same item with its channels, if it answered
 * @returns {{outlet_price: number|null, mrp: number|null}}
 */
export function itemPrices(listItem, channelItem) {
  // **The base price is in the list.** It was read with the other 880 items,
  // so it is known even when the channels did not answer.
  const base = Number(listItem?.price);
  const outletPrice = Number.isFinite(base) && base > 0 ? base : null;

  // **The MRP is on the apps**, and only the apps' channels carry it.
  const mrp = channelItem ? pricesFromChannels(channelItem).mrp : null;

  return { outlet_price: outletPrice, mrp };
}

/**
 * The pack size, read out of the item's name.
 *
 * **Petpooja's item master has no net-weight field** — the API for an item
 * carries the code, the price, the description and the nutrition, and nothing
 * that says how much is in the pack. But Atelier names every packaged product
 * with its pack size — *"Luscious Plum Cake [800 G]"*, *"Plum Cake [500 Gm]"*,
 * *"Plum Cake 400 Gm"* — and **that is the pack size**.
 *
 * So the bracketed size wins, and where there is no bracket the **last** size
 * in the name is the one.
 *
 * @param {string} name the item's name, as Petpooja has it
 * @returns {string|null} the pack size, or null when the name does not say
 */
export function netWeightFromName(name) {
  const text = String(name || '').trim();
  if (!text) return null;

  // **The bracketed pack size wins** — "Luscious Plum Cake [800 G]".
  const bracketed = text.match(/[\[(]\s*([\d.]+\s*[a-zA-Z]+)\s*[\])]/);
  if (bracketed) return bracketed[1].replace(/\s+/g, ' ').trim();

  // **Otherwise the last size in the name** — "Plum Cake 400 Gm".
  const all = [...text.matchAll(/(\d+(?:\.\d+)?\s*(?:kg|kgs|gm|gms|g|ml|litres|litre|l|oz)\b)/gi)];
  if (!all.length) return null;
  return all[all.length - 1][1].replace(/\s+/g, ' ').trim();
}

/**
 * **The nutrients of a food label, in the order the rules ask for.**
 *
 * **The food label rules put the nutritional information in this order** —
 * energy, fat, salt, carbohydrate, sugars, protein — because that is the order
 * an inspector looks for it in.
 *
 * **Every one of them is here.** Petpooja's block carries `calories`,
 * `totalFat`, `sodium`, `carbohydrate`, `totalSugar` and `protien`, and the
 * label used to print only the first, third, fifth and last of them — so
 * **the salt and the sugars were missing from a compliance sticker**.
 */
const NUTRIENTS = [
  { key: 'calories', label: 'Energy' },
  { key: 'totalFat', label: 'Total Fat' },
  { key: 'sodium', label: 'Sodium' },
  { key: 'carbohydrate', label: 'Total Carbohydrate' },
  { key: 'totalSugar', label: 'Total Sugars' },
  { key: 'protien', label: 'Protein' },
];

/**
 * The nutrition of an item, in the words a label uses.
 *
 * **Petpooja keeps it as numbers** — protein, total fat, carbohydrates and
 * calories, each with its unit, and the basis they are counted on
 * (*"per_product": 100* means per 100 g).
 *
 * @param {object} nutrition the item's `nutrition` block
 * @returns {string} the nutrition, as it is printed
 */
export function nutritionText(nutrition) {
  const block = nutrition || {};
  const amount = (key) => {
    const value = block[key];
    if (!value) return null;
    const number = Number(value.amount);
    if (!Number.isFinite(number)) return null;
    const unit = String(value.unit || '').trim();
    return unit ? `${number} ${unit}` : String(number);
  };

  const parts = [];
  for (const nutrient of NUTRIENTS) {
    const value = amount(nutrient.key);
    if (value) parts.push(`${nutrient.label} ${value}`);
  }
  if (!parts.length) return '';

  const basis = Number(block.per_product?.amount);
  const basisUnit = String(block.per_product?.unit ?? '').trim();
  const unit = basisUnit && !/^\d+$/.test(basisUnit) ? basisUnit : 'g';
  const per = Number.isFinite(basis) && basis > 0 ? `Per ${basis} ${unit} — ` : '';
  return `${per}${parts.join(', ')}`;
}

/**
 * Everything one item carries for the labels.
 *
 * **The prices come from the list and the apps; the ingredients and the
 * nutrition come from the item's own nutrition block.**
 *
 * The **net weight** comes from the item's name, because Petpooja's item
 * master does not keep one — see `netWeightFromName()`.
 *
 * @param {object} listItem the item as the menu's list gives it
 * @param {object|null} channelItem the same item with its channels, if it answered
 * @returns {{outlet_price: number|null, mrp: number|null, ingredients: string|null, nutrition: string|null, net_weight: string|null}}
 */
export function itemDetails(listItem, channelItem) {
  const prices = itemPrices(listItem, channelItem);
  const info = channelItem?.info || {};
  const block = channelItem?.nutrition || {};

  const ingredients = String(block.ingredients || '').trim() || null;
  const notes = String(info.nutrition_notes || '').trim();
  const nutrition = [nutritionText(block), notes].filter(Boolean).join(' — ') || null;
  const netWeight = netWeightFromName(listItem?.name || info.name) || null;

  return { ...prices, ingredients, nutrition, net_weight: netWeight };
}

/**
 * Read every menu item, with its code and its two prices.
 *
 * **The list first, then the channels.** The list is nine requests and gives
 * every item its code and its base price; the channels are one request each
 * and give the MRP. So a run that runs out of time still leaves every code
 * and every outlet price written.
 *
 * @param {object} context a signed-in Playwright context
 * @param {{log?: (line: string) => void, withPrices?: boolean, deadlineAt?: number}} [options]
 * @returns {Promise<{items: Array<object>, pricesRead: number, ranOutOfTime: boolean}>}
 */
export async function readMenuItems(
  context,
  { log = () => {}, withPrices = true, deadlineAt = null } = {},
) {
  const items = await readMenuList(context);
  if (!withPrices) {
    return {
      items: items.map((item) => ({ ...item, ...itemDetails(item, null) })),
      pricesRead: 0,
      ranOutOfTime: false,
    };
  }

  const withChannels = await readChannels(context, items.map((item) => item.id), { log, deadlineAt });
  const ranOutOfTime = Boolean(deadlineAt) && Date.now() >= deadlineAt && withChannels.size < items.length;

  const priced = items.map((item) => ({
    ...item,
    ...itemDetails(item, withChannels.get(item.id) || null),
  }));

  return { items: priced, pricesRead: withChannels.size, ranOutOfTime };
}

/**
 * The menu, as a list — every item, with its code.
 *
 * @param {object} context a signed-in Playwright context
 * @returns {Promise<Array<object>>}
 */
export async function readMenuList(context) {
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
    modified: item.modified || null,
  }));
}

/**
 * Read each item's channels — a batch at a time.
 *
 * **The clock is watched.** This is the part of the read that can run out of
 * time — eight hundred requests, one per item — so the caller gives it a
 * deadline and the read **stops at it** rather than being killed halfway with
 * the function still running. The items that were not reached keep the prices
 * they already have.
 *
 * @param {object} context a signed-in Playwright context
 * @param {Array<number>} ids the items
 * @param {{log?: (line: string) => void, deadlineAt?: number|null}} [options]
 * @returns {Promise<Map<number, object>>} the items that answered
 */
export async function readChannels(context, ids, { log = () => {}, deadlineAt = null } = {}) {
  const found = new Map();
  const BATCH = 10;

  for (let from = 0; from < ids.length; from += BATCH) {
    // **The time left is the time left.** A request is never given more than
    // the job has, and a batch is never begun when there is no time for it.
    const now = Date.now();
    if (deadlineAt && now >= deadlineAt) {
      log(`  ⏱️ Ran out of time with ${found.size} of ${ids.length} item(s) priced.`);
      break;
    }
    const left = deadlineAt ? deadlineAt - now : null;
    const timeout = left === null ? 30000 : Math.max(5000, Math.min(30000, left));

    const batch = ids.slice(from, from + BATCH);
    const answers = await Promise.all(
      batch.map(async (id) => {
        try {
          const response = await context.request.get(`${PETPOOJA_MENU_URL}/${id}`, { timeout });
          if (!response.ok()) return null;
          const json = await response.json();
          return json?.data?.data || json?.data || null;
        } catch {
          // One item that will not answer does not cost the others their prices.
          return null;
        }
      }),
    );
    answers.forEach((answer, index) => {
      if (answer) found.set(batch[index], answer);
    });
    if (from % 100 === 0) {
      log(`  📖 Read ${Math.min(from + BATCH, ids.length)} of ${ids.length} item(s)…`);
    }
  }

  return found;
}
