/**
 * app/api/reorder/route.js — the re-ordering layer.
 *
 * ## What this is
 *
 * The suggested order for the things we buy: **how much of each one should be
 * on its way to us right now**, worked out from what we use, what is in the
 * rack, how long the vendor takes, and how the days of the week and the
 * months of the year differ.
 *
 * Every line carries its working, and the working is what makes the number
 * worth acting on.
 *
 * ## What this is not
 *
 * **Nothing is ordered by this route.** A line here is a suggestion. The
 * counter head approves it, and only then is it a purchase order — and only
 * then is it pushed into Petpooja, where the vendor sees it and where the
 * bill that comes back can point at it.
 *
 * ## The actions
 *
 *   GET     the suggested order, grouped by vendor
 *   POST    draft     make a draft purchase order out of a vendor's lines
 *           approve   a person signs the draft off
 *           assign   say that a vendor supplies a pack
 *           unassign take it back
 *           vendor   the vendor's lead time, pack size and contact details
 */
import { requirePermission } from '../../../lib/access.js';
import { can } from '../../../lib/permissions.js';
import { getSupabase } from '../../../lib/supabaseServer.js';
import { actorFromRequest } from '../../../lib/actor.js';
import { buildSuggestion, isoDay, readStock, stockKey } from '../../../lib/reorderStore.js';

const DRAFT_STATUSES = ['draft', 'approved', 'pushed', 'received', 'cancelled'];

/**
 * GET — the suggested order.
 */
export async function GET(request) {
  const { denied, profile } = await requirePermission(request, 'view_reorder');
  if (denied) return denied;

  try {
    const params = new URL(request.url).searchParams;
    const date = params.get('date') || isoDay(new Date());
    const window = Number(params.get('window') || 90);

    const supabase = getSupabase();
    const suggestion = await buildSuggestion(supabase, {
      date,
      windowDays: Number.isFinite(window) && window >= 14 && window <= 365 ? window : 90,
    });

    // The drafts that are open, so the page can say what is already on its way.
    const { data: drafts, error } = await supabase
      .from('reorder_drafts')
      .select('id, vendor_id, status, notes, created_at, approved_at, approved_by_name, petpooja_po_number, petpooja_po_id')
      .in('status', ['draft', 'approved', 'pushed'])
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);

    // **The lines of each draft**, so a person can read what they are about to
    // approve — or push — without going somewhere else to find it.
    const draftIds = (drafts || []).map((d) => d.id);
    let draftLines = [];
    if (draftIds.length) {
      const { data: lines, error: linesError } = await supabase
        .from('reorder_draft_lines')
        .select('draft_id, item_name, unit, suggested_qty, line_total')
        .in('draft_id', draftIds);
      if (linesError) throw new Error(linesError.message);
      draftLines = lines || [];
    }

    // The packs that can be handed to a vendor.
    //
    // **The shortlist is the things that actually move.** A raw material used
    // twice in seven months is not a pack anybody re-orders, and a list of
    // five hundred of them would be a list nobody would work through. So the
    // list is the things with a stock figure and a history — the packs on the
    // shelf — busiest first.
    const packs = await listPacks(supabase, suggestion.from, suggestion.to);

    return Response.json({
      ok: true,
      suggestion,
      drafts: (drafts || []).map((draft) => ({
        ...draft,
        lines: draftLines.filter((line) => line.draft_id === draft.id),
      })),
      packs,
      // **The page draws the controls the person is allowed to use.** Reading
      // the re-order is open; making an order is the counter head's, and the
      // page is told which it is rather than guessing from a failed request.
      can_write: can(profile, 'manage_reorder'),
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}

/**
 * The packs a person can assign to a vendor.
 *
 * @param {object} supabase
 * @param {string} fromDay
 * @param {string} toDay
 * @returns {Promise<Array<object>>}
 */
async function listPacks(supabase, fromDay, toDay) {
  // **The rows are read a page at a time.** A window of ninety days holds
  // fifteen thousand rows of use, and the client reads a thousand of them at a
  // time — so a single request would answer with the first thousand rows and
  // call it the whole window, and half the packs would never be on the list.
  const rows = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase
      .from('petpooja_material_use')
      .select('raw_material, rm_unit, rm_qty, day')
      .gte('day', fromDay)
      .lte('day', toDay)
      .range(from, from + page - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if (!data || data.length < page) break;
  }

  const byMaterial = new Map();
  for (const row of rows) {
    const key = row.raw_material;
    if (!byMaterial.has(key)) {
      byMaterial.set(key, { name: key, unit: row.rm_unit || '', qty: 0, days: new Set() });
    }
    const entry = byMaterial.get(key);
    entry.qty += Number(row.rm_qty || 0);
    entry.days.add(row.day);
  }

  const stock = await readStock(supabase);
  const packs = [];
  for (const entry of byMaterial.values()) {
    const onHand = stock.get(stockKey(entry.name));
    if (!onHand) continue;
    packs.push({
      name: entry.name,
      unit: entry.unit || onHand.unit || '',
      stock: onHand.stock,
      category: onHand.category,
      days: entry.days.size,
      total: Math.round(entry.qty * 100) / 100,
      per_day: Math.round((entry.qty / Math.max(1, entry.days.size)) * 100) / 100,
    });
  }
  packs.sort((a, b) => b.per_day - a.per_day);
  return packs.slice(0, 200);
}

/**
 * POST — the actions.
 */
export async function POST(request) {
  const { denied } = await requirePermission(request, 'manage_reorder');
  if (denied) return denied;

  try {
    const body = await request.json().catch(() => ({}));
    const action = String(body?.action || '');
    const supabase = getSupabase();
    const actor = await actorFromRequest(request);

    if (action === 'assign' || action === 'unassign') {
      const vendorId = Number(body?.vendor_id);
      const itemName = String(body?.item_name || '').trim();
      if (!vendorId || !itemName) {
        return Response.json({ error: 'A vendor and an item are both needed.' }, { status: 400 });
      }

      if (action === 'assign') {
        const { error } = await supabase
          .from('vendor_items')
          .upsert({ vendor_id: vendorId, item_name: itemName }, { onConflict: 'vendor_id,item_name' });
        if (error) throw new Error(error.message);
      } else {
        const { error } = await supabase
          .from('vendor_items')
          .delete()
          .eq('vendor_id', vendorId)
          .eq('item_name', itemName);
        if (error) throw new Error(error.message);
      }
      return Response.json({ ok: true });
    }

    if (action === 'vendor') {
      const vendorId = Number(body?.vendor_id);
      if (!vendorId) return Response.json({ error: 'No vendor was given.' }, { status: 400 });

      const patch = {};
      if (body?.lead_time_days !== undefined) {
        const days = Number(body.lead_time_days);
        patch.lead_time_days = Number.isFinite(days) && days >= 0 ? Math.round(days) : null;
      }
      if (body?.pack_size !== undefined) {
        const size = Number(body.pack_size);
        patch.pack_size = Number.isFinite(size) && size > 0 ? size : null;
      }
      if (body?.pack_unit !== undefined) patch.pack_unit = String(body.pack_unit || '').trim() || null;
      if (body?.order_cycle_days !== undefined) {
        const cycle = Number(body.order_cycle_days);
        patch.order_cycle_days = Number.isFinite(cycle) && cycle > 0 ? Math.round(cycle) : null;
      }
      if (body?.phone !== undefined) patch.phone = String(body.phone || '').trim() || null;
      if (body?.email !== undefined) patch.email = String(body.email || '').trim() || null;
      if (body?.contact_person !== undefined) patch.contact_person = String(body.contact_person || '').trim() || null;
      // **The number Petpooja knows this vendor by.**
      //
      // It is the one fact about a vendor that has to be copied across by hand:
      // our vendor list came from the bills, and Petpooja's supplier list is its
      // own. Without it there is no way to write an order for this vendor.
      if (body?.petpooja_vendor_id !== undefined) {
        patch.petpooja_vendor_id = String(body.petpooja_vendor_id || '').trim() || null;
      }
      if (!Object.keys(patch).length) {
        return Response.json({ error: 'Nothing was given to change.' }, { status: 400 });
      }

      const { error } = await supabase.from('vendors').update(patch).eq('id', vendorId);
      if (error) throw new Error(error.message);
      return Response.json({ ok: true });
    }

    if (action === 'draft') {
      const vendorId = Number(body?.vendor_id);
      const date = String(body?.date || isoDay(new Date()));
      if (!vendorId) return Response.json({ error: 'No vendor was given.' }, { status: 400 });

      const suggestion = await buildSuggestion(supabase, { date });
      const group = suggestion.groups.find((g) => Number(g.vendor_id) === vendorId);
      if (!group) return Response.json({ error: 'That vendor has nothing to order.' }, { status: 400 });
      if (!group.lines.length) {
        return Response.json({ error: 'That vendor has nothing to order.' }, { status: 400 });
      }

      const { data: draft, error } = await supabase
        .from('reorder_drafts')
        .insert({
          vendor_id: vendorId,
          status: 'draft',
          notes: String(body?.notes || '').trim() || null,
          created_by_name: actor,
        })
        .select('id')
        .single();
      if (error) throw new Error(error.message);

      const lines = group.lines
        .filter((line) => Number(line.suggested_qty || 0) > 0)
        .map((line) => ({
          draft_id: draft.id,
          item_name: line.item_name,
          unit: line.unit || null,
          on_hand: line.on_hand,
          expected_daily: line.expected_daily,
          suggested_qty: line.suggested_qty,
          packs: line.packs || 0,
          pack_size: line.working?.pack_size ?? null,
          unit_cost: line.working?.unit_cost ?? null,
          line_total: line.line_total,
          working: line.working || {},
        }));

      if (lines.length) {
        const { error: lineError } = await supabase.from('reorder_draft_lines').insert(lines);
        if (lineError) throw new Error(lineError.message);
      }

      return Response.json({ ok: true, draft_id: draft.id, lines: lines.length });
    }

    if (action === 'approve') {
      const draftId = String(body?.draft_id || '');
      if (!draftId) return Response.json({ error: 'No draft was given.' }, { status: 400 });

      const { data: draft } = await supabase
        .from('reorder_drafts')
        .select('id, status')
        .eq('id', draftId)
        .maybeSingle();
      if (!draft) return Response.json({ error: 'That draft was not found.' }, { status: 404 });
      if (draft.status !== 'draft') {
        return Response.json(
          { error: `That order is already ${draft.status}, so it cannot be approved again.` },
          { status: 409 },
        );
      }

      const { error } = await supabase
        .from('reorder_drafts')
        .update({
          status: 'approved',
          approved_at: new Date().toISOString(),
          approved_by_name: actor,
        })
        .eq('id', draftId);
      if (error) throw new Error(error.message);
      return Response.json({ ok: true });
    }

    if (action === 'cancel') {
      const draftId = String(body?.draft_id || '');
      if (!draftId) return Response.json({ error: 'No draft was given.' }, { status: 400 });

      const { data: draft } = await supabase
        .from('reorder_drafts')
        .select('id, status')
        .eq('id', draftId)
        .maybeSingle();
      if (!draft) return Response.json({ error: 'That draft was not found.' }, { status: 404 });
      if (!DRAFT_STATUSES.includes(draft.status)) {
        return Response.json({ error: 'That order cannot be cancelled.' }, { status: 409 });
      }

      const { error } = await supabase
        .from('reorder_drafts')
        .update({ status: 'cancelled' })
        .eq('id', draftId);
      if (error) throw new Error(error.message);
      return Response.json({ ok: true });
    }

    return Response.json({ error: `Unknown action "${action}".` }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
