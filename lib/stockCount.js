/**
 * lib/stockCount.js — the rules of a stock count.
 *
 * ## What a count is
 *
 * The team counts the racks. **The count is blind** — the owner was clear that
 * the system figure stays hidden until the count is submitted, because a
 * counter who can see what the system says is not counting, they are agreeing.
 * That is Petpooja's own advice as well: count blind, and update the system
 * only after somebody has signed the count off.
 *
 * ## The three states
 *
 *   open       the team is counting. Lines may be added, changed and reduced.
 *   submitted  the count is saved. It waits for an administrator. The team
 *              cannot change it any more — a count that can still be edited
 *              after it has been handed over is not a count anybody signed.
 *   written    Petpooja has been updated, and the variance is final.
 *
 * ## The variance
 *
 * **The variance is counted minus the system** — the same way the day closing
 * counts its gap, and for the same reason: a short is a negative number and a
 * reader must not have to work out which way round it is.
 *
 * **The gross is never netted away silently.** What was short and what was
 * over are two numbers and a third, and all three are shown. A stock take
 * that looks tidy only because a shortage and an overage cancelled each other
 * out is not a tidy stock take.
 *
 * ## The money
 *
 * The money is `variance × price`, **rounded once**, and the total is the sum
 * of the rounded lines — a total that is worked out from the unrounded lines
 * disagrees with the lines by a fraction of a paisa, and a check that compares
 * the two then fails for a reason nobody can see.
 *
 * The price is the **menu selling price** of the dish the ingredient became,
 * because Petpooja keeps no price on a raw material and the purchase bills
 * carry no item lines. **It is what the dish sells for, not what the
 * ingredient cost**, and the report says so. An ingredient with no price is
 * shown in units and says that no price is on file — never a zero, which
 * would read as "nothing was lost".
 */

/** The three states a count stands in. */
export const COUNT_STATUS = {
  open: 'open',
  submitted: 'submitted',
  written: 'written',
};

/** The states, in the order they happen. */
export const COUNT_STATUSES = ['open', 'submitted', 'written'];

/**
 * Two places in rupees.
 *
 * **Half away from zero**, so that a shortage and an overage of the same size
 * are the same number. `Math.round` on its own rounds −1.005 to −1.00 and
 * +1.005 to +1.01, and this report shows the short and the over side by side
 * — so a reader who added them up would be a paisa out.
 *
 * @param {number} value
 * @returns {number}
 */
export function round2(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return (Math.sign(n) * Math.round((Math.abs(n) + Number.EPSILON) * 100)) / 100;
}

/**
 * May the count still be changed?
 *
 * @param {string} status
 * @returns {boolean}
 */
export function canEdit(status) {
  return status === COUNT_STATUS.open;
}

/**
 * May the count be submitted?
 *
 * **A count with nothing in it is not a count.** Submitting an empty one
 * would ask Petpooja to write a closing stock of nothing.
 *
 * @param {string} status
 * @param {number} lineCount
 * @returns {boolean}
 */
export function canSubmit(status, lineCount) {
  return canEdit(status) && Number(lineCount) > 0;
}

/**
 * May Petpooja be written?
 *
 * @param {string} status
 * @returns {boolean}
 */
export function canWrite(status) {
  return status === COUNT_STATUS.submitted;
}

/**
 * The number somebody typed, and whether it is a number at all.
 *
 * A count is a quantity of things, so it cannot be negative, and it is not a
 * sentence. A count of nothing is allowed — "there is none of it left" is one
 * of the most useful answers a stock take gives.
 *
 * @param {string|number} value
 * @returns {{ok: boolean, qty: number, error: string|null}}
 */
export function parseQty(value) {
  if (value === null || value === undefined) {
    return { ok: false, qty: 0, error: 'Type how many are in the rack.' };
  }
  const text = String(value).trim().replace(/,/g, '');
  if (text === '') {
    return { ok: false, qty: 0, error: 'Type how many are in the rack.' };
  }
  if (!/^\d+(\.\d+)?$/.test(text)) {
    return { ok: false, qty: 0, error: 'That is not a number of things. Type digits only.' };
  }
  const qty = Number(text);
  if (!Number.isFinite(qty)) {
    return { ok: false, qty: 0, error: 'That is not a number of things. Type digits only.' };
  }
  return { ok: true, qty, error: null };
}

/**
 * The variance of one line: counted minus system.
 *
 * @param {number} counted
 * @param {number} system
 * @returns {number}
 */
export function varianceOf(counted, system) {
  return round2(Number(counted) - Number(system));
}

/**
 * The money one line is worth, and the price it was valued at.
 *
 * **Rounded once, here.** The report sums these rounded numbers, so the
 * total and the lines agree exactly.
 *
 * @param {object} line
 * @returns {{value: number|null, price: number|null, price_source: string|null}}
 */
export function lineValue(line) {
  const price = Number(line?.price);
  const variance = Number(line?.variance);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(variance)) {
    return { value: null, price: null, price_source: null };
  }
  return {
    value: round2(variance * price),
    price: round2(price),
    price_source: line?.price_source || null,
  };
}

/**
 * The table of the count — every line, in the order it was counted.
 *
 * @param {Array<object>} lines
 * @returns {Array<object>}
 */
export function countTable(lines) {
  return (lines || []).map((line) => ({
    item_id: line.item_id,
    name: line.name,
    category: line.category || null,
    unit: line.unit || null,
    barcode: line.barcode || null,
    qty: Number(line.qty) || 0,
  }));
}

/**
 * The variance report.
 *
 * **The rows are ranked by the money that moved**, not by the percentage —
 * the same rule the month-on-month page follows. A row of one unit missing is
 * not the story; four hundred kilos of flour is. A row with no price on file
 * cannot be ranked by money, so it goes after the rows that can, ranked by the
 * size of its own gap.
 *
 * @param {Array<object>} lines the counted lines, with their system stock
 * @returns {object} the report
 */
export function buildVarianceReport(lines) {
  const rows = (lines || []).map((line) => {
    const counted = Number(line.qty) || 0;
    const system = Number(line.system_stock);
    const hasSystem = Number.isFinite(system);
    const variance = hasSystem ? varianceOf(counted, system) : null;
    const valued = hasSystem ? lineValue({ ...line, variance }) : { value: null, price: null, price_source: null };
    return {
      item_id: line.item_id,
      name: line.name,
      category: line.category || null,
      unit: line.unit || null,
      barcode: line.barcode || null,
      counted,
      system_stock: hasSystem ? system : null,
      variance,
      price: valued.price,
      price_source: valued.price_source,
      value: valued.value,
      direction: variance === null ? null : variance < 0 ? 'short' : variance > 0 ? 'over' : 'same',
    };
  });

  const counted = rows.filter((r) => r.variance !== null);
  const shortRows = counted.filter((r) => r.variance < 0);
  const overRows = counted.filter((r) => r.variance > 0);
  const sameRows = counted.filter((r) => r.variance === 0);

  const sum = (list, pick) => round2(list.reduce((total, row) => total + (pick(row) || 0), 0));

  const ranked = [...rows].sort((a, b) => {
    const av = a.value === null ? -1 : Math.abs(a.value);
    const bv = b.value === null ? -1 : Math.abs(b.value);
    if (av !== bv) return bv - av;
    const au = a.variance === null ? -1 : Math.abs(a.variance);
    const bu = b.variance === null ? -1 : Math.abs(b.variance);
    if (au !== bu) return bu - au;
    return String(a.name).localeCompare(String(b.name));
  });

  return {
    rows: ranked,
    totals: {
      items: rows.length,
      short: shortRows.length,
      over: overRows.length,
      same: sameRows.length,
      // The gross, in units — what was short and what was over, kept apart.
      short_units: round2(Math.abs(sum(shortRows, (r) => r.variance))),
      over_units: round2(sum(overRows, (r) => r.variance)),
      net_units: round2(sum(counted, (r) => r.variance)),
      // The same, in money, where there is a price to value it at.
      short_value: sum(shortRows, (r) => r.value),
      over_value: sum(overRows, (r) => r.value),
      net_value: sum(counted, (r) => r.value),
      // How many rows carry a price at all — so a reader knows what the money
      // figure does and does not cover.
      valued: rows.filter((r) => r.value !== null).length,
      unpriced: rows.filter((r) => r.value === null).length,
    },
  };
}

/**
 * A short description of what a count is doing, in the words of the page.
 *
 * @param {string} status
 * @returns {string}
 */
export function statusLabel(status) {
  if (status === COUNT_STATUS.submitted) return 'Waiting for sign-off';
  if (status === COUNT_STATUS.written) return 'Written to Petpooja';
  return 'Counting';
}

/**
 * The date Petpooja is given the closing stock for.
 *
 * Petpooja writes dates in words — "18 Dec 2026" — and that is the format its
 * own screen shows, so that is the format it is given.
 *
 * @param {Date|string} date
 * @returns {string}
 */
export function petpoojaDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
