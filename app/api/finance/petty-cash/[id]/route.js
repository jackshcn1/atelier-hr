import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';

// One entry of the petty cash ledger.
//
// **The printable voucher reads this.** The id is the only thing the request
// carries, and it is looked up in the ledger — so it can only ever answer
// about an entry that is on the books.

export async function GET(request, { params }) {
  const { denied } = await requirePermission(request, 'enter_bills');
  if (denied) return denied;

  try {
    const { id } = await params;

    const { data, error } = await getSupabase()
      .from('petty_cash_ledger')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;

    if (!data) {
      return Response.json(
        { success: false, error: 'That entry is not in the petty cash ledger.' },
        { status: 404 },
      );
    }

    return Response.json({ success: true, data });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
