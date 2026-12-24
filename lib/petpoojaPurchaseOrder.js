/**
 * lib/petpoojaPurchaseOrder.js — putting a purchase order into Petpooja.
 *
 * ## The screen we are talking to
 *
 * Petpooja's purchase order is one screen and two addresses:
 *
 *   GET  inventories/purchase_order/<outlet>/add/     the form
 *   POST inventories/purchase_order/<outlet>/yes/      the save
 *
 * **The form carries its own dictionary.** Every raw material on the form
 * arrives with the unit it is bought in, its HSN code, its SAP code, its tax
 * array and its conversion — as hidden fields holding JSON keyed by the raw
 * material's id. So the one request that opens the form also tells us how to
 * write a line for every one of the things we buy.
 *
 * ## Why the order is written as a draft first
 *
 * **Petpooja's own "Save as draft" button posts to the same address with
 * `submit_type=draft`.** That is what we use: the order is written, it is
 * visible in Petpooja's own purchase order list, and nothing is committed and
 * nobody is notified until the counter head opens it there and submits it.
 *
 * The alternative — posting without the draft flag — creates a live order in
 * the owner's books from a button in our app, and there is no undo for that.
 *
 * ## What this module does NOT do
 *
 * **It does not decide anything.** It writes what it is given. The suggestion
 * is worked out in `lib/reorder.js`, the approval is a person's, and the
 * numbers that go into the order are the numbers the page showed.
 */

import { PETPOOJA_RESTAURANT_ID } from './petpoojaConsumption.js';

/** Where a purchase order lives. */
export const PETPOOJA_PURCHASE_ORDER_URL = 'https://inventory.petpooja.com/inventories/purchase_order/';

/**
 * The form for a new purchase order.
 *
 * @param {string} [restaurantId]
 * @returns {string}
 */
export function purchaseOrderFormUrl(restaurantId = PETPOOJA_RESTAURANT_ID) {
  return `${PETPOOJA_PURCHASE_ORDER_URL}${restaurantId}/add/`;
}

/**
 * Where the order is saved.
 *
 * @param {string} [restaurantId]
 * @param {string} [id] the order being changed — empty for a new one
 * @returns {string}
 */
export function purchaseOrderSaveUrl(restaurantId = PETPOOJA_RESTAURANT_ID, id = '') {
  return `${PETPOOJA_PURCHASE_ORDER_URL}${restaurantId}/yes/${id}`;
}

/**
 * A hidden field's value.
 *
 * @param {string} html
 * @param {string} name
 * @returns {string}
 */
function hiddenValue(html, name) {
  const tag = new RegExp(`<(?:input|textarea)[^>]*name="${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`).exec(html);
  if (!tag) return '';
  const value = /value="([^"]*)"/.exec(tag[0]);
  if (!value) return '';
  return value[1]
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/**
 * A hidden field's value, read as JSON.
 *
 * @param {string} html
 * @param {string} name
 * @returns {object}
 */
function hiddenJson(html, name) {
  const raw = hiddenValue(html, name);
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/**
 * Everything the form knows.
 *
 * **The dictionaries are keyed by the raw material's id** — the same id we
 * hold in our own stock list — so a pack we know is in Petpooja can be
 * written onto the order.
 *
 * @param {string} html the form
 * @returns {object}
 */
export function readPurchaseOrderDictionaries(html) {
  return {
    disp_unit: hiddenJson(html, 'data[PoRequest][disp_unit]'),
    rm_unit_qty_arr: hiddenJson(html, 'data[PoRequest][rm_unit_qty_arr]'),
    unit_list: hiddenJson(html, 'data[PoRequestRM][unit_list]'),
    hsn_codes: hiddenJson(html, 'data[PoRequestRM][hsn_codes]'),
    sap_codes: hiddenJson(html, 'data[PoRequestRM][sap_codes]'),
    sub_cate_names: hiddenJson(html, 'data[PoRequestRM][sub_cate_names]'),
    price_tax_array: hiddenJson(html, 'data[PoRequestRM][price_tax_array]'),
    uniqueFormId: hiddenValue(html, 'data[PoRequest][uniqueFormId]'),
    created_by: hiddenValue(html, 'data[PoRequest][created_by_hidden]'),
    country: hiddenValue(html, 'data[PoRequest][selected_restaurant_country]'),
    state: hiddenValue(html, 'data[PoRequest][selected_restaurant_state]'),
    request_date: hiddenValue(html, 'data[PoRequest][request_date]'),
  };
}

/**
 * The unit a raw material is bought in.
 *
 * **A raw material can be bought in more than one unit** — a bag and a kilo —
 * and the order has to name one. The purchase unit is the one Petpooja has
 * flagged as such; where it has not, the first one it offers is used.
 *
 * @param {object} dictionaries
 * @param {string} rmId
 * @returns {{unitId: string, label: string, conversionQty: string, consumptionUnit: string}|null}
 */
export function purchaseUnitOf(dictionaries, rmId) {
  const units = dictionaries?.disp_unit?.[rmId];
  if (!units || typeof units !== 'object') return null;

  const entries = Object.entries(units);
  if (!entries.length) return null;

  const chosen =
    entries.find(([, u]) => Number(u.RPU) === 1) ||
    entries.find(([, u]) => Number(u.is_primary_conversion) === 1) ||
    entries[0];

  const [, unit] = chosen;
  const unitId = String(unit.UID || '');
  const consumptionUnitId = String(unit.CPU || unit.UID || '');
  const label = dictionaries?.unit_list?.[consumptionUnitId] || unit.UNAME || '';

  return {
    unitId,
    label: unit.UNAME || dictionaries?.unit_list?.[unitId] || '',
    conversionQty: String(unit.CQTY ?? '0'),
    consumptionUnit: label,
  };
}

/**
 * The whole order, as the fields Petpooja wants.
 *
 * **Every line carries the raw material's id** — not its name — because that
 * is what the order is about, and the name is only there so a person reading
 * the order can tell what it is.
 *
 * @param {object} input
 * @param {string} input.vendorId the Petpooja supplier id
 * @param {string} input.requestDate '24 Dec 2026'
 * @param {Array<object>} input.lines each line: { rmId, name, qty, rate, stock }
 * @param {object} input.dictionaries from `readPurchaseOrderDictionaries`
 * @param {string} [input.termsOfPayment]
 * @param {string} [input.termsOfDelivery]
 * @param {boolean} [input.draft] true to save as a draft
 * @returns {Record<string, string>}
 */
export function buildPurchaseOrderPayload({
  vendorId,
  requestDate,
  lines = [],
  dictionaries = {},
  termsOfPayment = '',
  termsOfDelivery = '',
  draft = true,
}) {
  const payload = {
    // The order itself.
    'data[PoRequest][receiver_type]': 'S',
    'data[PoRequest][receiver_id]': String(vendorId || ''),
    'data[PoRequest][request_date]': String(requestDate || ''),
    'data[request_time]': '',
    'data[PoRequest][request_number]': '',
    'data[PoRequest][terms_of_payment]': String(termsOfPayment || ''),
    'data[PoRequest][terms_of_delivery]': String(termsOfDelivery || ''),
    'data[PoRequest][rm_category]': '',
    'data[PoRequest][rm_sub_category]': '',
    'data[PoRequest][rm_category_tmp]': '',
    'data[PoRequest][rm_subcate_flag]': '',
    'data[PoRequest][category_item_data]': '',
    'data[PoRequest][payment_flag]': '0',
    'data[PoRequest][payment_date]': '',
    'data[PoRequest][paid_amount]': '',
    'data[PoRequest][payment_mode]': '',
    'data[PoRequest][payment_ref_no]': '',
    'data[PoRequest][apply_credits_po]': '0',
    'data[PoRequest][delivery_charge]': '',
    'data[PoRequest][delivery_charge_per]': '',
    'data[PoRequest][delivery_charge_type]': '',
    'data[PoRequest][delivery_charge_total]': '',
    'data[PoRequest][po_delivery_charge_enable_flag]': '0',
    'data[PoRequest][supplier_gst_flag]': '1',
    'data[PoRequest][inventory_rm_commission_config]': '0',
    'data[PoRequest][stock_avg_price_conf]': '0',
    'data[PoRequest][rest_kitchen_convert_pu_to_cu_config]': '1',
    'data[PoRequest][is_editable]': '0',
    'data[PoRequest][uniqueFormId]': String(dictionaries.uniqueFormId || ''),
    'data[PoRequest][created_by_hidden]': String(dictionaries.created_by || ''),
    'data[PoRequest][selected_restaurant_country]': String(dictionaries.country || ''),
    'data[PoRequest][selected_restaurant_state]': String(dictionaries.state || ''),
    'data[PoRequest][savedisable_btn]': '0',
    'data[PoRequest][approval_count]': '0',

    // The dictionaries, echoed back — Petpooja reads them off the form.
    'data[PoRequest][disp_unit]': JSON.stringify(dictionaries.disp_unit || {}),
    'data[PoRequest][rm_unit_qty_arr]': JSON.stringify(dictionaries.rm_unit_qty_arr || {}),
    'data[PoRequestRM][unit_list]': JSON.stringify(dictionaries.unit_list || {}),
    'data[PoRequestRM][hsn_codes]': JSON.stringify(dictionaries.hsn_codes || {}),
    'data[PoRequestRM][sap_codes]': JSON.stringify(dictionaries.sap_codes || {}),
    'data[PoRequestRM][sub_cate_names]': JSON.stringify(dictionaries.sub_cate_names || {}),
    'data[PoRequestRM][price_tax_array]': JSON.stringify(dictionaries.price_tax_array || {}),

    // The change log and the save itself.
    change_data: '[]',
    submit_type: draft ? 'draft' : '',
  };

  lines.forEach((line, index) => {
    const unit = purchaseUnitOf(dictionaries, line.rmId);
    const qty = Number(line.qty || 0);
    const rate = Number(line.rate || 0);
    const amount = Math.round(qty * rate * 100) / 100;
    const name = String(line.name || '');

    payload[`data[PoRequestRM][item_id][${index}]`] = String(line.rmId);
    payload[`data[PoRequestRM][itemname][${index}]`] = name;
    payload[`data[PoRequestRM][item_name_hidden][${index}]`] = name;
    payload[`data[PoRequestRM][qty][${index}]`] = String(qty);
    payload[`data[PoRequestRM][unit][${index}]`] = String(unit?.unitId || '');
    payload[`data[PoRequestRM][lbl_unit][${index}]`] = String(unit?.label || '');
    payload[`data[PoRequestRM][unit_id_edit][${index}]`] = String(unit?.unitId || '');
    payload[`data[PoRequestRM][price][${index}]`] = String(rate);
    payload[`data[PoRequestRM][amount][${index}]`] = String(amount);
    payload[`data[PoRequestRM][tax1][${index}]`] = '';
    payload[`data[PoRequestRM][tax2][${index}]`] = '';
    payload[`data[PoRequestRM][tax3][${index}]`] = '';
    payload[`data[PoRequestRM][hsn_code][${index}]`] = String(dictionaries.hsn_codes?.[line.rmId] || '');
    payload[`data[PoRequestRM][sap_code][${index}]`] = String(dictionaries.sap_codes?.[line.rmId] || '');
    payload[`data[PoRequestRM][description][${index}]`] = String(line.description || '');
    payload[`data[PoRequestRM][category][${index}]`] = '';
    payload[`data[PoRequestRM][rm_type][${index}]`] = '';
    payload[`data[PoRequestRM][rmconv_qty][${index}]`] = String(unit?.conversionQty || '0');
    payload[`data[PoRequestRM][rmconv_unit][${index}]`] = String(unit?.consumptionUnit || '');
    payload[`data[PoRequestRM][rm_stock_qty_hidden][${index}]`] = String(Number(line.stock || 0));
    payload[`data[PoRequestRM][item_qty_hidden][${index}]`] = '';
    payload[`data[PoRequestRM][old_qty][${index}]`] = '';
    payload[`data[PoRequestRM][item_price_hidden][${index}]`] = '';
    payload[`data[PoRequestRM][old_price][${index}]`] = '';
    payload[`data[PoRequestRM][item_amount_hidden][${index}]`] = '';
  });

  return payload;
}

/**
 * The purchase order list's own address.
 */
export const PETPOOJA_PURCHASE_ORDER_LIST_URL =
  'https://inventory.petpooja.com/inventories/purchaseorderlist/';

/**
 * The number Petpooja gave the order.
 *
 * **The number is read back, not worked out.** Petpooja answers the save with
 * the order's id and not its number, and the number is what a person reads off
 * the order — so the list is asked for and the row that carries our id is
 * read. A number worked out from the id would be right today and wrong the
 * day Petpooja changes how it writes them.
 *
 * @param {object} context a Playwright context
 * @param {string} purchaseId the id Petpooja gave the order
 * @param {{from: string, to: string}} window the days the order could be on
 * @returns {Promise<string|null>} the PO number, or null when it is not there
 */
export async function readPurchaseOrderNumber(context, purchaseId, { from, to }) {
  const res = await context.request.post(PETPOOJA_PURCHASE_ORDER_LIST_URL, {
    form: {
      'data[PoRequest][request_start_date]': from,
      'data[PoRequest][request_end_date]': to,
      'data[PoRequest][receiver_type]': '',
      'data[PoRequest][receiver_id_s]': '',
      'data[PoRequest][receiver_id_r]': '',
      'data[PoRequest][receiver_id_c]': '',
      'data[PoRequest][request_number]': '',
      'data[PoRequest][payment_flag]': '',
      'data[PoRequest][record_status]': '',
      'data[PoRequest][receiver_id]': '',
      'data[restaurant_id]': PETPOOJA_RESTAURANT_ID,
      'data[current_page_url]': '',
    },
    timeout: 120000,
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
  });

  const html = await res.text();
  for (const row of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    // The row that carries our id is our row.
    if (!row[1].includes(`status_${purchaseId}`) && !row[1].includes(`_${purchaseId}`)) continue;
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) =>
      c[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    );
    // The number is the column headed "PO Number" — third on the row.
    const number = cells[2];
    if (number) return number;
  }
  return null;
}

/**
 * What Petpooja said about the order.
 *
 * **The answer is JSON.** A saved order carries its own id; an order that was
 * refused carries the reason.
 *
 * @param {string} text
 * @returns {{ok: boolean, message: string, purchaseId: string|null, poNumber: string|null, status: string|null, raw: string}}
 */
export function parsePurchaseOrderResponse(text) {
  const raw = String(text ?? '');
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }

  if (!parsed || typeof parsed !== 'object') {
    const text2 = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      ok: false,
      message: text2 ? text2.slice(0, 300) : 'Petpooja did not answer with anything readable.',
      purchaseId: null,
      poNumber: null,
      status: null,
      raw,
    };
  }

  const ok = Number(parsed.status) === 1;
  const message = String(
    parsed.message || parsed.msg || parsed.error || parsed.error_message || (ok ? 'Saved.' : 'Petpooja refused the order.'),
  );

  return {
    ok,
    message,
    purchaseId: parsed.purchase_id ? String(parsed.purchase_id) : null,
    poNumber: parsed.request_number ? String(parsed.request_number) : null,
    status: parsed.po_status ? String(parsed.po_status) : null,
    raw,
  };
}

/**
 * The date, the way Petpooja writes it.
 *
 * @param {Date|string} day
 * @returns {string} e.g. "24 Dec 2026"
 */
export function petpoojaDayLabel(day) {
  const d = day instanceof Date ? day : new Date(String(day));
  if (Number.isNaN(d.getTime())) return '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d.getUTCDate()).padStart(2, '0')} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
