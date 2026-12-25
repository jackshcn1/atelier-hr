import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { financePeriod } from '../../../../lib/financePeriod.js';
import { currentPosition } from '../../../../lib/financePosition.js';
import { can } from '../../../../lib/permissions.js';
import {
  CASH_KINDS,
  CASH_MODES,
  cashRecord,
  ownCategories,
  ownLineFrom,
  readBalances,
} from '../../../../lib/cashRecord.js';

// The cash record — where the money was in the month, and what the bank says.
//
// The record is read from the books on every call: **the bills that were paid,
// the salary that went out, the day's card and UPI takings, and the owner's own
// lines.** Nothing is copied into a table of its own, so the record is as
// current as the books are.
//
// The owner's own lines are the movements the books cannot know about — a
// platform's payout, a transfer, the money that came through for somebody else.
// They live in `cashflow_transactions`, and they are the only thing this route
// writes.

export async function GET(request) {
  const { profile, denied } = await requirePermission(request, 'view_cash_record');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const params = new URL(request.url).searchParams;
    const period = financePeriod(params.get('month'));

    const [record, position, balances, inflowCategories, outflowCategories] = await Promise.all([
      cashRecord(supabase, period),
      currentPosition(supabase),
      readBalances(supabase),
      ownCategories(supabase, 'inflow'),
      ownCategories(supabase, 'outflow'),
    ]);

    return Response.json({
      success: true,
      data: {
        ...record,
        kinds: CASH_KINDS,
        modes: CASH_MODES,
        // The kinds the owner has used before, so the field offers what has
        // been entered in the past rather than a list that goes stale. The
        // two ways the money can go are kept apart.
        categories: { inflow: inflowCategories, outflow: outflowCategories },
        // The months a balance is on file for — so the page can say which one
        // is missing.
        balances: Object.values(balances)
          .map((row) => ({
            month: String(row.month || ''),
            balance: Number(row.balance || 0),
            enteredAt: row.entered_at || null,
          }))
          .sort((a, b) => a.month.localeCompare(b.month)),
        // The money owed by customers — expected to come in, not cash in hand.
        receivables: position.receivables,
        // What this person may change on the page.
        canEdit: can(profile, 'manage_cash_record'),
      },
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

/**
 * Add one of the owner's own lines.
 *
 * The columns a person may fill in are named here, so a field the table does
 * not have can never reach the insert.
 */
export async function POST(request) {
  const { denied } = await requirePermission(request, 'manage_cash_record');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const body = await request.json().catch(() => ({}));
    const checked = ownLineFrom(body);
    if (!checked.ok) {
      return Response.json({ success: false, error: checked.error }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('cashflow_transactions')
      .insert([
        {
          type: checked.line.type,
          description: checked.line.description,
          category: checked.line.category,
          amount: checked.line.amount,
          date: checked.line.date,
          mode: checked.line.mode,
          reference: checked.line.reference,
        },
      ])
      .select()
      .single();

    if (error) throw error;
    return Response.json({ success: true, data });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

/** Correct one of the owner's own lines. */
export async function PATCH(request) {
  const { denied } = await requirePermission(request, 'manage_cash_record');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const body = await request.json().catch(() => ({}));
    const id = String(body.id || '').trim();
    if (!id) {
      return Response.json({ success: false, error: 'Which line?' }, { status: 400 });
    }

    const checked = ownLineFrom(body);
    if (!checked.ok) {
      return Response.json({ success: false, error: checked.error }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('cashflow_transactions')
      .update({
        type: checked.line.type,
        description: checked.line.description,
        category: checked.line.category,
        amount: checked.line.amount,
        date: checked.line.date,
        mode: checked.line.mode,
        reference: checked.line.reference,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return Response.json({ success: true, data });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}

/**
 * Take one of the owner's own lines out of the record.
 *
 * **A correction comes with removal too** — the owner said so about the petty
 * float, and it holds here: a line that was never a movement of money should
 * not sit in the record being counted.
 */
export async function DELETE(request) {
  const { denied } = await requirePermission(request, 'manage_cash_record');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const params = new URL(request.url).searchParams;
    const body = await request.json().catch(() => ({}));
    const id = String(params.get('id') || body.id || '').trim();
    if (!id) {
      return Response.json({ success: false, error: 'Which line?' }, { status: 400 });
    }

    const { error } = await supabase.from('cashflow_transactions').delete().eq('id', id);
    if (error) throw error;

    return Response.json({ success: true });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
