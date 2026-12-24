/**
 * lib/petpoojaConsumption.js — reading Petpooja's Orderwise Consumption report.
 *
 * ## What the report is
 *
 * Petpooja's *Orderwise Consumption Report* is the one screen that says, for
 * every order of the day, **what was sold and what it was made from**. It is
 * the receipt of the kitchen:
 *
 *   - the menu item that was sold, how many, and for how much
 *   - the raw material it consumed, how much of it, and what that cost
 *
 * **It is the recipe, already written down.** There is no need for us to ask
 * the kitchen how much chicken goes into a burger — Petpooja already knows,
 * because it is the one taking the stock down every night.
 *
 * ## Why it is read through its own endpoint
 *
 * The page draws the report by posting its filter to
 * `inventory_reports/consumptionreport/` and putting the answer into the
 * page. **The answer is the report**, so the browser is only needed to get a
 * session; the window itself is asked for directly:
 *
 *   data[ConsumedItemDetail][search_date]   the first day
 *   data[ConsumedItemDetail][to_date]        the last day
 *   data[restaurant_id]                      the outlet
 *
 * The dates are written the way Petpooja writes them on the page — "24 Dec
 * 2026" — not as ISO dates. A window of a month is one request; a window of
 * ten months is ten.
 *
 * ## What comes back
 *
 * HTML, one card per order, and inside each card two tables: the items that
 * were sold, and the raw materials they consumed. The two are tied together
 * by the item's id, which appears in the sold-item row and again on the raw
 * material table's body.
 *
 * **The date is not in the answer.** Each card says which order it is, and
 * our own ledger says what day each order was on — so the days come from
 * `customer_orders`, joined on the order number.
 */

export const PETPOOJA_CONSUMPTION_URL =
  'https://inventory.petpooja.com/inventory_reports/consumptionreport/';

export const PETPOOJA_RESTAURANT_ID = '428501';

/**
 * The days of a window, the way Petpooja writes them on its own page.
 *
 * @param {Date|string} day
 * @returns {string} e.g. "24 Dec 2026"
 */
export function consumptionDateLabel(day) {
  const d = day instanceof Date ? day : new Date(String(day));
  if (Number.isNaN(d.getTime())) return '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d.getUTCDate()).padStart(2, '0')} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * The form the endpoint wants.
 *
 * @param {{from: Date|string, to: Date|string, restaurantId?: string}} window
 * @returns {Record<string, string>}
 */
export function consumptionForm({ from, to, restaurantId = PETPOOJA_RESTAURANT_ID }) {
  return {
    'data[ConsumedItemDetail][invoice_id]': '',
    'data[ConsumedItemDetail][rm_name]': '',
    'data[ConsumedItemDetail][search_date]': consumptionDateLabel(from),
    'data[ConsumedItemDetail][to_date]': consumptionDateLabel(to),
    'data[ConsumedItemDetail][order_type]': '',
    'data[restaurant_id]': String(restaurantId),
  };
}

// ---------------------------------------------------------------------------
// The reading
// ---------------------------------------------------------------------------

const stripTags = (html) =>
  String(html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#8377;/g, '₹')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

const cellTexts = (rowHtml) =>
  [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => stripTags(m[1]));

const headTexts = (tableHtml) =>
  [...tableHtml.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => stripTags(m[1]));

const bodyRows = (tableHtml) => {
  const body = (tableHtml.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/) || [])[1] || '';
  return [...body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => cellTexts(m[1]));
};

const toNumber = (value) => {
  const n = Number(String(value ?? '').replace(/,/g, '').replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/**
 * "6.000 NOS" → `{ qty: 6, unit: 'NOS' }`
 *
 * The unit is part of the same cell, and it is the unit the stock is counted
 * in — so it must not be thrown away. A raw material consumed in grams and
 * one consumed in kilos are different quantities of different things.
 *
 * @param {string} cell
 * @returns {{qty: number|null, unit: string}}
 */
export function splitQuantity(cell) {
  const text = String(cell ?? '').trim();
  const match = /^([\d.,\-]+)\s*(.*)$/.exec(text);
  if (!match) return { qty: null, unit: '' };
  return { qty: toNumber(match[1]), unit: match[2].trim() };
}

/**
 * Read the report.
 *
 * @param {string} html
 * @returns {{orders: Array<object>, items: Array<object>, materials: Array<object>}}
 */
export function parseConsumptionHtml(html) {
  const text = String(html ?? '');
  const orders = [];
  const items = [];
  const materials = [];

  // One card per order.
  const cards = text.split(/<div class="card ps-border ng-rounded-10 mx-3 mb-3 orders_card"/).slice(1);

  for (const card of cards) {
    const orderNo = (/Order No\s*-\s*<span[^>]*>\s*(\d+)/.exec(card) || [])[1] || '';
    const tip = (/title="Order Type\s*=\s*([^"]*?),Payment Type=\s*([^"]*)"/.exec(card) || []);
    const orderType = (tip[1] || '').trim();
    const paymentType = (tip[2] || '').trim();
    if (!orderNo) continue;

    const tables = [...card.matchAll(/<table[\s\S]*?<\/table>/g)].map((m) => m[0]);
    const orderItems = [];
    const orderMaterials = [];

    for (const table of tables) {
      const heads = headTexts(table).join(' ').toLowerCase();
      const rows = bodyRows(table);
      if (heads.includes('item name')) {
        for (const row of rows) {
          if (row.length < 2) continue;
          const itemId = (/load_rm\('(\d+)'\)/.exec(table) || [])[1] || '';
          const qty = toNumber(row[1]);
          const price = toNumber(row[2]);
          if (!row[0]) continue;
          orderItems.push({
            order_no: orderNo,
            order_type: orderType,
            payment_type: paymentType,
            item_name: row[0],
            item_id: itemId,
            item_qty: qty ?? 0,
            item_price: price ?? 0,
          });
        }
      } else if (heads.includes('raw material')) {
        for (const row of rows) {
          if (row.length < 2) continue;
          const { qty, unit } = splitQuantity(row[1]);
          if (!row[0]) continue;
          orderMaterials.push({
            order_no: orderNo,
            order_type: orderType,
            payment_type: paymentType,
            raw_material: row[0],
            rm_qty: qty ?? 0,
            rm_unit: unit,
            rm_amount: toNumber(row[2]) ?? 0,
          });
        }
      }
    }

    orders.push({
      order_no: orderNo,
      order_type: orderType,
      payment_type: paymentType,
      item_count: orderItems.length,
      material_count: orderMaterials.length,
    });
    items.push(...orderItems);
    materials.push(...orderMaterials);
  }

  return { orders, items, materials };
}

/**
 * The consumption of each raw material on each day.
 *
 * **The report is order-wise and this is the daily roll-up** — the quantity of
 * each material the outlet consumed on each day, which is the number a
 * re-order is worked out from.
 *
 * @param {Array<object>} materials rows from `parseConsumptionHtml`
 * @param {Record<string, string>} orderDays order number → 'YYYY-MM-DD'
 * @returns {Array<{day: string, raw_material: string, rm_unit: string, rm_qty: number, rm_amount: number}>}
 */
export function dailyMaterialConsumption(materials, orderDays = {}) {
  const byDay = new Map();
  for (const row of materials || []) {
    const day = orderDays[row.order_no];
    if (!day) continue;
    const key = `${day}::${row.raw_material}::${row.rm_unit}`;
    const found = byDay.get(key);
    if (found) {
      found.rm_qty += Number(row.rm_qty || 0);
      found.rm_amount += Number(row.rm_amount || 0);
      found.orders += 1;
    } else {
      byDay.set(key, {
        day,
        raw_material: row.raw_material,
        rm_unit: row.rm_unit,
        rm_qty: Number(row.rm_qty || 0),
        rm_amount: Number(row.rm_amount || 0),
        orders: 1,
      });
    }
  }
  return [...byDay.values()];
}

/**
 * The items sold on each day.
 *
 * @param {Array<object>} items rows from `parseConsumptionHtml`
 * @param {Record<string, string>} orderDays order number → 'YYYY-MM-DD'
 * @returns {Array<object>}
 */
export function dailyItemSales(items, orderDays = {}) {
  const byDay = new Map();
  for (const row of items || []) {
    const day = orderDays[row.order_no];
    if (!day) continue;
    const key = `${day}::${row.item_name}`;
    const found = byDay.get(key);
    if (found) {
      found.item_qty += Number(row.item_qty || 0);
      found.item_value += Number(row.item_price || 0);
      found.orders += 1;
    } else {
      byDay.set(key, {
        day,
        item_name: row.item_name,
        item_qty: Number(row.item_qty || 0),
        item_value: Number(row.item_price || 0),
        orders: 1,
      });
    }
  }
  return [...byDay.values()];
}
