/**
 * app/api/reorder/push/route.js — writing an approved order into Petpooja.
 *
 * ## What this does
 *
 * The counter head approves a draft; this writes it into Petpooja's own
 * purchase order list, where the vendor's order lives and where the bill that
 * comes back can point at it.
 *
 * ## It is a separate route on purpose
 *
 * **The browser is the cost.** Opening a Petpooja session means a browser, and
 * on the hosted site that browser is unpacked first — about eighty seconds of
 * it. The re-order page reads its numbers from our own tables and must not
 * wait for that, so the push lives on its own address and the browser is
 * loaded only when it is needed.
 *
 * ## What it writes
 *
 * **A draft.** Petpooja's own "Save as draft" posts to the same place with
 * `submit_type=draft`, and that is what this uses: the order exists in
 * Petpooja, it is visible in Petpooja's purchase order list, and nothing is
 * committed and nobody is notified until the counter head opens it there and
 * submits it. A live order cannot be taken back, and a button in our app
 * should not be able to make one.
 *
 * ## What it will not do
 *
 * **It will not guess.** A pack we cannot name in Petpooja's own id, or one we
 * have never bought and so have no price for, is left out of the order and
 * reported back by name — so a person can see what did not make it and why.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

import { requirePermission } from '../../../../lib/access.js';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import { readLatestRates, readStock, stockKey } from '../../../../lib/reorderStore.js';
import {
  buildPurchaseOrderPayload,
  parsePurchaseOrderResponse,
  petpoojaDayLabel,
  purchaseOrderFormUrl,
  purchaseOrderSaveUrl,
  readPurchaseOrderNumber,
  readPurchaseOrderDictionaries,
} from '../../../../lib/petpoojaPurchaseOrder.js';

/**
 * POST — push an approved draft into Petpooja.
 */
export async function POST(request) {
  const { denied } = await requirePermission(request, 'manage_reorder');
  if (denied) return denied;

  let session = null;
  try {
    const body = await request.json().catch(() => ({}));
    const draftId = String(body?.draft_id || '');
    if (!draftId) return Response.json({ error: 'No draft was given.' }, { status: 400 });

    const supabase = getSupabase();

    const { data: draft, error: draftError } = await supabase
      .from('reorder_drafts')
      .select('id, vendor_id, status, petpooja_po_number')
      .eq('id', draftId)
      .maybeSingle();
    if (draftError) throw new Error(draftError.message);
    if (!draft) return Response.json({ error: 'That draft was not found.' }, { status: 404 });
    if (draft.status !== 'approved') {
      return Response.json(
        { error: `That order is ${draft.status}, so it cannot be pushed. Approve it first.` },
        { status: 409 },
      );
    }
    if (draft.petpooja_po_number) {
      return Response.json(
        { error: `That order was already pushed as PO ${draft.petpooja_po_number}.` },
        { status: 409 },
      );
    }

    const { data: vendor } = await supabase
      .from('vendors')
      .select('id, name, kind, petpooja_vendor_id')
      .eq('id', draft.vendor_id)
      .maybeSingle();
    if (!vendor) return Response.json({ error: 'That order has no vendor.' }, { status: 400 });
    if (!vendor.petpooja_vendor_id) {
      return Response.json(
        {
          error:
            `${vendor.name} has no Petpooja supplier number yet, so no order can be written for it. ` +
            'Add the number on the Vendors tab and the order can be pushed.',
        },
        { status: 409 },
      );
    }

    const { data: lines, error: lineError } = await supabase
      .from('reorder_draft_lines')
      .select('item_name, unit, suggested_qty, unit_cost')
      .eq('draft_id', draftId)
      .gt('suggested_qty', 0);
    if (lineError) throw new Error(lineError.message);
    if (!lines?.length) {
      return Response.json({ error: 'That order has no lines to push.' }, { status: 400 });
    }

    // **The id and the price of each line.**
    //
    // The id is Petpooja's own, and the price is what the last bill carried —
    // the only price we can defend. A pack we have never bought has no price,
    // and a pack we cannot name in Petpooja's id cannot be ordered.
    const [stock, rates] = await Promise.all([readStock(supabase), readLatestRates(supabase)]);

    const ready = [];
    const leftOut = [];
    for (const line of lines) {
      const entry = stock.get(stockKey(line.item_name));
      if (!entry?.rmId) {
        leftOut.push({ item_name: line.item_name, reason: 'Petpooja does not know this pack by name.' });
        continue;
      }
      const rate = rates.get(String(line.item_name || '').trim());
      if (!rate || !Number(rate.rate)) {
        leftOut.push({ item_name: line.item_name, reason: 'We have never bought this, so it has no price.' });
        continue;
      }
      ready.push({
        rmId: entry.rmId,
        name: line.item_name,
        qty: Number(line.suggested_qty || 0),
        rate: Number(rate.rate || 0),
        stock: entry.stock,
      });
    }

    if (!ready.length) {
      return Response.json(
        { error: 'None of the lines could be written into Petpooja.', left_out: leftOut },
        { status: 409 },
      );
    }

    // The browser, the session, and the form.
    //
    // **The form is read before anything is written.** It carries the
    // dictionary of every raw material — the unit it is bought in, its HSN
    // code, its tax — and a line cannot be written without it.
    //
    // The hosted site has no browser of its own, so the bundled one is unpacked
    // and run headless; a computer that has Chrome uses it, which Petpooja
    // answers to more willingly than a headless one.
    const onServer = Boolean(process.env.VERCEL) || Boolean(process.env.PETPOOJA_CHROMIUM_EXECUTABLE_PATH);
    process.env.PETPOOJA_HEADLESS = onServer ? 'true' : 'false';

    const { openPetpoojaSession } = await import('../../../../lib/petpoojaBrowser.js');
    const { loadPetpoojaSession } = await import('../../../../lib/petpoojaSession.js');

    const saved = await loadPetpoojaSession(supabase, { log: () => {} });
    session = await openPetpoojaSession({ log: () => {}, headless: onServer, sessionCookies: saved });

    const formRes = await session.context.request.get(purchaseOrderFormUrl(), { timeout: 120000 });
    if (!formRes.ok()) {
      return Response.json(
        { error: `Petpooja's purchase order form answered HTTP ${formRes.status()}.` },
        { status: 502 },
      );
    }
    const formHtml = await formRes.text();
    const dictionaries = readPurchaseOrderDictionaries(formHtml);
    if (!Object.keys(dictionaries.disp_unit || {}).length) {
      return Response.json(
        { error: "Petpooja's purchase order form did not carry its list of raw materials." },
        { status: 502 },
      );
    }

    const payload = buildPurchaseOrderPayload({
      vendorId: vendor.petpooja_vendor_id,
      requestDate: petpoojaDayLabel(new Date()),
      lines: ready,
      dictionaries,
      termsOfPayment: 'As per our agreement.',
      termsOfDelivery: 'As per our agreement.',
      draft: true,
    });

    const saveRes = await session.context.request.post(purchaseOrderSaveUrl(), {
      multipart: payload,
      timeout: 180000,
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    const answer = parsePurchaseOrderResponse(await saveRes.text());

    if (!answer.ok) {
      return Response.json(
        { error: answer.message, left_out: leftOut },
        { status: 502 },
      );
    }

    // **The number is read back out of Petpooja's own list.**
    //
    // Petpooja answers the save with the order's id and not its number, and
    // the number is what a person reads off the order — so the list is asked
    // for and our row is read. It also proves the order is really there.
    let poNumber = answer.poNumber;
    if (!poNumber && answer.purchaseId) {
      const window = { from: petpoojaDayLabel(new Date(Date.now() - 90 * 86400000)), to: petpoojaDayLabel(new Date()) };
      poNumber = await readPurchaseOrderNumber(session.context, answer.purchaseId, window).catch(() => null);
    }

    const { error: updateError } = await supabase
      .from('reorder_drafts')
      .update({
        status: 'pushed',
        pushed_at: new Date().toISOString(),
        petpooja_po_number: poNumber || null,
        petpooja_po_id: answer.purchaseId || null,
      })
      .eq('id', draftId);
    if (updateError) throw new Error(updateError.message);

    return Response.json({
      ok: true,
      po_number: poNumber || null,
      po_id: answer.purchaseId || null,
      lines_written: ready.length,
      left_out: leftOut,
      message: 'The order is in Petpooja as a draft. Open it there and submit it.',
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  } finally {
    if (session) await session.close().catch(() => {});
  }
}
