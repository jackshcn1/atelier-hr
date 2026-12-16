import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';
import { fetchGoogleSheetsData, writeSheetCells } from '../../../../../lib/googleSheetsService.js';
import {
  INVOICE_SHEET_NAME,
  INVOICE_SHEET_RANGE,
  INVOICE_SHEET_SPREADSHEET_ID,
  parseInvoiceSheet,
  periodCellTargets,
  writeInvoiceSheet,
} from '../../../../../lib/invoiceSheet.js';

// Changing which month a bill belongs to.
//
// **A bill is dated when it is raised, and a cost is incurred when it
// happens.** So a bill may be for a month other than the one it is dated in —
// KSEB raises its power bill on the first for the month before — and the
// owner may set that on any one bill by hand.
//
// **The sheet is the record, so the period is written into it** and the sheet
// is then pulled into the books, the same way a payment is recorded. A bill
// that is not on the sheet — Petpooja's own purchases — has its period
// written in the books, and the pull does not touch it.
//
// A period set by hand is **never** moved by the supplier's rule.

export async function POST(request) {
  const { denied } = await requirePermission(request, 'manage_bills');
  if (denied) return denied;

  try {
    const body = await request.json();
    const id = String(body.id || '').trim();
    if (!id) {
      return Response.json({ success: false, error: 'Which bill?' }, { status: 400 });
    }

    // The period. Both ends, or neither — a bill with no period belongs to
    // the month it is dated in, or to the month its supplier's rule says.
    const start = String(body.period_start || '').trim();
    const end = String(body.period_end || '').trim();
    for (const [label, value] of [['The start of the period', start], ['The end of the period', end]]) {
      if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return Response.json({ success: false, error: `${label} is not a date.` }, { status: 400 });
      }
    }
    if ((start && !end) || (!start && end)) {
      return Response.json(
        { success: false, error: 'Give both ends of the period, or neither.' },
        { status: 400 },
      );
    }
    if (start && end && start > end) {
      return Response.json(
        { success: false, error: 'The period ends before it starts.' },
        { status: 400 },
      );
    }

    const supabase = getSupabase();

    // The bill itself. The sheet is found from the row's own key, so the key
    // is read here rather than taken from the request.
    const { data: bills, error: billsError } = await supabase
      .from('expenses')
      .select('id, source, source_key, vendor_name, amount, invoice_date')
      .eq('id', id)
      .maybeSingle();
    if (billsError) throw billsError;
    if (!bills) {
      return Response.json({ success: false, error: 'That bill is not in the books.' }, { status: 404 });
    }

    // A bill on the sheet: the period is written into the sheet, and the
    // sheet is pulled into the books — one way into the books.
    if (bills.source === 'sheet' && bills.source_key) {
      const rows = await fetchGoogleSheetsData({
        spreadsheetId: INVOICE_SHEET_SPREADSHEET_ID,
        sheetName: INVOICE_SHEET_NAME,
        range: INVOICE_SHEET_RANGE,
      });

      const cells = periodCellTargets(rows, [{ sourceKey: bills.source_key, start, end }]);
      if (!cells.ok) {
        return Response.json(
          { success: false, error: `The sheet could not be read: ${cells.error}` },
          { status: 500 },
        );
      }
      if (cells.missing.length > 0) {
        return Response.json(
          {
            success: false,
            error:
              'That bill is not on the accountant’s sheet, so the period cannot be recorded there. ' +
              'Its period has been written in the books.',
          },
          { status: 409 },
        );
      }

      await writeSheetCells({
        spreadsheetId: INVOICE_SHEET_SPREADSHEET_ID,
        sheetName: INVOICE_SHEET_NAME,
        cells: cells.updates,
      });

      const after = await fetchGoogleSheetsData({
        spreadsheetId: INVOICE_SHEET_SPREADSHEET_ID,
        sheetName: INVOICE_SHEET_NAME,
        range: INVOICE_SHEET_RANGE,
      });
      const parsed = parseInvoiceSheet(after);
      if (!parsed.ok) {
        return Response.json(
          { success: false, error: `The sheet could not be read back: ${parsed.error}` },
          { status: 500 },
        );
      }
      await writeInvoiceSheet(supabase, parsed.entries);
    }

    // The books. A period set by hand is the owner's own figure, and the
    // pull never moves it — so it is written here and left alone.
    const { data, error } = await supabase
      .from('expenses')
      .update({
        period_start: start || null,
        period_end: end || null,
        period_source: start && end ? 'manual' : 'invoice',
      })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;

    return Response.json({
      success: true,
      data,
      period: { start: start || null, end: end || null },
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
