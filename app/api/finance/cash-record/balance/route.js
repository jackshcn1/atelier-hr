import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';
import { monthWindow } from '../../../../../lib/financePeriod.js';
import { readBalances } from '../../../../../lib/cashRecord.js';

// The bank balance, one number a month.
//
// **The statement never comes into the app.** The owner reads the closing
// balance off the statement for the month and writes it here — one number,
// one row, and the months chain: the balance at the end of one month is the
// opening balance of the next.
//
// Writing the same month again replaces the figure, so a wrong number is put
// right by writing it once more — and it can be taken out altogether.

/**
 * The month a balance is for, checked.
 *
 * The month is the month the balance is the balance at the end of, as
 * 'YYYY-MM'. A key that is not a real month is refused rather than written.
 *
 * @param {string} value
 * @returns {string|null}
 */
export function balanceMonth(value) {
  const text = String(value || '').trim();
  if (!/^\d{4}-\d{2}$/.test(text)) return null;
  return monthWindow(text) ? text : null;
}

export async function GET(request) {
  const { denied } = await requirePermission(request, 'view_cash_record');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const balances = await readBalances(supabase);

    return Response.json({
      success: true,
      data: {
        balances: Object.values(balances)
          .map((row) => ({
            month: String(row.month || ''),
            balance: Number(row.balance || 0),
            note: row.note || null,
            enteredAt: row.entered_at || null,
          }))
          .sort((a, b) => a.month.localeCompare(b.month)),
      },
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

/**
 * Enter the bank balance for a month.
 *
 * The same month written again replaces the figure — so this is also how a
 * wrong number is put right.
 */
export async function POST(request) {
  const { profile, denied } = await requirePermission(request, 'manage_cash_record');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const body = await request.json().catch(() => ({}));

    const month = balanceMonth(body.month);
    if (!month) {
      return Response.json({ success: false, error: 'Give a real month.' }, { status: 400 });
    }

    // The bank can be overdrawn, so a negative balance is a real balance.
    const amount = Number(body.balance);
    if (!Number.isFinite(amount)) {
      return Response.json({ success: false, error: 'Give the balance as a number.' }, { status: 400 });
    }

    const note = String(body.note || '').trim() || null;

    const { data, error } = await supabase
      .from('cash_balances')
      .upsert(
        [
          {
            month,
            balance: Math.round(amount * 100) / 100,
            note,
            entered_by: profile?.id || null,
            entered_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
        { onConflict: 'month' },
      )
      .select()
      .single();

    if (error) throw error;
    return Response.json({ success: true, data });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

/** Take a balance out of the record. */
export async function DELETE(request) {
  const { denied } = await requirePermission(request, 'manage_cash_record');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const params = new URL(request.url).searchParams;
    const body = await request.json().catch(() => ({}));
    const month = balanceMonth(params.get('month') || body.month);
    if (!month) {
      return Response.json({ success: false, error: 'Give a real month.' }, { status: 400 });
    }

    const { error } = await supabase.from('cash_balances').delete().eq('month', month);
    if (error) throw error;

    return Response.json({ success: true });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
