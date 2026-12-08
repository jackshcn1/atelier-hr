import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { financePeriod } from '../../../../lib/financePeriod.js';
import { currentPosition } from '../../../../lib/financePosition.js';

// Cashflow is a calendar-month statement, like every other finance metric.
// The transactions of the month are returned, and the totals the page shows
// are the month's totals — not the totals of every transaction ever recorded.
export async function GET(request) {
  const { error: denied } = await requirePermission(request, 'view_cashflow');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const params = new URL(request.url).searchParams;
    const period = financePeriod(params.get('month'));

    const { data, error } = await supabase
      .from('cashflow_transactions')
      .select('*')
      .gte('date', period.start)
      .lte('date', period.end)
      .order('date', { ascending: false })
      .limit(200);

    if (error) throw error;

    const transactions = data || [];
    const totalInflow = transactions
      .filter(t => t.type === 'inflow')
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);
    const totalOutflow = transactions
      .filter(t => t.type === 'outflow')
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);

    // The money owed by customers.
    //
    // These are the invoices that are still open — money that is expected to
    // come in but has not. They are not cash movements, so they sit beside
    // the transactions rather than inside them.
    //
    // They are also a balance rather than a month's flow, so they are not
    // scoped to the month on the picker: an invoice open in March is still
    // open now, and the page says where things stand as of the last pull.
    const { receivables } = await currentPosition(supabase);

    return Response.json({
      success: true,
      data: {
        transactions,
        period: {
          key: period.key,
          label: period.label,
          start: period.start,
          end: period.end,
          through: period.through,
          isCurrentMonth: period.isCurrentMonth,
        },
        totals: {
          inflow: totalInflow,
          outflow: totalOutflow,
          net: totalInflow - totalOutflow,
        },
        receivables,
      },
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  const { error: denied } = await requirePermission(request, 'view_cashflow');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const body = await request.json();
    const { data, error } = await supabase
      .from('cashflow_transactions')
      .insert([body])
      .select();

    if (error) throw error;

    return Response.json({ success: true, data: data[0] });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}