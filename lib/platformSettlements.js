/**
 * lib/platformSettlements.js — the platforms' own settlement statement.
 *
 * **The settlement statement is the record for what the platform took.** The
 * order ledger says what was sold on the platform; the statement says what the
 * platform deducted and what it paid — and its two halves are exact: what was
 * sold, less the deductions, is what it paid us. Every month, every avenue.
 *
 * So the statement carries four numbers that matter:
 *
 *   sales             what was sold on the platform
 *   total_deductions  what the platform took out of it
 *   we_receive        what it paid us for the month's orders
 *   the three parts   fees and commission and taxes, discounts, ads
 *
 * **The avenues are the listings.** Zomato is one avenue; Swiggy carries two —
 * Ambrosia and Atelier — and they are charged at very different rates, so a
 * blended rate would hide the thing the owner most wants to see.
 *
 * The charge is written into `expenses` as a cost — one row per platform per
 * month — so every Finance page reads it from there. This file is where the
 * statement itself is kept.
 */

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/**
 * The avenues the platforms carry for us.
 *
 * `platform` is the platform the avenue belongs to — the two Swiggy listings
 * are both Swiggy, and they are charged as one cost on the books but shown
 * apart here.
 */
export const AVENUES = [
  { key: 'zomato', name: 'Zomato', platform: 'zomato', statementName: 'zomato' },
  { key: 'swiggy_ambrosia', name: 'Swiggy — Ambrosia', platform: 'swiggy', statementName: 'swiggy-ambrosia' },
  { key: 'swiggy_atelier', name: 'Swiggy — Atelier', platform: 'swiggy', statementName: 'swiggy-atelier' },
];

export const AVENUE_KEYS = AVENUES.map((a) => a.key);

/** The avenue a statement row is for, by the name the platform writes it under. */
export function avenueKey(statementName) {
  const text = String(statementName || '').trim().toLowerCase();
  if (!text) return null;
  const found = AVENUES.find(
    (a) => a.statementName === text || a.key === text || a.name.toLowerCase() === text,
  );
  return found ? found.key : null;
}

/** The avenue, by its key. */
export function avenueByKey(key) {
  return AVENUES.find((a) => a.key === key) || null;
}

/**
 * The settlement rows in the text of a statement.
 *
 * The owner pastes the rows off the platform's own settlement sheet. **The
 * platform's own total row is left out** — the totals are worked out from the
 * avenues here, so a total row that disagrees with the rows beneath it is
 * caught rather than counted twice.
 *
 * @param {string} text the rows, as text
 * @returns {{ok: true, rows: object[]} | {ok: false, error: string}}
 */
export function parseSettlementRows(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) return { ok: false, error: 'There is nothing in there to read.' };

  const header = lines[0].split(',').map((cell) => cell.trim().toLowerCase());
  const hasHeader = header.includes('month') && header.includes('avenue');
  const body = hasHeader ? lines.slice(1) : lines;

  // Without a header, the columns are the ones the statement writes, in the
  // order it writes them.
  const columns = hasHeader
    ? header
    : [
        'month',
        'avenue',
        'orders',
        'cancelled',
        'sales',
        'fees_commission_taxes',
        'discounts',
        'ads',
        'total_deductions',
        'we_receive',
      ];

  const rows = [];
  const skipped = [];
  for (const line of body) {
    const cells = line.split(',').map((cell) => cell.trim());
    const record = {};
    columns.forEach((name, index) => {
      record[name] = cells[index];
    });

    const month = String(record.month || '');
    if (!/^\d{4}-\d{2}$/.test(month)) {
      skipped.push(`"${line}" — the month is not a month`);
      continue;
    }

    const name = String(record.avenue || '');
    if (name.toLowerCase() === 'all') continue;   // the platform's own total row
    if (name.toLowerCase() === 'total') continue;

    const key = avenueKey(name);
    if (!key) {
      skipped.push(`"${line}" — "${name}" is not one of our avenues`);
      continue;
    }

    const checked = settlementFromRow({ ...record, avenue: key });
    if (!checked.ok) {
      skipped.push(`"${line}" — ${checked.error}`);
      continue;
    }
    rows.push(checked.settlement);
  }

  if (!rows.length) {
    return {
      ok: false,
      error: skipped.length
        ? `No row could be read. ${skipped[0]}`
        : 'No row could be read.',
    };
  }

  return { ok: true, rows, skipped };
}

/**
 * One settlement row, checked.
 *
 * **The statement is the record, so a row that does not add up is a
 * transcription error and is refused.** What was sold, less the deductions,
 * must be what the platform paid; and the three deductions must add up to the
 * total. A rupee of rounding is allowed.
 *
 * @param {object} row the row as it was read
 * @returns {{ok: true, settlement: object} | {ok: false, error: string}}
 */
export function settlementFromRow(row) {
  const month = String(row?.month || '').trim();
  if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, error: 'the month is not a month' };

  const key = avenueKey(row?.avenue);
  if (!key) return { ok: false, error: 'that is not one of our avenues' };

  const number = (value) => {
    const parsed = Number(String(value ?? '').replace(/,/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const settlement = {
    month,
    avenue: key,
    orders: Math.round(number(row.orders)),
    cancelled: Math.round(number(row.cancelled)),
    sales: round2(number(row.sales)),
    fees: round2(number(row.fees ?? row.fees_commission_taxes)),
    discounts: round2(number(row.discounts)),
    ads: round2(number(row.ads)),
    totalDeductions: round2(number(row.totalDeductions ?? row.total_deductions)),
    weReceive: round2(number(row.weReceive ?? row.we_receive)),
    note: String(row.note || '').trim() || null,
  };

  const parts = round2(settlement.fees + settlement.discounts + settlement.ads);
  if (Math.abs(parts - settlement.totalDeductions) > 1) {
    return {
      ok: false,
      error: `the three deductions add up to ${parts}, not to ${settlement.totalDeductions}`,
    };
  }

  const paid = round2(settlement.sales - settlement.totalDeductions);
  if (Math.abs(paid - settlement.weReceive) > 1) {
    return {
      ok: false,
      error: `${settlement.sales} less ${settlement.totalDeductions} is ${paid}, not the ${settlement.weReceive} it paid`,
    };
  }

  return { ok: true, settlement };
}

/**
 * A settlement, written into the books of statements.
 *
 * **The month and the avenue are written once.** The row is found first, and
 * a second write replaces it rather than adding to it — so a statement that
 * is entered twice is still one statement.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {object} settlement the row to write
 * @returns {Promise<object>} the row on file
 */
export async function saveSettlement(supabase, settlement) {
  const checked = settlementFromRow(settlement);
  if (!checked.ok) throw new Error(checked.error);
  const row = checked.settlement;

  const { data: found, error: findError } = await supabase
    .from('platform_settlements')
    .select('id')
    .eq('month', row.month)
    .eq('avenue', row.avenue)
    .maybeSingle();
  if (findError) throw findError;

  const values = {
    month: row.month,
    avenue: row.avenue,
    orders: row.orders,
    cancelled: row.cancelled,
    sales: row.sales,
    fees: row.fees,
    discounts: row.discounts,
    ads: row.ads,
    total_deductions: row.totalDeductions,
    we_receive: row.weReceive,
    note: row.note,
    source: 'settlement',
    updated_at: new Date().toISOString(),
  };

  if (found) {
    const { data, error } = await supabase
      .from('platform_settlements')
      .update(values)
      .eq('id', found.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  const { data, error } = await supabase.from('platform_settlements').insert(values).select().single();
  if (error) {
    // Two people saving at the same moment — the unique key turns the second
    // one away, and the statement is still written once.
    if (error.code === '23505') {
      const { data: again, error: updateError } = await supabase
        .from('platform_settlements')
        .update(values)
        .eq('month', row.month)
        .eq('avenue', row.avenue)
        .select()
        .single();
      if (updateError) throw updateError;
      return again;
    }
    throw error;
  }
  return data;
}

/**
 * The settlements for a month, or for every month.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {string|null} monthKey the month, or null for every month
 * @returns {Promise<Array<object>>}
 */
export async function settlements(supabase, monthKey = null) {
  let query = supabase
    .from('platform_settlements')
    .select('*')
    .order('month')
    .order('avenue');
  if (monthKey) query = query.eq('month', monthKey);

  const { data, error } = await query;
  if (error) throw error;

  return (data || []).map((row) => ({
    id: row.id,
    month: String(row.month || ''),
    avenue: String(row.avenue || ''),
    name: avenueByKey(row.avenue)?.name || row.avenue,
    platform: avenueByKey(row.avenue)?.platform || 'swiggy',
    orders: Number(row.orders || 0),
    cancelled: Number(row.cancelled || 0),
    sales: Number(row.sales || 0),
    fees: Number(row.fees || 0),
    discounts: Number(row.discounts || 0),
    ads: Number(row.ads || 0),
    totalDeductions: Number(row.total_deductions || 0),
    weReceive: Number(row.we_receive || 0),
    note: row.note || null,
  }));
}

/**
 * The settlements of a month, added up for each platform.
 *
 * The two Swiggy avenues are one platform and one cost on the books, but the
 * avenues are kept apart here — the rates are very different and a blended
 * rate would hide that.
 *
 * @param {Array<object>} rows the settlements
 * @returns {Record<string, object>} one entry per platform
 */
export function byPlatform(rows) {
  const totals = {};
  for (const row of rows || []) {
    // The avenue decides the platform — the two Swiggy listings are both
    // Swiggy. A row that carries the platform itself is taken at its word.
    const platform = row.platform || avenueByKey(row.avenue)?.platform || 'swiggy';
    const entry = totals[platform] || {
      platform,
      sales: 0,
      fees: 0,
      discounts: 0,
      ads: 0,
      totalDeductions: 0,
      weReceive: 0,
      orders: 0,
      cancelled: 0,
      avenues: [],
    };
    entry.sales = round2(entry.sales + Number(row.sales || 0));
    entry.fees = round2(entry.fees + Number(row.fees || 0));
    entry.discounts = round2(entry.discounts + Number(row.discounts || 0));
    entry.ads = round2(entry.ads + Number(row.ads || 0));
    entry.totalDeductions = round2(entry.totalDeductions + Number(row.totalDeductions || 0));
    entry.weReceive = round2(entry.weReceive + Number(row.weReceive || 0));
    entry.orders += Number(row.orders || 0);
    entry.cancelled += Number(row.cancelled || 0);
    entry.avenues.push(row);
    totals[platform] = entry;
  }
  return totals;
}

/**
 * The share the platform took, as a percentage of what was sold.
 *
 * The base is **the platform's own sales figure** — the one its percentages
 * are of. Our own order ledger can read a little under it, and a rate worked
 * out against our figure would be a rate against something else.
 *
 * @param {number} taken what the platform took
 * @param {number} sold what the platform says was sold
 * @returns {number|null}
 */
export function settlementRate(taken, sold) {
  if (!sold) return null;
  return (Number(taken || 0) / Number(sold || 0)) * 100;
}
