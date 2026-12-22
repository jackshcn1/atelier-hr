/**
 * lib/stockItems.js — the item master, and the codes that stand for it.
 *
 * ## Why this file exists
 *
 * **Petpooja does not hold the link the count needs.** The code on a rack
 * label is configured in the **billing** module — a short code such as `PC798`
 * — and the **inventory** module knows nothing about it: on every one of the
 * 810 raw materials its `short_name`, `gtin` and `sap_code` fields are empty.
 * The closing-stock sheet's own "Barcode/SKU ID" column is filled on 28 rows
 * of 810 and holds things like "Bbq Chicken Cheese R", which is a truncated
 * name and not a code anybody can scan.
 *
 * So the link between **the code that is scanned** and **the ingredient it
 * stands for** has to be held here, in our own app. That is what the owner
 * asked for: *"basically all these items will have their barcodes already
 * configured in the billing module (petpooja) under shortcode. We just need to
 * map the same item to it's inventory."*
 *
 * ## How a code is bound to an ingredient
 *
 *   1. **The name says so.** A billing item whose name is the same name as
 *      exactly one raw material is bound to it. This is the mapping the owner
 *      described, and it is the one that is trusted.
 *   2. **A name that fits two ingredients binds neither.** "Ari Unda 8 Nos"
 *      is held twice — once in `Pkts` and once in `NOS` — and a code bound to
 *      the wrong one would count the wrong thing. Those are left unbound and
 *      are learned at the scan.
 *   3. **Anything else is learned by hand**, once, and remembered for good.
 *
 * **A guess is never bound.** When a code is scanned and nothing is known
 * about it, the page says so and offers the ingredients it could be — it does
 * not pick one and go quiet.
 *
 * ## The prices
 *
 * **Petpooja keeps no price on a raw material.** The price field is `0` on the
 * ingredients, and the purchase bills carry no item lines — only a vendor, a
 * number and a total. So the only price available for an ingredient that is
 * also a dish is the **menu selling price**, which is what the dish sells for
 * and not what the ingredient cost.
 *
 * The price is therefore carried with its **source**, and the report says
 * which it is. An ingredient with no price is shown in units and says that no
 * price is on file — it is never given a zero, which would read as "nothing was
 * lost".
 */

/**
 * A name in the form names are compared in.
 *
 * Lower case, letters and digits only, and the spaces collapsed. "White Plum
 * Cake 800 Gm" and "white  plum cake 800 gm" are the same name.
 *
 * @param {string} name
 * @returns {string}
 */
export function normaliseName(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * A name with the spaces taken out.
 *
 * "800 Gm" and "800gm" are the same weight written two ways, and Petpooja
 * writes them both ways. This key catches that — but it is the *second* key,
 * not the first, because it can bring two different things together.
 *
 * @param {string} name
 * @returns {string}
 */
export function compactName(name) {
  return normaliseName(name).replace(/ /g, '');
}

/**
 * The key a code is looked up by.
 *
 * Trimmed and upper-cased: a scanner that sends `pc798` must find the code
 * written `PC798`. The code as it was scanned is kept beside this one.
 *
 * @param {string} code
 * @returns {string}
 */
export function barcodeKey(code) {
  return String(code ?? '').trim().toUpperCase();
}

/**
 * The units, in one spelling each.
 *
 * **The billing name and the inventory name are written differently.** The
 * menu says "White Plum Cake 800 Gm" and the inventory says "Luscious Plum
 * Cake [800 G]" — the same cake, two ways of writing it. And the unit is
 * written half a dozen ways: `gm`, `g`, `Gms`, `kg`, `kgs`, `Ltr`, `ltr.`.
 *
 * So the unit is put into one spelling before anything is compared, and the
 * **number in front of it** — the weight, the size — is kept as it is.
 *
 * @type {Record<string, string>}
 */
const UNITS = {
  g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g',
  kg: 'kg', kgs: 'kg', kilogram: 'kg', kilograms: 'kg',
  ml: 'ml', millilitre: 'ml', millilitres: 'ml',
  l: 'l', ltr: 'l', ltrs: 'l', litre: 'l', litres: 'l', litre: 'l',
  nos: 'nos', no: 'nos', piece: 'nos', pieces: 'nos', pc: 'nos', pcs: 'nos',
  pkt: 'pkt', pkts: 'pkt', packet: 'pkt', packets: 'pkt',
  tin: 'tin', tins: 'tin',
  bag: 'bag', bags: 'bag',
  btl: 'btl', btls: 'btl', bottle: 'btl', bottles: 'btl',
  tray: 'tray', trays: 'tray',
  dozen: 'dozen', dz: 'dozen',
};

/**
 * A word that says how much, or of what.
 *
 * @param {string} word
 * @returns {boolean}
 */
export function isMeasure(word) {
  if (/^\d+(\.\d+)?$/.test(word)) return true;
  return Object.prototype.hasOwnProperty.call(UNITS, word);
}

/**
 * The words of a name, in the spelling they are compared in.
 *
 * @param {string} name
 * @returns {string[]}
 */
export function nameTokens(name) {
  return normaliseName(name)
    .split(' ')
    .filter(Boolean)
    .map((word) => UNITS[word] || word);
}

/**
 * How alike two names are, from 0 to 1.
 *
 * **The words that say how much count for double.** "Plum Cake 800" and
 * "Plum Cake 400" are not the same cake, and a match that ignored the weight
 * would put the wrong one at the top of the list.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function nameSimilarity(a, b) {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.length || !tb.length) return 0;

  const setB = new Set(tb);
  let sharedStrong = 0;
  let sharedPlain = 0;
  let strongA = 0;
  let strongB = 0;
  let plainA = 0;
  let plainB = 0;

  for (const t of ta) {
    if (isMeasure(t)) strongA += 1;
    else plainA += 1;
  }
  for (const t of tb) {
    if (isMeasure(t)) strongB += 1;
    else plainB += 1;
  }

  for (const t of ta) {
    if (!setB.has(t)) continue;
    if (isMeasure(t)) sharedStrong += 1;
    else sharedPlain += 1;
  }

  const total = strongA + strongB + plainA + plainB;
  if (!total) return 0;

  // The same name with the spaces taken out is the same name.
  const ca = compactName(a);
  const cb = compactName(b);
  if (ca === cb) return 1;

  // **One name inside another is a near-match, but only when it is most of
  // it.** "Baked Cheese Cake" is inside "Kulfi Baked Cheese Cake" and is
  // probably the same thing; "Sugar" is inside "Sugar Free Plum Cake" and is
  // certainly not — the word is there, the sugar is not.
  const shorter = Math.min(ca.length, cb.length);
  const longer = Math.max(ca.length, cb.length);
  const measuresA = ta.filter(isMeasure).length;
  const measuresB = tb.filter(isMeasure).length;
  const measuresAgree = measuresA === measuresB || measuresA === 0 || measuresB === 0;
  const inside = ca.includes(cb) || cb.includes(ca);
  if (inside && measuresAgree && shorter / longer >= 0.5) return 0.9;

  return (sharedStrong * 2 + sharedPlain) / total;
}

/**
 * The raw materials, indexed by the two ways a name can match.
 *
 * @param {Array<{id: string, name: string}>} items
 * @returns {{byName: Map<string, object[]>, byCompact: Map<string, object[]>}}
 */
export function indexItems(items) {
  const byName = new Map();
  const byCompact = new Map();
  for (const item of items || []) {
    if (!item?.id || !item?.name) continue;
    const nk = normaliseName(item.name);
    const ck = compactName(item.name);
    if (nk) byName.set(nk, [...(byName.get(nk) || []), item]);
    if (ck) byCompact.set(ck, [...(byCompact.get(ck) || []), item]);
  }
  return { byName, byCompact };
}

/**
 * The one raw material a billing item's name points at — or none.
 *
 * **Exactly one, or none.** A name that fits two rows is ambiguous, and an
 * ambiguous binding counts the wrong thing, so nothing is bound.
 *
 * **Four ingredients are held in two units each** — the same thing in `NOS`
 * and in `Pkts` — and a code cannot say which of the two the shelf holds.
 * Those are left for the team to pick at the scan, where the unit is on the
 * label.
 *
 * @param {object} menuItem a billing item
 * @param {{byName: Map, byCompact: Map}} index
 * @returns {object|null}
 */
export function matchOne(menuItem, index) {
  const name = normaliseName(menuItem?.name);
  if (!name) return null;

  const exact = index.byName.get(name);
  if (exact && exact.length === 1) return exact[0];

  const compact = index.byCompact.get(compactName(menuItem?.name));
  if (compact && compact.length === 1) return compact[0];

  return null;
}

/**
 * The codes we know from the billing side, and the ingredient each one names.
 *
 * Every billing item that carries a short code becomes a row in the barcode
 * book — **whether or not it could be matched**. A code that is not yet
 * matched is still worth keeping: it is the code the team will scan, and it
 * carries the dish's name, which is what the page offers when the code is
 * scanned and nothing is known about it.
 *
 * @param {Array<{id: number, name: string, short_name: string, price: number}>} menuItems
 * @param {Array<{id: string, name: string}>} items the raw materials
 * @returns {Array<object>} the barcode book rows
 */
export function buildBarcodeBook(menuItems, items) {
  const index = indexItems(items);
  const book = [];
  const seen = new Set();

  for (const menu of menuItems || []) {
    const code = String(menu?.short_name ?? '').trim();
    if (!code) continue;
    const key = barcodeKey(code);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const matched = matchOne(menu, index);
    book.push({
      barcode_key: key,
      barcode: code,
      item_id: matched?.id || null,
      menu_item_id: menu.id ?? null,
      menu_name: menu.name ?? null,
      price: Number(menu.price) > 0 ? Number(menu.price) : null,
      price_source: Number(menu.price) > 0 ? 'menu' : null,
      // **The two prices a label carries.** The outlet's price is Petpooja's
      // base price; the MRP is the price on the delivery apps, which is set
      // higher. Both are read from Petpooja with the menu.
      outlet_price: Number(menu.outlet_price) > 0 ? Number(menu.outlet_price) : null,
      mrp: Number(menu.mrp) > 0 ? Number(menu.mrp) : null,
      menu_category: menu.category || null,
      // **What the details sticker carries.** The ingredients and the
      // nutrition come from the item's own nutrition block in Petpooja; the
      // net weight is the pack size in the item's name.
      ingredients: menu.ingredients ? String(menu.ingredients) : null,
      nutrition: menu.nutrition ? String(menu.nutrition) : null,
      net_weight: menu.net_weight ? String(menu.net_weight) : null,
      source: 'billing',
      confirmed: Boolean(matched),
    });
  }

  return book;
}

/**
 * The raw materials a scanned code could be.
 *
 * **A proposal, never a binding.** The page offers these and a person picks.
 *
 * The code is looked for in the billing list first: if the code is a known
 * short code, the dish it stands for is the best answer, and the ingredients
 * are ranked by how much their names have in common with it. A code that is
 * not in the billing list at all is compared against the raw materials
 * directly — somebody may have scanned the name.
 *
 * **The list is generous on purpose.** A code that is not in the billing list
 * — a supplier's own barcode — has nothing to go on but the name, so a weak
 * match is better than nothing, and the person picks.
 *
 * @param {string} code the scanned code
 * @param {Array<object>} menuItems
 * @param {Array<object>} items the raw materials
 * @param {number} [limit] how many to offer
 * @returns {{menuItem: object|null, candidates: Array<object>}}
 */
export function proposeItems(code, menuItems, items, limit = 8) {
  const key = barcodeKey(code);
  const menuItem =
    (menuItems || []).find((m) => barcodeKey(m?.short_name) === key) || null;

  const target = menuItem?.name || code;
  const scored = (items || [])
    .map((item) => ({ item, score: nameSimilarity(target, item.name) }))
    .filter((entry) => entry.score >= 0.2)
    .sort((a, b) => b.score - a.score || String(a.item.name).localeCompare(String(b.item.name)))
    .slice(0, limit)
    .map((entry) => ({ ...entry.item, score: Number(entry.score.toFixed(2)) }));

  return { menuItem, candidates: scored };
}

/**
 * The raw materials a person is searching for by typing.
 *
 * @param {string} text
 * @param {Array<object>} items
 * @param {number} [limit]
 * @returns {Array<object>}
 */
export function searchItems(text, items, limit = 20) {
  const q = normaliseName(text);
  if (!q) return [];
  const words = q.split(' ');
  return (items || [])
    .map((item) => {
      const name = normaliseName(item.name);
      const hits = words.filter((w) => name.includes(w)).length;
      return { item, score: hits / words.length };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || String(a.item.name).localeCompare(String(b.item.name)))
    .slice(0, limit)
    .map((entry) => entry.item);
}
