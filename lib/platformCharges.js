/**
 * What the platforms take.
 *
 * Zomato and Swiggy sell the outlet's food, and they keep a share of every
 * order: the commission, the GST on the commission, and the delivery the
 * customer paid. **None of it was ever entered in the books.** The Finance
 * pages showed the whole sale as revenue and never charged the platform's
 * share as a cost, so the profit on the page was higher than the money that
 * reached the bank by the whole of it.
 *
 * ## The rule
 *
 *     what was sold on the platform  -  what the platform paid us  =  the cost
 *
 * The first half is the app's own — the order ledger knows what was sold on
 * Zomato and on Swiggy, and to the month, and the ledger is the authority for
 * what was sold. The second half is the platform's own settlement statement,
 * and that statement is the authority for what the platform took: it says
 * what it deducted and what it paid.
 *
 * **The month is the month the order was sold, not the month the money
 * arrived.** The platforms settle one to three weeks behind, so a month that
 * is charged when the money lands would put the cost in the wrong month —
 * and the same rule as every other cost in the books, which is that a cost
 * belongs to the month it was incurred (`lib/costPeriod.js`).
 *
 * ## Where it lives
 *
 * The platform's share is a cost, so it lives with the other costs in
 * `expenses` — one row per platform per month, keyed so a month is written
 * once and a correction replaces it rather than adding to it. Every Finance
 * page reads that table, so the cost shows up in the P&L, in Costs &
 * Expenses, in Month on Month and in the forecast without any of them
 * knowing where it came from.
 *
 * ## What the order ledger counts
 *
 * **Cancelled bills are left out**, the way the Executive Sales Summary
 * leaves them out, so the ledger and the report count the same trade.
 */

import { selectRows } from './supabaseServer.js';
import { monthWindow } from './financePeriod.js';
import { settlements, byPlatform, settlementRate } from './platformSettlements.js';

/**
 * The platforms the outlet sells on.
 *
 * The parent is the name the platform's money arrives under — ETERNAL
 * LIMITED is Zomato and BUNDL TECHNOLOGIES is Swiggy — so the two can be
 * told apart on a bank statement without anyone having to remember it.
 */
export const PLATFORMS = [
  { key: 'zomato', name: 'Zomato', parent: 'ETERNAL LIMITED' },
  { key: 'swiggy', name: 'Swiggy', parent: 'BUNDL TECHNOLOGIES' },
];

/** The key the platform's names are matched by. */
export const PLATFORM_KEYS = PLATFORMS.map((p) => p.key);

/** Where a platform charge is written down in `expenses`. */
export const CHARGE_SOURCE_PREFIX = 'platform_charge:';

/** The source a platform charge is written under. */
export const CHARGE_SOURCE = 'platform';

/**
 * A platform charge is a cost, **not a bill**.
 *
 * The platform has already taken its share — there is nothing owed to it —
 * so it does not belong on the Bills page, and it is not one of the bills on
 * record for the month. It has a page of its own.
 *
 * @param {object} row a row of the expenses table
 * @returns {boolean}
 */
export function isBill(row) {
  return String(row?.source || '') !== CHARGE_SOURCE;
}

/** The name of a platform, for a key. */
export function platformName(key) {
  const found = PLATFORMS.find((p) => p.key === key);
  return found ? found.name : String(key || '');
}

/**
 * The key a platform's charge for a month is written under.
 *
 * The key carries the platform and the month, so a month is written once:
 * a second write replaces the first, and it cannot add to it.
 *
 * @param {string} platform the platform's key
 * @param {string} monthKey the month, as 'YYYY-MM'
 * @returns {string}
 */
export function chargeSourceKey(platform, monthKey) {
  return `${CHARGE_SOURCE_PREFIX}${platform}:${monthKey}`;
}

/**
 * The platform and the month a charge belongs to, read back from its key.
 *
 * @param {string|null} sourceKey
 * @returns {{platform: string, month: string}|null}
 */
export function parseChargeSourceKey(sourceKey) {
  const text = String(sourceKey || '');
  if (!text.startsWith(CHARGE_SOURCE_PREFIX)) return null;
  const rest = text.slice(CHARGE_SOURCE_PREFIX.length);
  const cut = rest.lastIndexOf(':');
  if (cut < 1) return null;
  const platform = rest.slice(0, cut);
  const month = rest.slice(cut + 1);
  if (!PLATFORM_KEYS.includes(platform)) return null;
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  return { platform, month };
}

/**
 * What was sold on each platform, month by month.
 *
 * The order ledger is the authority for what was sold, so this is the number
 * the cost is measured against. It is worked out by Postgres itself — the
 * orders table runs to tens of thousands of rows and the ordinary API refuses
 * to add them up.
 *
 * @param {object} supabase a service-role client
 * @param {string|null} monthKey one month, as 'YYYY-MM', or null for every month
 * @returns {Promise<Object<string, {zomato: {orders: number, gross: number}, swiggy: {orders: number, gross: number}}>>}
 */
export async function platformSalesByMonth(supabase, monthKey = null) {
  const window = monthKey ? monthWindow(monthKey) : null;
  if (monthKey && !window) return {};

  // The days are the app's own calendar, worked out from a month key that has
  // already been checked, so what goes into the SQL is a date and never a
  // fragment of somebody's text.
  const windowClause = window
    ? `order_date >= '${window.start}T00:00:00+05:30'
       and order_date < date '${window.end}' + interval '1 day'`
    : `order_date >= '2026-01-01T00:00:00+05:30'`;

  const rows = await selectRows(supabase, `
    select to_char(order_date at time zone 'Asia/Kolkata', 'YYYY-MM') as month,
           coalesce(platform,'(none)') as platform,
           count(*)::int as orders,
           coalesce(sum(amount),0)::numeric as gross
    from public.customer_orders
    where ${windowClause}
      and coalesce(status,'') <> 'Cancelled'
      and platform in ('zomato','swiggy')
    group by 1, 2
  `);

  const byMonth = {};
  for (const row of rows) {
    const month = String(row.month || '');
    const key = String(row.platform || '').toLowerCase();
    if (!month || !PLATFORM_KEYS.includes(key)) continue;
    const entry = byMonth[month] || {};
    entry[key] = { orders: Number(row.orders || 0), gross: Number(row.gross || 0) };
    byMonth[month] = entry;
  }
  return byMonth;
}

/**
 * What was sold on each platform in a month.
 *
 * @param {object} supabase a service-role client
 * @param {string} monthKey the month, as 'YYYY-MM'
 * @returns {Promise<{zomato: {orders: number, gross: number}, swiggy: {orders: number, gross: number}}>}
 */
export async function platformSalesForMonth(supabase, monthKey) {
  const empty = { orders: 0, gross: 0 };
  const result = { zomato: { ...empty }, swiggy: { ...empty } };
  const byMonth = await platformSalesByMonth(supabase, monthKey);
  const entry = byMonth[monthKey];
  if (!entry) return result;
  for (const key of PLATFORM_KEYS) {
    if (entry[key]) result[key] = entry[key];
  }
  return result;
}

/**
 * The charges on file for a month.
 *
 * The rows are fetched **by their keys**, so the database goes to the index
 * on the key and stops there — the expenses table holds thousands of rows
 * and a scan of it for "the ones that are a platform charge" is a slow way
 * to ask.
 *
 * @param {object} supabase a service-role client
 * @param {string} monthKey the month, as 'YYYY-MM'
 * @returns {Promise<Array<object>>} one row per platform
 */
export async function platformChargesForMonth(supabase, monthKey) {
  return platformCharges(supabase, [monthKey]);
}

/**
 * The charges on file, for the months asked for.
 *
 * @param {object} supabase a service-role client
 * @param {string[]} monthKeys the months, as 'YYYY-MM'
 * @returns {Promise<Array<object>>}
 */
export async function platformCharges(supabase, monthKeys = []) {
  const keys = [];
  for (const month of monthKeys || []) {
    for (const platform of PLATFORM_KEYS) keys.push(chargeSourceKey(platform, month));
  }
  if (!keys.length) return [];

  const { data, error } = await supabase
    .from('expenses')
    .select('id, amount, category, vendor_name, invoice_number, description, source_key, created_at')
    .in('source_key', keys);
  if (error) throw error;

  return (data || [])
    .map((row) => {
      const parsed = parseChargeSourceKey(row.source_key);
      if (!parsed) return null;
      return {
        id: row.id,
        platform: parsed.platform,
        month: parsed.month,
        amount: Number(row.amount || 0),
        category: row.category,
        vendor_name: row.vendor_name,
        invoice_number: row.invoice_number,
        description: row.description,
        source_key: row.source_key,
        created_at: row.created_at,
      };
    })
    .filter(Boolean);
}

/**
 * The share the platform took, as a percentage of what was sold.
 *
 * @param {number} taken what the platform took
 * @param {number} gross what was sold on it
 * @returns {number|null} the percentage, or null when nothing was sold
 */
export function takeRate(taken, gross) {
  if (!gross) return null;
  return (Number(taken || 0) / Number(gross)) * 100;
}

/**
 * How a month's platform charges stand.
 *
 * The point of this is the **honesty about what is missing**: a month whose
 * platform sold and whose charge is not on file shows a profit that is too
 * high, and the page has to say so rather than let the reader believe it.
 *
 * @param {{sales: object, charges: Array<object>}} summary
 * @returns {{state: string, detail: string, missing: string, platforms: Array<object>}}
 */
export function platformChargeReadiness(summary) {
  const sales = summary?.sales || {};
  const charges = summary?.charges || [];
  // **The platform's own statement, when there is one.** It says what was
  // sold and what the platform took — and the rate is worked out against the
  // platform's own sales, because that is the figure its percentages are of.
  const statements = summary?.settlements || {};

  // A platform is on the page if our ledger says something was sold on it, or
  // if the platform's own statement says so.
  const keys = [...new Set([...PLATFORM_KEYS.filter((key) => Number(sales[key]?.gross || 0) > 0), ...Object.keys(statements)])];

  const platforms = keys.map((key) => {
    const charge = charges.find((c) => c.platform === key) || null;
    const gross = Number(sales[key]?.gross || 0);
    const taken = charge ? Number(charge.amount || 0) : 0;
    const statement = statements[key] || null;
    const base = statement ? Number(statement.sales || 0) : gross;

    return {
      platform: key,
      name: platformName(key),
      orders: Number(sales[key]?.orders || 0),
      gross,
      taken,
      // The rate is against the platform's own sales when its statement is on
      // file, and against our ledger when it is not.
      rate: charge ? (statement ? settlementRate(taken, base) : takeRate(taken, gross)) : null,
      onFile: !!charge,
      sourceKey: charge?.source_key || null,
      invoiceNumber: charge?.invoice_number || null,
      note: charge?.description || null,
      // **The platform's own statement, and how it stands against our books.**
      statement: statement
        ? {
            sales: Number(statement.sales || 0),
            fees: Number(statement.fees || 0),
            discounts: Number(statement.discounts || 0),
            ads: Number(statement.ads || 0),
            totalDeductions: Number(statement.totalDeductions || 0),
            weReceive: Number(statement.weReceive || 0),
            orders: Number(statement.orders || 0),
            cancelled: Number(statement.cancelled || 0),
            rate: settlementRate(statement.totalDeductions, statement.sales),
            avenues: (statement.avenues || []).map((row) => ({
              key: row.avenue,
              name: row.name,
              sales: Number(row.sales || 0),
              // **The three parts of what the platform took.** Without them the
              // page would show a total with nothing under it.
              fees: Number(row.fees || 0),
              discounts: Number(row.discounts || 0),
              ads: Number(row.ads || 0),
              totalDeductions: Number(row.totalDeductions || 0),
              weReceive: Number(row.weReceive || 0),
              orders: Number(row.orders || 0),
              rate: settlementRate(row.totalDeductions, row.sales),
            })),
          }
        : null,
      // **What the platform says was sold, against what our ledger says.**
      // The orders are the same orders; the money is not always the same
      // money, and the difference is named rather than hidden.
      salesDifference: statement ? Math.round((Number(statement.sales || 0) - gross) * 100) / 100 : null,
    };
  });

  const missing = platforms.filter((p) => !p.onFile);

  if (!platforms.length) {
    return {
      state: 'ok',
      detail: 'Nothing sold on the platforms this month',
      missing: '',
      platforms,
    };
  }
  if (!missing.length) {
    const total = platforms.reduce((s, p) => s + p.taken, 0);
    return {
      state: 'ok',
      detail: `On file for ${platforms.map((p) => p.name).join(' and ')} — ₹${Math.round(total).toLocaleString('en-IN')} taken`,
      missing: '',
      platforms,
    };
  }
  if (missing.length === platforms.length) {
    return {
      state: 'empty',
      detail: 'Nothing on file',
      missing: `What ${platforms.map((p) => p.name).join(' and ')} took from the orders sold on them is not on file for this month, so the profit shown is too high.`,
      platforms,
    };
  }
  return {
    state: 'pending',
    detail: `On file for ${platforms.filter((p) => p.onFile).map((p) => p.name).join(' and ')}`,
    missing: `What ${missing.map((p) => p.name).join(' and ')} took is not on file for this month, so the profit shown is too high.`,
    platforms,
  };
}

/**
 * The months, month by month, and the share the platform took in each.
 *
 * The rate is the app's own history — what the platform took against what
 * the order ledger says was sold on it — so a month whose entry looks odd
 * can be seen to be odd, against the months around it. Nothing about the
 * bank is in here: every number comes from the order ledger and from what
 * the platform's own statement said.
 *
 * @param {Array<object>} summaries the rows from `platformChargeSummaries`
 * @returns {Array<object>} one row per platform per month
 */
export function platformHistoryRows(summaries) {
  const rows = [];
  for (const summary of summaries || []) {
    for (const platform of summary.readiness?.platforms || []) {
      if (!platform.onFile) continue;
      rows.push({
        platform: platform.platform,
        name: platform.name,
        month: summary.month,
        gross: platform.gross,
        // **What the platform says was sold**, when its statement is on file.
        // The rate is worked out against this figure, so the row carries it —
        // a rate beside the wrong base would be a rate against something else.
        sold: platform.statement ? platform.statement.sales : null,
        taken: platform.taken,
        rate: platform.rate,
      });
    }
  }
  return rows.sort((a, b) =>
    a.month === b.month ? a.platform.localeCompare(b.platform) : a.month.localeCompare(b.month),
  );
}

/**
 * The months, month by month, and the share the platform took in each.
 *
 * @param {object} supabase a service-role client
 * @returns {Promise<Array<object>>} one row per platform per month
 */
export async function platformRateHistory(supabase) {
  return platformHistoryRows(await platformChargeSummaries(supabase));
}

/**
 * The share the platform usually takes, from the months on file.
 *
 * @param {Array<object>} rows the rows from `platformRateHistory`
 * @param {string} platform the platform's key
 * @returns {{median: number|null, count: number}}
 */
export function typicalTakeRate(rows, platform) {
  const rates = (rows || [])
    .filter((row) => row.platform === platform && Number.isFinite(row.rate))
    .map((row) => row.rate)
    .sort((a, b) => a - b);
  if (!rates.length) return { median: null, count: 0 };
  const mid = Math.floor(rates.length / 2);
  const median = rates.length % 2 ? rates[mid] : (rates[mid - 1] + rates[mid]) / 2;
  return { median, count: rates.length };
}

/**
 * Write a platform's charge for a month into the books.
 *
 * The cost is written as a cost, with the month it belongs to as its period,
 * and keyed so a second write replaces the first. A correction is a
 * correction — the month's cost is the month's cost — so nothing is added to
 * a month that already has one.
 *
 * @param {object} supabase a service-role client
 * @param {{platform: string, monthKey: string, amount: number, gross?: number,
 *          note?: string, invoiceNumber?: string, createdBy?: string}} input
 * @returns {Promise<object>} the row on file
 */
export async function savePlatformCharge(supabase, input) {
  const platform = String(input?.platform || '');
  const monthKey = String(input?.monthKey || '');
  if (!PLATFORM_KEYS.includes(platform)) throw new Error('That platform is not one of ours.');
  if (!/^\d{4}-\d{2}$/.test(monthKey)) throw new Error('That month is not a month.');

  const amount = Math.round(Number(input?.amount || 0) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 0) throw new Error('The amount is not an amount.');
  if (amount === 0) throw new Error('The platform took nothing? Then there is nothing to write down.');

  const window = monthWindow(monthKey);
  if (!window) throw new Error('That month is not a month.');

  const name = platformName(platform);
  const gross = Number(input?.gross || 0);
  const rate = takeRate(amount, gross);
  const sourceKey = chargeSourceKey(platform, monthKey);

  const row = {
    category: `${name} commission`,
    cost_type: 'variable',
    entry_type: 'actual',
    status: 'posted',
    amount,
    debit_note: 0,
    vendor_name: name,
    invoice_number: input?.invoiceNumber || null,
    invoice_date: window.end,
    description:
      input?.note ||
      (gross
        ? `What ${name} took from the orders sold on it in ${monthKey}. Sold ${Math.round(gross).toLocaleString('en-IN')}, took ${Math.round(amount).toLocaleString('en-IN')} (${rate.toFixed(1)}%).`
        : `What ${name} took from the orders sold on it in ${monthKey}.`),
    payment_status: 'paid',
    // **The day the money moved is not known here.** The platform takes its
    // share when it settles, which is one to three weeks after the orders —
    // and a day that is not known is left empty rather than invented.
    payment_date: null,
    period_start: window.start,
    period_end: window.end,
    period_source: 'invoice',
    source: CHARGE_SOURCE,
    source_key: sourceKey,
    created_by: input?.createdBy || null,
  };

  const COLUMNS = 'id, amount, category, vendor_name, invoice_number, description, source_key';

  // **The month's charge is written once.** The row is found first, and a
  // second write replaces it rather than adding to it — so the month's cost
  // is the month's cost.
  const { data: found, error: findError } = await supabase
    .from('expenses')
    .select('id')
    .eq('source_key', sourceKey)
    .maybeSingle();
  if (findError) throw findError;

  if (found) {
    const { data, error } = await supabase
      .from('expenses')
      .update({ ...row, created_by: undefined, updated_at: new Date().toISOString() })
      .eq('id', found.id)
      .select(COLUMNS)
      .single();
    if (error) throw error;
    return {
      id: data.id,
      platform,
      month: monthKey,
      amount: Number(data.amount || 0),
      category: data.category,
      vendor_name: data.vendor_name,
      invoice_number: data.invoice_number,
      description: data.description,
      source_key: data.source_key,
    };
  }

  const { data, error } = await supabase
    .from('expenses')
    .insert(row)
    .select(COLUMNS)
    .single();
  if (error) {
    // **Two people saving at the same moment.** The unique index on the key
    // turns the second one away, so the month's charge is still written
    // once — the second write simply replaces the first.
    if (error.code === '23505') {
      const { data: again, error: updateError } = await supabase
        .from('expenses')
        .update({ ...row, updated_at: new Date().toISOString() })
        .eq('source_key', sourceKey)
        .select(COLUMNS)
        .single();
      if (updateError) throw updateError;
      return {
        id: again.id,
        platform,
        month: monthKey,
        amount: Number(again.amount || 0),
        category: again.category,
        vendor_name: again.vendor_name,
        invoice_number: again.invoice_number,
        description: again.description,
        source_key: again.source_key,
      };
    }
    throw error;
  }

  return {
    id: data.id,
    platform,
    month: monthKey,
    amount: Number(data.amount || 0),
    category: data.category,
    vendor_name: data.vendor_name,
    invoice_number: data.invoice_number,
    description: data.description,
    source_key: data.source_key,
  };
}

/**
 * The month's charges, what was sold, and how the two stand.
 *
 * @param {object} supabase a service-role client
 * @param {string} monthKey the month, as 'YYYY-MM'
 * @returns {Promise<object>}
 */
export async function platformChargeSummary(supabase, monthKey) {
  const [sales, charges, statements] = await Promise.all([
    platformSalesForMonth(supabase, monthKey),
    platformChargesForMonth(supabase, monthKey),
    settlements(supabase, monthKey),
  ]);
  const summary = { sales, charges, settlements: byPlatform(statements) };
  return { ...summary, readiness: platformChargeReadiness(summary) };
}

/**
 * Every month's charges and what was sold on them, for a span of months.
 *
 * @param {object} supabase a service-role client
 * @param {string[]|null} monthKeys the months, or null for every month
 * @returns {Promise<Array<object>>}
 */
export async function platformChargeSummaries(supabase, monthKeys = null) {
  const [sales, statements] = await Promise.all([
    platformSalesByMonth(supabase),
    settlements(supabase),
  ]);
  const months = monthKeys && monthKeys.length
    ? monthKeys
    // **A month the platforms have settled for is a month on the page**, even
    // if our own ledger has nothing on it — the statement is the record, and
    // a month with a statement and no orders of ours is still a month to look
    // at.
    : [...new Set([...Object.keys(sales), ...statements.map((row) => row.month)])].sort();
  const charges = await platformCharges(supabase, months);
  return months.map((month) => {
    const summary = {
      month,
      sales: sales[month] || {},
      charges: charges.filter((row) => row.month === month),
      settlements: byPlatform(statements.filter((row) => row.month === month)),
    };
    return { ...summary, readiness: platformChargeReadiness(summary) };
  });
}

/**
 * The month's charges, written from the platform's own settlement.
 *
 * **The settlement is the record, so the charge is worked out from it** — what
 * the platform took, on the platform's own figure of what was sold. It is not
 * typed in by hand, so it cannot be mistyped, and the rate that goes with it
 * is the platform's own.
 *
 * The two Swiggy listings are one platform and one cost on the books, so the
 * Swiggy charge is the two of them added up — but the description says how it
 * was made up, because the two rates are very different.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {string} monthKey the month, as 'YYYY-MM'
 * @returns {Promise<Array<object>>} the charges written
 */
export async function saveChargeFromSettlements(supabase, monthKey) {
  const rows = await settlements(supabase, monthKey);
  if (!rows.length) throw new Error('There is no settlement statement for this month.');

  const totals = byPlatform(rows);
  const written = [];

  for (const [platform, entry] of Object.entries(totals)) {
    if (!entry.totalDeductions) continue;
    const name = platformName(platform);
    const rate = settlementRate(entry.totalDeductions, entry.sales);
    // **The split is named only where there is one to name.** Swiggy carries
    // two listings and its charge is the two of them added up, so the
    // description says how it was made up; a platform with one listing would
    // only be repeating itself.
    const avenues = entry.avenues || [];
    const split = avenues.length > 1
      ? avenues
          .map((row) => `${row.name} sold ${Math.round(row.sales).toLocaleString('en-IN')} and took ${Math.round(row.totalDeductions).toLocaleString('en-IN')}`)
          .join('; ') + '. '
      : '';

    const writtenRow = await savePlatformCharge(supabase, {
      platform,
      monthKey,
      amount: entry.totalDeductions,
      gross: entry.sales,
      note: (
        `What ${name} took from the orders sold on it in ${monthKey}. ` +
        `Sold ${Math.round(entry.sales).toLocaleString('en-IN')}, took ${Math.round(entry.totalDeductions).toLocaleString('en-IN')} (${rate.toFixed(1)}%). ` +
        split
      ).trim(),
    });
    written.push(writtenRow);
  }

  return written;
}

/**
 * How a span of months stands on the platform's share.
 *
 * The same honesty as a single month: a month whose charge is not on file
 * shows a profit that is too high, and the page has to say so.
 *
 * @param {Array<object>} summaries the rows from `platformChargeSummaries`
 * @returns {{state: string, detail: string, missing: string}}
 */
export function platformChargeRangeReadiness(summaries) {
  const withSales = (summaries || []).filter((s) => s.readiness.platforms.length > 0);
  if (!withSales.length) {
    return { state: 'ok', detail: 'Nothing sold on the platforms in these months', missing: '' };
  }
  const notOnFile = withSales.filter((s) => s.readiness.state !== 'ok');
  if (!notOnFile.length) {
    return {
      state: 'ok',
      detail: `On file for all ${withSales.length} month${withSales.length === 1 ? '' : 's'}`,
      missing: '',
    };
  }
  return {
    state: notOnFile.length === withSales.length ? 'empty' : 'pending',
    detail: `On file for ${withSales.length - notOnFile.length} of ${withSales.length} months`,
    missing: `What the platforms took from the orders sold on them is not on file for ${notOnFile.length} of the ${withSales.length} months, so the profit shown is too high.`,
  };
}
