/**
 * app/api/finance/platform-charges/route.js — what the platforms take.
 *
 * The page reads the month's figures and writes the month's charge. The rule
 * it follows lives in `lib/platformCharges.js`, so the page, this route and
 * the checks cannot disagree about it.
 *
 * **Reading** needs `view_platform_charges` and **writing** needs
 * `manage_platform_charges` — the same shape as every other feature: read and
 * write are two separate powers.
 */

import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { financePeriod } from '../../../../lib/financePeriod.js';
import {
  PLATFORMS,
  platformChargeReadiness,
  platformChargeSummaries,
  platformHistoryRows,
  platformSalesForMonth,
  savePlatformCharge,
  typicalTakeRate,
} from '../../../../lib/platformCharges.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The month asked for, or the month on the clock. */
function monthFrom(req) {
  const asked = String(new URL(req.url).searchParams.get('month') || '').trim();
  if (/^\d{4}-\d{2}$/.test(asked)) {
    const period = financePeriod(asked);
    return period.key === asked ? asked : financePeriod().key;
  }
  return financePeriod().key;
}

export async function GET(req) {
  const { denied } = await requirePermission(req, 'view_platform_charges');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const monthKey = monthFrom(req);

    // Every month at once — what was sold on each platform, and what each
    // platform has charged. The months on file and the rate on file come
    // from the same read, so the page cannot show a figure the month does
    // not agree with.
    const summaries = await platformChargeSummaries(supabase);
    const summary =
      summaries.find((s) => s.month === monthKey) || {
        month: monthKey,
        sales: {},
        charges: [],
        readiness: platformChargeReadiness({ sales: {}, charges: [] }),
      };
    const history = platformHistoryRows(summaries);

    return Response.json({
      success: true,
      data: {
        month: monthKey,
        label: financePeriod(monthKey).label,
        ...summary,
        // The months worth offering: the ones with something sold on a
        // platform, because those are the ones with something to charge.
        months: summaries
          .filter((s) => s.readiness.platforms.length > 0)
          .map((s) => s.month),
        history,
        typical: Object.fromEntries(
          PLATFORMS.map((p) => [p.key, typicalTakeRate(history, p.key)]),
        ),
      },
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req) {
  const { profile, denied } = await requirePermission(req, 'manage_platform_charges');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const body = await req.json().catch(() => ({}));

    const monthKey = String(body.month || '').trim();
    const platform = String(body.platform || '').trim();
    const amount = Number(body.amount);
    if (!/^\d{4}-\d{2}$/.test(monthKey)) {
      return Response.json({ error: 'That month is not a month.' }, { status: 400 });
    }

    // What was sold on that platform that month — the app's own figure, and
    // the number the cost is measured against.
    const sales = await platformSalesForMonth(supabase, monthKey);
    const gross = Number(sales?.[platform]?.gross || 0);

    const saved = await savePlatformCharge(supabase, {
      platform,
      monthKey,
      amount,
      gross,
      note: typeof body.note === 'string' ? body.note.trim() : '',
      invoiceNumber: typeof body.invoiceNumber === 'string' ? body.invoiceNumber.trim() : '',
      createdBy: profile?.id || null,
    });

    return Response.json({ success: true, data: saved });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 400 });
  }
}
