import { requirePermission } from '../../../../../lib/access.js';
import { getSupabase } from '../../../../../lib/supabaseServer.js';
import {
  appendGoogleSheetRowByHeading,
  fetchGoogleSheetsData,
  googleSheetsConfigured,
} from '../../../../../lib/googleSheetsService.js';
import {
  INVOICE_SHEET_NAME,
  INVOICE_SHEET_RANGE,
  INVOICE_SHEET_SPREADSHEET_ID,
  parseInvoiceSheet,
  writeInvoiceSheet,
} from '../../../../../lib/invoiceSheet.js';
import { cleanAttachment } from '../../../../../lib/expenseHelpers.js';

// The site's own bill form.
//
// The sheet is the record, so this route **writes a row into the sheet** and
// then pulls it into the books — the same pull the nightly run does. One way
// into the books, and the entry is there the moment the form is submitted
// rather than the next morning.
//
// GET answers with the cost types the sheet already uses, so the form offers
// what is already in use instead of a list that has to be kept up by hand.

const SPREADSHEET_ID = INVOICE_SHEET_SPREADSHEET_ID;
const SHEET_NAME = INVOICE_SHEET_NAME;
// The whole tab, not a slice of it — the columns are found by heading, so a
// range that stopped short would lose a column quietly.
const RANGE = INVOICE_SHEET_RANGE;

// The stamp the sheet's own rows carry, in the shape the Form writes it.
function sheetTimestamp() {
  const now = new Date();
  const hours = now.getHours() % 12 || 12;
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getMonth() + 1}/${now.getDate()}/${now.getFullYear()} ${hours}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

/**
 * A short id of its own, so the row can be found again after a correction.
 *
 * In lower case, because that is how the key is written in the books.
 */
function entryId() {
  const stamp = Date.now().toString(36);
  const tail = Math.random().toString(36).slice(2, 6);
  return `at-${stamp}-${tail}`;
}

/**
 * The row to write, for the type of entry.
 *
 * Each type has its own block of columns on the sheet, and the cell values
 * are placed by the heading they belong to — so a question added to the Form
 * cannot shift them into the wrong column.
 */function sheetFields(body) {
  const type = body.type;
  const common = {
    Timestamp: sheetTimestamp(),
    Supplier: body.vendor,
    'Entry ID': body.entryId,
    'Invoice Number': body.invoiceNo || '',
  };

  if (type === 'variable' || type === 'fixed') {
    const label = type === 'variable' ? 'Variable' : 'Fixed';
    return {
      ...common,
      'Type of Expense': `${label} Cost`,
      [`${label} Cost Type`]: body.costType,
      [`Amount (${label} Cost)`]: body.amount,
      [`Date of Invoice (${label} Cost)`]: body.invoiceDate,
      [`Invoice Paid on (ignore if not paid) (${label} Cost)`]: body.paidOn || '',
      // The invoice itself. The two blocks call it different things — the
      // variable block says "Attachment", the fixed block says "Upload" — so
      // the heading each block actually uses is written here.
      [type === 'variable'
        ? 'Invoice Attachment (if available) (Variable Cost)'
        : 'Invoice Upload (if available) (Fixed Cost)']: body.attachment || '',
      // What the bill was for, in a line of its own.
      Description: body.description || '',
      // How it was paid, and the bank's reference for it. A bill that was
      // paid before it was entered keeps both.
      'Payment Mode': body.paymentMode || '',
      'Bank Reference': body.bankReference || '',
      // The period the cost covers, when the person entering the bill said
      // so. **Left empty when they did not** — then the supplier's rule
      // decides, and the month the bill is dated in is the last resort.
      'Cost From': body.costFrom || '',
      'Cost To': body.costTo || '',
    };
  }

  return {
    ...common,
    'Type of Expense': 'Petty Expense',
    'Petty expense or Cash top-up?': body.pettyKind === 'deposit' ? 'Cash top-up' : 'Expense',
    'Date (Petty Expense)': body.invoiceDate,
    'Amount (Petty Expense)': body.amount,
    'Name of Recipient (only for expense)': body.vendor,
    'Purpose (only for expense)': body.description || '',
  };
}

export async function GET(req) {
  const { denied } = await requirePermission(req, 'enter_bills');
  if (denied) return denied;

  if (!googleSheetsConfigured()) {
    return Response.json({ success: true, data: { costTypes: { variable: [], fixed: [] }, configured: false } });
  }

  try {
    const rows = await fetchGoogleSheetsData({ spreadsheetId: SPREADSHEET_ID, sheetName: SHEET_NAME, range: RANGE });
    const parsed = parseInvoiceSheet(rows);

    // The cost types the sheet already uses, and the petty categories.
    const variable = new Set();
    const fixed = new Set();
    for (const entry of parsed.entries) {
      if (!entry.costTypeName) continue;
      if (entry.bucket === 'variable') variable.add(entry.costTypeName);
      else if (entry.bucket === 'fixed') fixed.add(entry.costTypeName);
    }

    return Response.json({
      success: true,
      data: {
        configured: true,
        costTypes: { variable: [...variable].sort(), fixed: [...fixed].sort() },
        // **The rows the sheet has that could not be read.** A bill with no
        // date is one of them, and it does not reach the books — so the page
        // says so, rather than leaving a bill quietly missing.
        unreadable: parsed.ok
          ? parsed.skipped.map((row) => ({ line: row.line, reason: row.reason }))
          : [],
      },
    });
  } catch (error) {
    // The form still works without this — the cost type can be typed.
    return Response.json({ success: true, data: { configured: false, costTypes: { variable: [], fixed: [] }, error: error.message } });
  }
}

/**
 * Is this bill already in the sheet?
 *
 * A bill is identified by who it was paid to and its invoice number. When
 * there is no invoice number, the same supplier, the same amount and the same
 * day are taken to be the same bill.
 *
 * The sheet is the record, so a bill that is already in it — typed in by the
 * accountant, or entered here before — must not be entered again, or it
 * would be counted twice.
 *
 * @returns {object|null} the row that is already there, or null
 */
function alreadyInSheet(entries, row) {
  const supplier = String(row.vendor || '').trim().toLowerCase();
  const invoiceNo = String(row.invoiceNo || '').trim().toLowerCase();

  return (
    entries.find((entry) => {
      if (String(entry.vendor || '').trim().toLowerCase() !== supplier) return false;
      if (invoiceNo) return String(entry.invoiceNo || '').trim().toLowerCase() === invoiceNo;
      return (
        Number(entry.amount || 0) === Number(row.amount || 0) &&
        String(entry.invoiceDate || '') === String(row.invoiceDate || '')
      );
    }) || null
  );
}

/** When the row already there was entered, in a plain way. */
function enteredOn(entry) {
  const stamp = String(entry.sourceKey || '').startsWith('ts:')
    ? String(entry.sourceKey).slice(3).split('|')[0]
    : '';
  if (!stamp) return 'an earlier entry';
  const when = new Date(stamp);
  if (Number.isNaN(when.getTime())) return stamp;
  return when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export async function POST(request) {
  const { denied } = await requirePermission(request, 'enter_bills');
  if (denied) return denied;

  try {
    if (!googleSheetsConfigured()) {
      return Response.json(
        { success: false, error: 'The invoice sheet is not set up on the server yet.' },
        { status: 503 },
      );
    }

    const body = await request.json();
    const type = String(body.type || '').toLowerCase();
    if (!['variable', 'fixed', 'petty'].includes(type)) {
      return Response.json({ success: false, error: 'Say what kind of cost this is.' }, { status: 400 });
    }

    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return Response.json({ success: false, error: 'An amount above zero is needed.' }, { status: 400 });
    }

    const invoiceDate = String(body.invoiceDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)) {
      return Response.json({ success: false, error: 'A date is needed — the date of the invoice.' }, { status: 400 });
    }

    const vendor = String(body.vendor || '').trim();
    if (!vendor) {
      return Response.json({ success: false, error: 'Say who it was paid to.' }, { status: 400 });
    }

    const costType = String(body.costType || '').trim();
    if (type !== 'petty' && !costType) {
      return Response.json({ success: false, error: 'Say what the cost was for.' }, { status: 400 });
    }

    const paidOn = String(body.paidOn || '').trim();
    if (paidOn && !/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) {
      return Response.json({ success: false, error: 'The paid-on date is not a date.' }, { status: 400 });
    }

    // The period the cost covers — the month the bill belongs to, whatever day
    // the invoice was raised. It is optional: without it, the supplier's rule
    // decides, and failing that the month the bill is dated in.
    const costFrom = String(body.costFrom || '').trim();
    const costTo = String(body.costTo || '').trim();
    for (const [label, value] of [['Cost from', costFrom], ['Cost to', costTo]]) {
      if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return Response.json({ success: false, error: `${label} is not a date.` }, { status: 400 });
      }
    }
    if ((costFrom && !costTo) || (!costFrom && costTo)) {
      return Response.json(
        { success: false, error: 'Give both ends of the period, or neither.' },
        { status: 400 },
      );
    }
    if (costFrom && costTo && costFrom > costTo) {
      return Response.json(
        { success: false, error: 'The period ends before it starts.' },
        { status: 400 },
      );
    }

    const row = {
      type,
      costType,
      vendor,
      amount,
      invoiceDate,
      paidOn,
      invoiceNo: String(body.invoiceNo || '').trim(),
      description: String(body.description || '').trim(),
      // How the bill was paid, and the bank's reference for it.
      paymentMode: String(body.paymentMode || '').trim(),
      bankReference: String(body.bankReference || '').trim(),
      // The period the cost covers. Empty when the person entering the bill
      // did not say — the supplier's rule decides then.
      costFrom,
      costTo,
      // The link to the invoice itself. It is only ever a link, and only ever
      // an https one — anything else is dropped rather than written down.
      attachment: cleanAttachment(body.attachment) || '',
      pettyKind: body.pettyKind === 'deposit' ? 'deposit' : 'expense',
      entryId: entryId(),
    };

    // 1. Is this bill already in the sheet? It must not be entered twice.
    const before = await fetchGoogleSheetsData({
      spreadsheetId: SPREADSHEET_ID,
      sheetName: SHEET_NAME,
      range: RANGE,
    });
    const already = before && before.length > 0 ? parseInvoiceSheet(before) : { ok: true, entries: [] };
    const duplicate = already.ok ? alreadyInSheet(already.entries, row) : null;
    if (duplicate) {
      return Response.json(
        {
          success: false,
          error:
            `This bill is already in the sheet — ${duplicate.vendor}, ` +
            `₹${Number(duplicate.amount).toLocaleString('en-IN')}, entered on ${enteredOn(duplicate)}. ` +
            'Check the sheet before entering it again.',
        },
        { status: 409 },
      );
    }

    // 2. The row goes into the sheet. The sheet is the record.
    const written = await appendGoogleSheetRowByHeading({
      spreadsheetId: SPREADSHEET_ID,
      sheetName: SHEET_NAME,
      fields: sheetFields(row),
      required: ['Type of Expense', 'Timestamp', 'Supplier', 'Entry ID'],
    });

    // 3. The sheet is pulled into the books — the same pull the nightly run
    //    does, so there is one way into the books and not two.
    const supabase = getSupabase();
    const rows = await fetchGoogleSheetsData({ spreadsheetId: SPREADSHEET_ID, sheetName: SHEET_NAME, range: RANGE });
    const parsed = parseInvoiceSheet(rows);
    if (!parsed.ok) {
      return Response.json(
        { success: false, error: `The sheet could not be read back: ${parsed.error}` },
        { status: 500 },
      );
    }
    const result = await writeInvoiceSheet(supabase, parsed.entries);

    // 4. The bill that was written, so the page can show it.
    const { data: bill } = await supabase
      .from('expenses')
      .select('id, vendor_name, category, amount, invoice_date, payment_status, cost_type')
      .eq('source_key', `id:${row.entryId.toLowerCase()}`)
      .maybeSingle();

    return Response.json({
      success: true,
      data: {
        bill: bill || null,
        petty: type === 'petty',
        entryId: row.entryId,
        sheetRange: written.updatedRange,
        unmatched: written.unmatched,
        written: result,
      },
    });
  } catch (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
}
