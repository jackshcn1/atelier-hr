/**
 * lib/reorder.js — how a re-order is worked out.
 *
 * ## The question
 *
 * For every thing we buy: **how much should be on its way to us right now?**
 *
 * The answer is not a guess and not a rule of thumb. It is a number with a
 * working under it, because the person who has to act on it — the counter head
 * for the retail packs, the kitchen head for the ingredients — has to be able
 * to say "why?" and get an answer that holds.
 *
 * ## The chain
 *
 *     what a normal day uses      the baseline
 *   × how busy that weekday is     the weekday factor
 *   × how that month differs       the seasonal factor
 *   = what today needs             the expected daily
 *   × how long the cover is        the cover days
 *   = the level to hold            the minimum and the target
 *   − what we have and what is coming
 *   = what to order                the suggested quantity
 *
 * Every step is in `working`, and the page shows it.
 *
 * ## Why the rate is a mean and not a median
 *
 * **One big day is not a trend, and a quiet day is not a zero.** The rate is
 * the mean over every day of the window — the days the thing was not used
 * included — because that is what a cover of days has to pay for. A pack that
 * goes out once a week is used at 0.14 a day, and a seven-day cover then asks
 * for one pack, which is right. A median would say zero, and nothing would
 * ever be ordered.
 *
 * The day-to-day **variation is handled by the safety days** rather than by
 * shrinking the rate: an item whose use swings from 4 to 19 a day gets more
 * cover, not a lower rate.
 *
 * The weekday factor is worked out the same way — from the mean of that
 * weekday's days against the mean of all of them — so that a Friday is worth
 * what a Friday is worth and one exceptional Friday does not set the price of
 * every Friday after it.
 *
 * ## Why the cover is not a flat number of days
 *
 * **The buffer is sized by how much the day varies, and by how often the
 * vendor comes.** A vendor who delivers the next day needs less cover than
 * one who delivers on Monday and Friday. An item whose use swings from 4 to 19
 * a day needs more cover than one that sits at 5. So:
 *
 *     cover days = days to deliver + days of safety + the order cycle
 *
 * and the safety is worked out from the spread of the days we have, with a
 * floor of one day and a ceiling of half the order cycle — a buffer bigger
 * than that is a stock policy, and not one anybody has chosen.
 *
 * **The three facts are three different facts.** How long the vendor takes to
 * deliver is what a person knows; how often they come is what the bills say;
 * and how much the days vary is what our own history says. Each is used for
 * one thing and not for another: the lead time says when to order, the order
 * cycle says how much to hold, and the safety says how much of a cushion to
 * keep on top.
 *
 * ## What the layer does NOT do
 *
 * **It does not order by itself.** Every suggested order is a draft. A person
 * approves it, and only then is it pushed into Petpooja's own purchase order
 * system. The arithmetic is allowed to be automatic; the decision is not.
 */

/** The cover that is always there, whatever the spread says. */
export const MIN_SAFETY_DAYS = 1;

/** How many days of demand a single order cycle carries. */
export const DEFAULT_ORDER_CYCLE_DAYS = 2;

/**
 * The middle of a set of numbers.
 *
 * **The median, not the average** — see the note at the top of this file.
 *
 * @param {number[]} values
 * @returns {number|null} null when there is nothing to work out
 */
export function median(values) {
  const numbers = (values || [])
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v));
  if (!numbers.length) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The rate the outlet uses a thing at.
 *
 * **The mean over every day of the window, the days it was not used included.**
 * A pack that goes out once a week is used at 0.14 a day, and a cover of
 * seven days then asks for one pack — which is right. A median would say
 * zero, and nothing would ever be ordered.
 *
 * The median is kept as well, as **the typical day** — what a day usually
 * looks like, which is 0 for an intermittent thing and is the number a person
 * would say out loud.
 *
 * @param {number[]} dailyValues one number per day, every day of the window
 * @returns {{rate: number, typical: number, days: number}}
 */
export function usageRate(dailyValues) {
  const numbers = (dailyValues || []).map((v) => Number(v)).filter((v) => Number.isFinite(v));
  if (!numbers.length) return { rate: 0, typical: 0, days: 0 };
  const total = numbers.reduce((sum, n) => sum + n, 0);
  return {
    rate: total / numbers.length,
    typical: median(numbers) ?? 0,
    days: numbers.length,
  };
}

/**
 * The number a normal day uses.
 *
 * @param {number[]} dailyValues one number per day
 * @returns {number} zero when there is no history
 */
export function baselineDaily(dailyValues) {
  return usageRate(dailyValues).rate;
}

/**
 * How busy a weekday is, against the ordinary day.
 *
 * **A factor of 1 means "like any other day".** A Friday at 1.35 means
 * Fridays use a third more than a normal day.
 *
 * The factor is only worked out when there are enough of that weekday to
 * believe — **three Fridays is three Fridays**, and one is an accident.
 *
 * @param {number[]} values the daily quantities for that weekday
 * @param {number} overallRate what an ordinary day uses
 * @returns {number}
 */
export function weekdayFactor(values, overallRate) {
  const numbers = (values || []).map(Number).filter((n) => Number.isFinite(n));
  if (numbers.length < 3) return 1;
  if (!overallRate || overallRate <= 0) return 1;
  const mean = numbers.reduce((sum, n) => sum + n, 0) / numbers.length;
  const factor = mean / overallRate;
  // A factor that swings wildly on thin evidence is worse than no factor.
  if (!Number.isFinite(factor) || factor <= 0) return 1;
  return Math.round(factor * 100) / 100;
}

/**
 * How a month differs from the ordinary day of the year.
 *
 * **The month against the whole, not against the other months.** The factor
 * is the month's own daily rate over the year's ordinary daily rate, so the
 * two multiply back to the month's real rate:
 *
 *     the ordinary rate × the seasonal factor = the rate of that month
 *
 * Which is what makes it safe to use. Measured against "the other months"
 * instead, a single busy month is measured against an ordinary year and comes
 * out at twice its true rate — and then December's order is asked for twice
 * over, once in the rate and once in the factor.
 *
 * A month we know nothing about is left at 1 rather than guessed at.
 *
 * @param {Record<string, number[]>} byMonth month → its daily quantities
 * @param {string} month 'YYYY-MM'
 * @param {number} overallRate the ordinary day's use
 * @returns {number}
 */
export function seasonalFactor(byMonth, month, overallRate) {
  if (!overallRate || overallRate <= 0) return 1;
  const ownRate = rateOf(byMonth?.[month]);
  if (ownRate === null) return 1;

  const factor = ownRate / overallRate;
  if (!Number.isFinite(factor) || factor <= 0) return 1;
  return Math.round(factor * 100) / 100;
}

/**
 * The mean of a set of numbers, or null when there is nothing to average.
 *
 * @param {number[]} values
 * @returns {number|null}
 */
export function rateOf(values) {
  const numbers = (values || []).map((v) => Number(v)).filter((v) => Number.isFinite(v));
  if (!numbers.length) return null;
  return numbers.reduce((sum, n) => sum + n, 0) / numbers.length;
}

/**
 * The safety days, worked out from how much the days vary.
 *
 * **A quiet item and a jumpy item do not want the same cover.** The spread is
 * taken as the three-quarter point against the median: how much a busy day
 * uses over a normal one. A floor of one day is always kept.
 *
 * **The buffer is never more than half the order cycle.** A buffer that is
 * bigger than half the gap between deliveries is not a buffer — it is a stock
 * policy, and it is one the outlet has not chosen. So a vendor who comes every
 * week gets a buffer of three days at the outside, and one who comes every day
 * gets a buffer of one day.
 *
 * @param {number[]} dailyValues
 * @param {number} orderCycleDays how often the vendor comes
 * @param {number} [floor]
 * @returns {number}
 */
export function safetyDays(dailyValues, orderCycleDays, floor = MIN_SAFETY_DAYS) {
  // **The spread of the days the thing was actually used.** A pack that is
  // used once in nine days has a spread of one, and it is the cover of the
  // vendor's lead time that protects it, not a safety buffer.
  const used = (dailyValues || []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (!used.length) return Math.max(floor, 0);

  const sorted = [...used].sort((a, b) => a - b);
  const mid = median(sorted);
  if (mid === null || mid <= 0) return Math.max(floor, 0);

  const p75 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.75))];
  const spread = p75 / mid;

  const wanted = Math.max(floor, Math.ceil(spread) - 1);
  const cap = Math.max(floor, Math.ceil((Number(orderCycleDays) || 0) / 2));
  return Math.min(wanted, cap);
}

/**
 * The number of days a single order has to cover.
 *
 * @param {{leadTimeDays?: number, safetyDays?: number, orderCycleDays?: number}} input
 * @returns {number}
 */
export function coverDays({ leadTimeDays = 0, safetyDays = MIN_SAFETY_DAYS, orderCycleDays = DEFAULT_ORDER_CYCLE_DAYS } = {}) {
  const gap = Math.max(Number(leadTimeDays || 0), Number(orderCycleDays || 0));
  return Math.max(0, gap) + Math.max(0, Number(safetyDays || 0));
}

/**
 * The whole working of one line.
 *
 * **Everything the number is made of is returned with it.** A suggestion whose
 * working cannot be shown is a suggestion nobody will act on.
 *
 * @param {object} input
 * @param {string} input.itemName
 * @param {number[]} input.dailyValues the use on each day, oldest first
 * @param {Record<string, number[]>} [input.byMonth] month → its daily values
 * @param {number} [input.onHand] what is in the rack now
 * @param {number} [input.onOrder] what is already on its way
 * @param {number} [input.leadTimeDays] how many days the vendor takes
 * @param {number} [input.orderCycleDays] how often we order
 * @param {number} [input.packSize] how much a pack holds
 * @param {number} [input.unitCost] what a unit costs
 * @param {string} [input.unit]
 * @param {number} [input.targetWeekday] ISO weekday of the day being ordered for (1 = Monday)
 * @param {string} [input.targetMonth] 'YYYY-MM'
 * @returns {object}
 */
export function reorderLine(input) {
  const {
    itemName = '',
    dailyValues = [],
    byMonth = {},
    onHand = 0,
    onOrder = 0,
    leadTimeDays = 0,
    orderCycleDays = DEFAULT_ORDER_CYCLE_DAYS,
    packSize = null,
    unitCost = null,
    unit = '',
    targetWeekday = null,
    targetMonth = null,
  } = input || {};

  const { rate, typical } = usageRate(dailyValues);

  // The weekday factor is worked out from the days of that weekday.
  const weekdayValues = (input.weekdayValues || []).filter((v) => v !== null && v !== undefined);
  const weekday = weekdayValues.length ? weekdayFactor(weekdayValues, rate) : 1;

  const seasonal = targetMonth ? seasonalFactor(byMonth, targetMonth, rate) : 1;

  const safety = safetyDays(dailyValues, orderCycleDays);
  const cover = coverDays({ leadTimeDays, safetyDays: safety, orderCycleDays });

  const expectedDaily = rate * weekday * seasonal;
  const minLevel = expectedDaily * Math.max(leadTimeDays, orderCycleDays);
  const targetLevel = expectedDaily * cover;

  // **What is in the rack is never less than nothing.**
  //
  // A count that has gone below zero is a count of the ledger, not of the
  // shelf: the bills are not credited to Petpooja's stock, so the ledger drifts
  // down by everything we use. Treating that as stock we owe would add the
  // whole drift to every order — for the retail packs, more than the order
  // itself. So the shortfall is worked out from nothing in the rack, and the
  // count is carried in the working so a person can see it.
  const counted = Number(onHand || 0);
  const held = Math.max(0, counted);

  const short = targetLevel - held - Number(onOrder || 0);
  const suggested = Math.max(0, short);

  // Packs are whole: a vendor does not sell half a case.
  const packs = packSize && packSize > 0 ? Math.ceil(suggested / packSize) : 0;
  const orderQty = packs ? packs * packSize : suggested;
  const lineTotal = unitCost ? orderQty * unitCost : null;

  const working = {
    baseline_daily: round2(rate),
    typical_day: round2(typical),
    weekday_factor: weekday,
    seasonal_factor: seasonal,
    expected_daily: round2(expectedDaily),
    safety_days: safety,
    cover_days: cover,
    lead_time_days: leadTimeDays,
    order_cycle_days: orderCycleDays,
    min_level: round2(minLevel),
    target_level: round2(targetLevel),
    on_hand: round2(held),
    counted_stock: round2(counted),
    on_order: round2(Number(onOrder || 0)),
    suggested_qty: round2(suggested),
    packs,
    pack_size: packSize,
    unit_cost: unitCost,
    line_total: lineTotal === null ? null : round2(lineTotal),
    days_of_cover: expectedDaily > 0 ? round2(held / expectedDaily) : null,
  };

  return {
    item_name: itemName,
    unit,
    on_hand: round2(held),
    expected_daily: round2(expectedDaily),
    suggested_qty: round2(orderQty),
    raw_qty: round2(suggested),
    packs,
    line_total: lineTotal === null ? null : round2(lineTotal),
    working,
  };
}

/**
 * Two decimal places, rounded once.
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
 * The lines of a suggested order, grouped by vendor.
 *
 * **The vendor is the unit of the order.** A purchase order is one supplier's
 * list of things, so the page groups the lines that way and the draft is made
 * from one group.
 *
 * @param {Array<object>} lines
 * @param {Map<number, {id: number, name: string}>|Array<object>} vendors
 * @returns {Array<object>}
 */
export function groupByVendor(lines, vendors) {
  const byId = new Map();
  for (const vendor of vendors || []) byId.set(Number(vendor.id), vendor);

  const groups = new Map();
  for (const line of lines || []) {
    const id = Number(line.vendor_id);
    if (!groups.has(id)) {
      const vendor = byId.get(id) || {};
      groups.set(id, {
        vendor_id: id,
        vendor_name: vendor.name || 'Unknown vendor',
        // **A retail vendor is ordered through a purchase order; a kitchen
        // vendor is phoned.** The draft is the same list either way — what
        // changes is where it goes when it is approved.
        kind: vendor.kind || 'kitchen',
        lead_time_days: Number(vendor.lead_time_days || 0),
        order_cycle_days: Number(vendor.order_cycle_days || DEFAULT_ORDER_CYCLE_DAYS),
        pack_size: vendor.pack_size ? Number(vendor.pack_size) : null,
        pack_unit: vendor.pack_unit || '',
        // **The number Petpooja knows this vendor by.** Without it there is no
        // way to write an order for this vendor, and the page says so rather
        // than offering a button that cannot work.
        petpooja_vendor_id: vendor.petpooja_vendor_id || '',
        lines: [],
        total: 0,
      });
    }
    const group = groups.get(id);
    group.lines.push(line);
    if (line.line_total) group.total = round2(group.total + line.line_total);
  }
  return [...groups.values()];
}
