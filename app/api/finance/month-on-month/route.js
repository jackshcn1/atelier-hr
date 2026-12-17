import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { financePeriod, monthHasEnded } from '../../../../lib/financePeriod.js';
import { monthsOnRecord } from '../../../../lib/financeRange.js';
import { monthOverMonth } from '../../../../lib/monthOnMonth.js';

// One month against the month before it.
//
// The months that can be compared are the ones that have **ended**. A month
// that is still running would be measured against a full one, and the numbers
// would be saying nothing — that is what the Costs & Expenses page is for.
//
// The costs come from `lib/monthOnMonth.js`, which counts them the way the P&L
// counts them, so the two pages can never disagree about a month.
export async function GET(req) {
  const { denied } = await requirePermission(req, 'view_finance');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const params = new URL(req.url).searchParams;
    const asked = params.get('month');

    const currentKey = financePeriod().key;
    const available = (await monthsOnRecord(supabase, currentKey)).filter((key) =>
      monthHasEnded(key)
    );

    // A month that has not ended is not a month this page can answer for, so
    // the page falls back to the last one it can.
    const wanted = asked && available.includes(asked) ? asked : available[0] || null;

    if (!wanted) {
      return Response.json({
        success: true,
        data: { empty: true, availableMonths: [] },
      });
    }

    const data = await monthOverMonth(supabase, financePeriod(wanted));

    return Response.json({
      success: true,
      data: { ...data, availableMonths: available },
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
