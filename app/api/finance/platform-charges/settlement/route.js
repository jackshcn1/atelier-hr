/**
 * app/api/finance/platform-charges/settlement/route.js — the platform's own
 * settlement statement.
 *
 * **The statement is the record for what the platform took.** The owner pastes
 * the rows off the platform's settlement sheet, and they are read and checked
 * here: what was sold, less the deductions, must be what the platform paid,
 * and the three deductions must add up to the total. A row that does not add
 * up is a transcription error and is refused.
 *
 * **The charge is then worked out from the statement**, so it cannot be
 * mistyped — and the rate that goes with it is the platform's own, because
 * that is the figure its percentages are of.
 *
 * Reading needs `view_platform_charges` and writing needs
 * `manage_platform_charges`.
 */

import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';
import { financePeriod } from '../../../../../lib/financePeriod.js';
import {
  parseSettlementRows,
  saveSettlement,
  settlements,
} from '../../../../../lib/platformSettlements.js';
import { saveChargeFromSettlements } from '../../../../../lib/platformCharges.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req) {
  const { denied } = await requirePermission(req, 'view_platform_charges');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const asked = String(new URL(req.url).searchParams.get('month') || '').trim();
    const rows = await settlements(supabase, /^\d{4}-\d{2}$/.test(asked) ? asked : null);

    return Response.json({
      success: true,
      data: {
        month: asked || null,
        label: /^\d{4}-\d{2}$/.test(asked) ? financePeriod(asked).label : null,
        settlements: rows,
      },
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}

/**
 * Write the statement, and the charge that follows from it.
 */
export async function POST(req) {
  const { denied } = await requirePermission(req, 'manage_platform_charges');
  if (denied) return denied;

  try {
    const supabase = getSupabase();
    const body = await req.json().catch(() => ({}));

    const parsed = parseSettlementRows(body.rows || body.text || '');
    if (!parsed.ok) {
      return Response.json({ error: parsed.error, skipped: parsed.skipped || [] }, { status: 400 });
    }

    const written = [];
    for (const row of parsed.rows) {
      written.push(await saveSettlement(supabase, row));
    }

    // **The charge is worked out from the statement**, for every month the
    // statement covers.
    const months = [...new Set(parsed.rows.map((row) => row.month))];
    const charges = [];
    for (const month of months) {
      const done = await saveChargeFromSettlements(supabase, month);
      charges.push(...done);
    }

    return Response.json({
      success: true,
      data: {
        saved: written.length,
        skipped: parsed.skipped,
        charges: charges.length,
        months,
      },
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 400 });
  }
}
