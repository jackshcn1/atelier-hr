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
 * The two prices of one item, from the list and from its channels.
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
      items: items.map((item) => ({ ...item, ...itemPrices(item, null) })),
      pricesRead: 0,
      ranOutOfTime: false,
    };
  }

  const withChannels = await readChannels(context, items.map((item) => item.id), { log, deadlineAt });
  const ranOutOfTime = Boolean(deadlineAt) && Date.now() >= deadlineAt && withChannels.size < items.length;

  const priced = items.map((item) => ({
    ...item,
    ...itemPrices(item, withChannels.get(item.id) || null),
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
