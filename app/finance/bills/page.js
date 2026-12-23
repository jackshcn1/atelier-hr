'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { normalizePaymentStatus, sourceText } from '../../../lib/expenseHelpers.js';
import { monthLabel, todayInIST } from '../../../lib/financePeriod.js';
import {
  billsInPeriod,
  billMatchesFilter,
  billsInEntryOrder,
  entryStamp,
  periodNote,
  supplierMatchesFilter,
  showingNote,
  emptyNote,
  BILL_CARDS,
} from '../../../lib/financeBills.js';
import { dueBySupplier, dueWorking, payableWorking } from '../../../lib/debitNotes.js';

// The link to the invoice itself. Only a Drive link is followed — anything
// else is not a link we put there.
const isDriveLink = (value) => String(value || '').startsWith('https://drive.google.com/');

// The four cards, and the list each one opens.
//
// A card is a figure, and the reader's next question is always *which bills
// make that up?* — so each card drives the filter that finds them, and the
// list below the cards is the answer. The rules live in `lib/financeBills.js`
// so the card and the list cannot disagree about what a figure is made of.
//
// The chips below say the same thing in plain words, so the reader can see
// which list is open from either place.
const FILTERS = [
  { value: 'unpaid', label: 'Not paid yet' },
  { value: 'paid', label: 'Paid' },
  { value: 'returns', label: 'Debit notes' },
  { value: 'owed', label: 'Suppliers owed' },
  { value: 'all', label: 'All bills' },
];

// The card that opens a given list. The rules are in
// `lib/financeBills.js`, so the card and the list below it cannot disagree.
const cardFor = (filter) => BILL_CARDS.find((card) => card.filter === filter);

// How the list is laid out.
//
// **By supplier** — who we owe, and how much, supplier by supplier. This is
// the list you act on.
//
// **Bill by bill** — one row per bill, in the order it was entered into the
// books. This is the list you check: it says when each bill arrived, and a
// second copy of a bill sits right under the copy it duplicates.
const VIEWS = [
  { value: 'supplier', label: 'By supplier' },
  { value: 'bills', label: 'Bill by bill' },
];

// Which way the suppliers are ordered.
//
// Who we owe the most to is the default — that is the list you act on. The
// alphabetical order is there for finding one supplier in a long list.
const SORTS = [
  { value: 'owed', label: 'Owed most' },
  { value: 'name', label: 'A–Z' },
];

// Which way the bills are ordered when the list is not by supplier.
//
// The newest first, because the question this list answers is "what came in
// most recently?" — and the other way round is there for walking the list
// from the beginning.
const ENTRY_ORDERS = [
  { value: 'newest', label: 'Newest entered' },
  { value: 'oldest', label: 'Oldest entered' },
];

// How a bill can be paid. Typing is allowed as well — the list is what is
// used most, not a closed set.
const PAYMENT_MODES = ['UPI', 'NEFT', 'RTGS', 'Cash', 'Credit Card', 'Cheque'];

/**
 * Can this bill be marked paid from here?
 *
 * Only a bill on the accountant's sheet can. Its payment is written into the
 * sheet, and the sheet is what the books follow — so the record and the books
 * never disagree.
 *
 * A bill that came from Petpooja cannot: Petpooja says whether it is paid,
 * and the books read that from the purchase report.
 */
const canMarkPaid = (bill) => bill?.source === 'sheet' && Number(bill.debit_note || 0) <= 0;

/** Can this bill be picked for a payment? Only the ones still to be paid. */
const canSelect = (bill) =>
  canMarkPaid(bill) && normalizePaymentStatus(bill.payment_status) !== 'paid';

/**
 * The cells of a bill row.
 *
 * Both layouts use these, so the two lists cannot drift apart: what a bill
 * looks like is written once, and a change to it is a change to both.
 */

/** The bill itself — its number, what it was for, and the invoice to open. */
function BillCell({ bill }) {
  return (
    <td className="table-cell">
      {bill.invoice_number || '—'}
      {bill.description && (
        <span className="block text-xs text-ink-soft">{bill.description}</span>
      )}
      {/* How it was paid, and the bank's reference for it —
          the two facts that tell a payment apart from
          another payment of the same amount.

          Only for a bill that **is** paid. The bank
          reference falls back to the invoice number
          when there is no UTR, so it is on every sheet
          bill — a bill still to be paid must not be
          described as paid. */}
      {normalizePaymentStatus(bill.payment_status) === 'paid' && (bill.payment_mode || bill.bank_reference) && (
        <span className="block text-xs text-ink-soft">
          {bill.payment_mode ? `Paid by ${bill.payment_mode}` : 'Paid'}
          {bill.bank_reference && bill.bank_reference !== bill.invoice_number
            ? ` · ${bill.bank_reference}`
            : ''}
        </span>
      )}
      {bill.invoice_attachment && isDriveLink(bill.invoice_attachment) && (
        <>
          {/* The site serves the file, so it opens for
              anyone signed in — a colleague without a
              Google account, or with a different one,
              would be turned away by Drive. */}
          <a
            href={`/api/finance/expenses/invoice/${bill.id}`}
            target="_blank"
            rel="noreferrer"
            className="block text-xs text-accent underline mt-0.5"
          >
            See the invoice
          </a>
          <a
            href={bill.invoice_attachment}
            target="_blank"
            rel="noreferrer"
            className="block text-xs text-accent underline mt-0.5"
          >
            Open in Drive
          </a>
        </>
      )}
    </td>
  );
}

/** Who the bill is from, and where it came from. */
function SupplierCell({ bill }) {
  return (
    <td className="table-cell">
      <span className="block truncate">{bill.vendor_name || 'Unknown supplier'}</span>
      <span className="block text-xs text-ink-soft">{sourceText(bill.source)}</span>
    </td>
  );
}

/** When the bill came into the books — not the date on the bill. */
function EnteredCell({ bill }) {
  const stamp = entryStamp(bill.created_at);
  return (
    <td className="table-cell">
      <span className="block whitespace-nowrap">{stamp.date}</span>
      {stamp.time && <span className="block text-xs text-ink-soft">{stamp.time}</span>}
    </td>
  );
}

/** The date on the bill. */
function DateCell({ bill }) {
  return <td className="table-cell text-ink-soft">{bill.invoice_date || '—'}</td>;
}

/**
 * The month the cost belongs to.
 *
 * **A bill is dated when it is raised, and a cost is incurred when it
 * happens** — so the month a bill is counted in is not always the month it is
 * dated in. KSEB raises its power bill on the first, for the month before.
 *
 * The month is a control: click it to say which month the bill is really for.
 */
function PeriodCell({ bill, editing, draft, saving, onEdit, onChange, onSave, onCancel }) {
  if (!editing) {
    return (
      <td className="table-cell">
        <button
          onClick={onEdit}
          title="Change which month this bill belongs to"
          className="text-left hover:underline whitespace-nowrap"
        >
          {bill.period_label || '—'}
        </button>
      </td>
    );
  }

  return (
    <td className="table-cell">
      <div className="flex flex-col gap-1.5">
        <input
          type="date"
          value={draft.start}
          onChange={(e) => onChange({ ...draft, start: e.target.value })}
          aria-label="The cost is from"
          className="border border-rule rounded px-2 py-1 text-xs bg-surface"
        />
        <input
          type="date"
          value={draft.end}
          onChange={(e) => onChange({ ...draft, end: e.target.value })}
          aria-label="The cost is to"
          className="border border-rule rounded px-2 py-1 text-xs bg-surface"
        />
        <div className="flex items-center gap-3">
          <button onClick={onSave} disabled={saving} className="text-accent text-xs hover:underline">
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button onClick={onCancel} className="text-ink-muted text-xs hover:underline">
            Cancel
          </button>
        </div>
      </div>
    </td>
  );
}

/** What the bill is for. A debit note comes off, so it is shown as a minus. */
function AmountCell({ bill }) {
  const isDebitNote = Number(bill.debit_note || 0) > 0;
  const amount = isDebitNote ? -Number(bill.debit_note || 0) : Number(bill.amount || 0);
  return (
    <td className={`table-cell text-right font-medium ${isDebitNote ? 'text-good' : ''}`}>
      {isDebitNote ? '−' : ''}₹{Math.abs(amount).toLocaleString('en-IN')}
    </td>
  );
}

/** Whether it is settled, and when it was. */
function StatusCell({ bill }) {
  const isDebitNote = Number(bill.debit_note || 0) > 0;
  const isPaid = normalizePaymentStatus(bill.payment_status) === 'paid';
  return (
    <td className="table-cell text-right">
      {isDebitNote ? (
        <span className="pill pill-good">Debit note</span>
      ) : (
        <span className={`pill ${isPaid ? 'pill-good' : 'pill-warn'}`}>
          {isPaid ? 'Paid' : 'Not paid'}
        </span>
      )}
      {bill.payment_date && (
        <span className="block text-xs text-ink-soft mt-1">{bill.payment_date}</span>
      )}
    </td>
  );
}

/** What can be done with the bill. */
function ActionCell({ bill, onOpenPayment, onMarkUnpaid }) {
  const isDebitNote = Number(bill.debit_note || 0) > 0;
  const isPaid = normalizePaymentStatus(bill.payment_status) === 'paid';

  if (isDebitNote || !canMarkPaid(bill)) {
    return (
      <td className="table-cell text-right">
        {!isDebitNote && (
          <span className="text-xs text-ink-soft">From Petpooja</span>
        )}
      </td>
    );
  }

  return (
    <td className="table-cell text-right">
      {isPaid ? (
        <button
          onClick={() => {
            if (!window.confirm('Mark this bill unpaid? The payment details are cleared from the sheet.')) return;
            onMarkUnpaid(bill);
          }}
          className="text-accent hover:underline text-xs"
        >
          Mark unpaid
        </button>
      ) : (
        <button
          onClick={() => onOpenPayment([bill])}
          className="text-accent hover:underline text-xs"
        >
          Mark paid
        </button>
      )}
    </td>
  );
}

/** The box that picks a bill for a payment. */
function PickCell({ bill, selected, onToggle }) {
  return (
    <td className="table-cell w-8 align-top">
      {canSelect(bill) && (
        <input
          type="checkbox"
          checked={selected.includes(bill.id)}
          onChange={() => onToggle(bill)}
          aria-label={`Pick ${bill.vendor_name}`}
          className="mt-1.5 accent-ink"
        />
      )}
    </td>
  );
}

export default function BillsPage() {
  const [bills, setBills] = useState([]);
  const [totals, setTotals] = useState(null);
  const [filter, setFilter] = useState('unpaid');
  const [sort, setSort] = useState('owed');
  // How the list is laid out: supplier by supplier, or bill by bill.
  const [view, setView] = useState('supplier');
  // Which way the bills are ordered when the list is bill by bill.
  const [entryOrder, setEntryOrder] = useState('newest');
  const [month, setMonth] = useState('all');
  // A custom period: the bills dated from one day to another.
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [openVendor, setOpenVendor] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [message, setMessage] = useState('');

  // The bills picked for a payment, and the payment being described.
  const [selected, setSelected] = useState([]);
  const [paymentBills, setPaymentBills] = useState(null);
  const [payment, setPayment] = useState({ date: todayInIST(), mode: '', reference: '' });
  const [paymentError, setPaymentError] = useState('');
  const [saving, setSaving] = useState(false);

  // The check against Petpooja, asked for by hand.
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState(null);

  // The month a bill belongs to, while it is being changed. The bill's own id
  // is what is held — the draft is the two ends of the period.
  const [periodEdit, setPeriodEdit] = useState(null);
  const [periodSaving, setPeriodSaving] = useState(false);

  // The list of bills, and the count of times a card has been clicked.
  //
  // The count is what brings the list into view after a card is clicked: the
  // cards are at the top of the page and the list is well below them.
  const listRef = useRef(null);
  const [drillTick, setDrillTick] = useState(0);

  // The bills could not be loaded.
  //
  // When this happens the figures are **unknown** — so the cards are not
  // drawn at all. A card reading ₹0 because nothing arrived is worse than no
  // card, because ₹0 is a figure a reader believes.
  const [loadError, setLoadError] = useState('');

  // Whether the load has already been tried again on its own.
  const retried = useRef(false);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/finance/expenses');
      const json = await res.json();
      // The figures are only real if the bills actually came back. A reply
      // that says nothing, or says nothing about the bills, is a failure —
      // not an empty set of bills.
      if (json.success && Array.isArray(json.data)) {
        setBills(json.data);
        setLoadError('');
        retried.current = false;
      } else {
        setLoadError(json.error || 'The bills could not be read.');
      }
    } catch (error) {
      setLoadError('The bills could not be read.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  // The load is tried once more on its own, a few seconds later.
  //
  // The usual cause is a momentary one — the site being replaced under the
  // page, or the network dropping — and by then it is over. One retry, not a
  // loop: a reader who is told twice gets told twice.
  useEffect(() => {
    if (!loadError || retried.current) return;
    retried.current = true;
    const timer = setTimeout(load, 4000);
    return () => clearTimeout(timer);
  }, [loadError, load]);

  useEffect(() => {
    load();
  }, [load]);

  // Open the list behind a card.
  //
  // The card is a figure; the reader wants to see the bills behind it, and
  // the list below is those bills. So the card sets the filter — and brings
  // the list into view, because the cards are at the top of the page and the
  // list is a long way below them.
  //
  // The card says which layout it needs; the others leave the reader in the
  // layout they chose, because a bill-by-bill list answers "which bills" just
  // as well as a supplier list does.
  const drill = (card) => {
    setFilter(card.filter);
    if (card.view) setView(card.view);
    setDrillTick((n) => n + 1);
  };

  // A card is a button, so it has to say which one is open.
  //
  // The accent is the app's "this is the one" colour, and only one card is
  // open at a time — so it is used once on the page, as it should be.
  const cardClass = (key) =>
    `bg-surface border rounded-card p-6 text-left w-full transition-colors ${
      filter === key ? 'border-accent ring-1 ring-accent' : 'border-rule hover:border-ink-muted'
    }`;

  useEffect(() => {
    if (!drillTick) return;
    listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [drillTick]);

  // Change which month a bill belongs to.
  //
  // The period is written into the **accountant's sheet**, which is the
  // record the books follow, and the sheet is then pulled into the books — the
  // same way a payment is recorded.
  const openPeriod = (bill) =>
    setPeriodEdit({
      id: bill.id,
      start: String(bill.period_start || '').slice(0, 10),
      end: String(bill.period_end || '').slice(0, 10),
    });

  const savePeriod = async () => {
    if (!periodEdit) return;
    setPeriodSaving(true);
    try {
      const res = await fetch('/api/finance/expenses/period', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: periodEdit.id,
          period_start: periodEdit.start,
          period_end: periodEdit.end,
        }),
      });
      const json = await res.json();
      if (json.success) {
        setPeriodEdit(null);
        setMessage('That bill now belongs to the month you set.');
        await load();
      } else {
        setMessage(json.error || 'That could not be changed.');
      }
    } catch (error) {
      setMessage('That could not be changed.');
    } finally {
      setPeriodSaving(false);
    }
  };

  // Mark a bill paid (or unpaid again).
  //
  // The payment is written into the **accountant's sheet**, not into the
  // database: the sheet is the record, and the books follow it. A bill marked
  // paid only in the database would be marked unpaid again by the next pull.
  const setPaid = async (bill, paid) => {
    const res = await fetch('/api/finance/expenses/sheet/payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: [bill.id],
        action: paid ? 'paid' : 'unpaid',
        ...(paid
          ? {
              paymentDate: payment.date,
              paymentMode: payment.mode,
              bankReference: payment.reference,
            }
          : {}),
      }),
    });
    const json = await res.json();
    if (json.success) {
      setMessage(paid ? 'Bill marked paid.' : 'Bill marked unpaid.');
      load();
    } else {
      setMessage(`Could not update the bill: ${json.error}`);
    }
  };

  // Bring the bills up to date, now.
  //
  // The paid state of a Petpooja bill is Petpooja's to say, and it is read
  // twice a week by the scheduled refresh. A restaurant pays its suppliers
  // together on one day, so the answer is wanted the same afternoon — and
  // this asks for that refresh on the spot.
  const checkPetpooja = async () => {
    setChecking(true);
    setCheckResult(null);
    try {
      const res = await fetch('/api/finance/sync/purchases', { method: 'POST' });
      const json = await res.json();
      if (json.success) {
        setCheckResult({ ok: true, lines: json.data?.lines || [] });
        // The bills have changed, so the list is read again.
        load();
      } else {
        setCheckResult({ ok: false, error: json.error || 'Petpooja could not be read.' });
      }
    } catch (error) {
      setCheckResult({ ok: false, error: 'The check could not be finished.' });
    } finally {
      setChecking(false);
    }
  };

  // Pick a bill, or put it back.
  const toggleSelected = (bill) => {
    setSelected((prev) =>
      prev.includes(bill.id) ? prev.filter((id) => id !== bill.id) : [...prev, bill.id]
    );
  };

  // Open the payment form for one bill or for several.
  const openPayment = (bills) => {
    setPaymentBills(bills);
    setPaymentError('');
    setPayment({ date: todayInIST(), mode: '', reference: '' });
  };

  // Write the payment into the sheet, and let the sheet bring it into the books.
  const savePayment = async (action) => {
    if (!paymentBills || paymentBills.length === 0) return;
    setSaving(true);
    setPaymentError('');

    try {
      const res = await fetch('/api/finance/expenses/sheet/payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: paymentBills.map((bill) => bill.id),
          action,
          ...(action === 'paid'
            ? {
                paymentDate: payment.date,
                paymentMode: payment.mode,
                bankReference: payment.reference,
              }
            : {}),
        }),
      });
      const json = await res.json();

      if (json.success) {
        const count = paymentBills.length;
        setMessage(
          action === 'paid'
            ? `${count === 1 ? 'Bill' : `${count} bills`} marked paid — the payment is on the sheet.`
            : `${count === 1 ? 'Bill' : `${count} bills`} marked unpaid.`
        );
        setPaymentBills(null);
        setSelected([]);
        load();
      } else {
        setPaymentError(json.error || 'The payment could not be saved.');
      }
    } catch (error) {
      setPaymentError('The payment could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  // The months that have bills on record, newest first.
  const months = useMemo(() => {
    const keys = new Set();
    for (const bill of bills) {
      const key = String(bill.invoice_date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(key)) keys.add(key);
    }
    return [...keys].sort().reverse();
  }, [bills]);

  // The bills in the chosen period.
  //
  // A month is the window Petpooja reports on. A custom period is any span
  // of days — for a quarter, for a financial year, for one supplier's
  // statement. A bill with no date belongs to no period, so it shows in
  // "All months" only.
  const scoped = useMemo(
    () => billsInPeriod(bills, { month, from, to }),
    [bills, month, from, to]
  );

  // What the period filter is saying, in words.
  const periodNoteText = useMemo(() => periodNote({ month, from, to }), [month, from, to]);

  // The bills, grouped by supplier.
  //
  // One supplier is one supplier, however it is spelled, and a **debit note**
  // — goods sent back to the supplier — comes off what is owed. Only the ones
  // raised in the period the unpaid bills sit in: a debit note in a period
  // whose bills were already paid was already deducted from that payment. The
  // rule is in `lib/debitNotes.js`, the same one the money-owed panel and the
  // Suppliers page go by.
  const grouped = dueBySupplier(scoped);
  const vendors = [...grouped.values()]
    .map((line) => ({
      ...line,
      vendor: line.name,
      // What is owed, once the debit notes are set off.
      net: line.net,
    }))
    .sort((a, b) => (sort === 'name' ? a.vendor.localeCompare(b.vendor) : b.net - a.net));

  // The suppliers the filter names.
  //
  // The rule is in `lib/financeBills.js` — the same rule the bill list uses,
  // seen from the supplier's side — so the two layouts can never disagree
  // about who is owed.
  const visible = vendors.filter((line) => supplierMatchesFilter(line, filter));

  // The same bills, one row each, in the order they were entered into the
  // books.
  //
  // The rule for which bills the filter names is the same one the supplier
  // view uses — it lives in `lib/financeBills.js`, so the two lists can never
  // answer "which bills are unpaid?" differently.
  const billRows = useMemo(() => {
    const kept = scoped.filter((bill) => billMatchesFilter(bill, filter));
    return billsInEntryOrder(kept, entryOrder);
  }, [scoped, filter, entryOrder]);

  const grandUnpaid = vendors.reduce((sum, line) => sum + line.net, 0);
  const grandUnpaidGross = vendors.reduce((sum, line) => sum + line.unpaid, 0);
  const grandPaid = vendors.reduce((sum, line) => sum + line.paid, 0);
  const grandReturns = vendors.reduce((sum, line) => sum + line.returns, 0);
  const grandReturnsOpen = vendors.reduce((sum, line) => sum + line.returnsOpen, 0);
  const unpaidCount = vendors.reduce((sum, line) => sum + line.unpaidCount, 0);

  // The suppliers we owe, with a bill still open. This is the number on the
  // **suppliers owed** card, and it is the length of the list the card opens
  // — the two always agree.
  const suppliersOwed = vendors.filter((line) => line.unpaidCount > 0).length;

  // What the list is showing, in words — so the reader can tell, without
  // counting, whether the list has been narrowed.
  const showingText = showingNote(
    filter,
    view,
    view === 'bills' ? billRows.length : visible.length,
    view === 'bills' ? scoped.length : vendors.length
  );

  // The bills that are picked for a payment.
  const selectedBills = useMemo(
    () => bills.filter((bill) => selected.includes(bill.id)),
    [bills, selected]
  );
  const selectedTotal = selectedBills.reduce((sum, bill) => sum + Number(bill.amount || 0), 0);

  // The bills could not be loaded, so the figures are unknown.
  //
  // The page says so, in place — rather than showing cards that read ₹0,
  // because ₹0 is a figure a reader believes, and here it would be a lie.
  if (loadError) {
    return (
      <main className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <div className="flex items-center gap-3 mb-6">
            <Link href="/finance" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
              ← Back to Finance
            </Link>
            <span className="text-ink-muted text-sm">Finance / Bills</span>
          </div>

          <div className="page-head mb-10">
            <h1 className="page-title font-serif text-4xl lg:text-5xl">Bills</h1>
            <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
              What the restaurant owes its suppliers.
            </p>
          </div>

          <div className="bg-bad-wash border border-bad/40 rounded-card p-6 max-w-2xl">
            <p className="text-ink font-medium mb-1">The bills could not be loaded</p>
            <p className="text-sm text-ink-soft mb-5">{loadError}</p>
            <button
              type="button"
              onClick={load}
              disabled={isLoading}
              className="btn-secondary text-sm px-4 py-2 disabled:opacity-50"
            >
              {isLoading ? 'Trying again…' : 'Try again'}
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/finance" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Back to Finance
          </Link>
          <span className="text-ink-muted text-sm">Finance / Bills</span>
        </div>

        <div className="page-head mb-10">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Bills</h1>
          <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
            What the restaurant owes its suppliers. The bills come from the nightly Petpooja pull;
            a bill typed by hand sits in the same list.
          </p>
          <p className="text-sm text-ink-soft mt-3">
            <strong className="font-medium text-ink">For</strong> is the month the cost belongs to,
            which is not always the month the bill is dated in — KSEB raises its power bill on the
            first, for the month before. Click the month to change it.
          </p>
        </div>

        {/* The four figures of the period.

            Each one is a button. The reader's next question after a figure is
            always *which bills make this up?* — and the list below is those
            bills — so clicking a card opens the list behind it and says which
            one is open. The card that is open says so on its face. */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
          <button
            type="button"
            onClick={() => drill(cardFor('unpaid'))}
            aria-pressed={filter === 'unpaid'}
            className={cardClass('unpaid')}
          >
            <p className="flex items-baseline justify-between gap-2 mb-2">
              <span className="text-ink-muted text-sm font-medium uppercase tracking-wide">
                Still owed
              </span>
              {filter === 'unpaid' && <span className="text-accent text-xs font-medium">Showing</span>}
            </p>
            <p className="text-ink text-3xl font-medium">₹{grandUnpaid.toLocaleString('en-IN')}</p>
            <p className="text-xs text-ink-soft mt-1">
              {unpaidCount} unpaid bill(s)
              {grandReturns > 0 && ` · ${payableWorking(grandUnpaidGross, grandReturnsOpen, true)}`}
            </p>
            {grandReturns > grandReturnsOpen && (
              <p className="text-xs text-ink-muted mt-0.5">
                ₹{(grandReturns - grandReturnsOpen).toLocaleString('en-IN')} of debit notes belong to
                bills already settled
              </p>
            )}
          </button>
          <button
            type="button"
            onClick={() => drill(cardFor('paid'))}
            aria-pressed={filter === 'paid'}
            className={cardClass('paid')}
          >
            <p className="flex items-baseline justify-between gap-2 mb-2">
              <span className="text-ink-muted text-sm font-medium uppercase tracking-wide">
                Already paid
              </span>
              {filter === 'paid' && <span className="text-accent text-xs font-medium">Showing</span>}
            </p>
            <p className="text-ink text-3xl font-medium">₹{grandPaid.toLocaleString('en-IN')}</p>
            <p className="text-xs text-ink-soft mt-1">Marked settled</p>
          </button>
          <button
            type="button"
            onClick={() => drill(cardFor('returns'))}
            aria-pressed={filter === 'returns'}
            className={cardClass('returns')}
          >
            <p className="flex items-baseline justify-between gap-2 mb-2">
              <span className="text-ink-muted text-sm font-medium uppercase tracking-wide">
                Debit notes
              </span>
              {filter === 'returns' && <span className="text-accent text-xs font-medium">Showing</span>}
            </p>
            <p className="text-ink text-3xl font-medium">₹{grandReturns.toLocaleString('en-IN')}</p>
            <p className="text-xs text-ink-soft mt-1">
              Goods returned to suppliers — ₹{grandReturnsOpen.toLocaleString('en-IN')} of it still comes off what is owed
            </p>
          </button>
          <button
            type="button"
            onClick={() => drill(cardFor('owed'))}
            aria-pressed={filter === 'owed'}
            className={cardClass('owed')}
          >
            <p className="flex items-baseline justify-between gap-2 mb-2">
              <span className="text-ink-muted text-sm font-medium uppercase tracking-wide">
                Suppliers owed
              </span>
              {filter === 'owed' && <span className="text-accent text-xs font-medium">Showing</span>}
            </p>
            <p className="text-ink text-3xl font-medium">{suppliersOwed}</p>
            <p className="text-xs text-ink-soft mt-1">With an open bill</p>
          </button>
        </div>

        {/* The totals are of the bills in the period — so when a period is
            chosen, it says so rather than letting the figures be read as
            what the restaurant owes in total. */}
        {month !== 'all' && (
          <p className="text-xs text-ink-soft -mt-6 mb-8">
            These totals are of the bills in the period chosen below.
          </p>
        )}

        <div className="flex items-center gap-3 mb-6 flex-wrap">
          {FILTERS.map((option) => (
            <button
              key={option.value}
              onClick={() => setFilter(option.value)}
              className={`px-4 py-2 rounded-control text-sm border ${
                filter === option.value
                  ? 'bg-ink text-white border-ink'
                  : 'bg-surface border-rule text-ink-soft'
              }`}
            >
              {option.label}
            </button>
          ))}
          {/*
              How the list is laid out. The supplier list is the one you act
              on; the bill-by-bill list is the one you check — it says when
              each bill came into the books.
          */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-ink-soft">See</span>
            <div className="flex gap-2">
              {VIEWS.map((option) => (
                <button
                  key={option.value}
                  onClick={() => setView(option.value)}
                  className={`px-3 py-2 rounded-control text-xs border ${
                    view === option.value
                      ? 'bg-ink text-white border-ink'
                      : 'bg-surface border-rule text-ink-soft'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          {/*
              Which way the list is ordered. Who we owe the most to is the
              default for the suppliers; for the bills it is the order they
              were entered in.
          */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-ink-soft">Order</span>
            <div className="flex gap-2">
              {(view === 'supplier' ? SORTS : ENTRY_ORDERS).map((option) => (
                <button
                  key={option.value}
                  onClick={() =>
                    view === 'supplier' ? setSort(option.value) : setEntryOrder(option.value)
                  }
                  className={`px-3 py-2 rounded-control text-xs border ${
                    (view === 'supplier' ? sort : entryOrder) === option.value
                      ? 'bg-ink text-white border-ink'
                      : 'bg-surface border-rule text-ink-soft'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          {/*
              Entering a bill has its own page, so a biller never has to open
              this one. The link points there rather than at a form.
          */}
          <Link href="/finance/invoice-entry" className="text-xs text-accent hover:underline ml-auto">
            To enter a new bill → Invoice Entry
          </Link>
        </div>

        {/* Where a bill's paid state comes from. A bill from Petpooja is
            marked paid in Petpooja; a bill on the accountant's sheet is
            marked paid here, and the payment is written into the sheet so
            the record and the books never disagree. */}
        <p className="text-xs text-ink-soft mb-4 max-w-3xl">
          A bill that came from <strong>Petpooja</strong> is marked paid in Petpooja — the books
          read that from the purchase report, twice a week, or the moment you ask for it below. A
          bill entered on the Invoice Entry page or in the accountant&apos;s sheet is marked paid
          here, and the payment is written into the sheet, which is what the books follow.
        </p>

        {/* The check, asked for by hand.

            The suppliers are paid together on one day, and the answer is wanted
            the same afternoon — so the same refresh the schedule runs can be
            asked for here. It reads the last 90 days of purchases from
            Petpooja, so it takes a minute or two. */}
        <div className="flex items-center gap-3 mb-6 flex-wrap">
          <button
            onClick={checkPetpooja}
            disabled={checking}
            className="btn-secondary text-sm px-4 py-2 disabled:opacity-50"
          >
            {checking ? 'Checking Petpooja…' : 'Check Petpooja for payments'}
          </button>
          <p className="text-xs text-ink-soft">
            Reads the last 90 days of purchases from Petpooja and puts the paid state right. A minute
            or two.
          </p>
        </div>

        {checkResult && (
          <div
            className={`mb-6 panel border rounded-card px-5 py-4 ${
              checkResult.ok
                ? 'bg-surface border-rule'
                : 'bg-bad-wash border-bad/40'
            }`}
          >
            {checkResult.ok ? (
              <>
                <p className="text-sm text-ink">
                  Checked Petpooja. The bills below are up to date.
                </p>
                {checkResult.lines.map((line) => (
                  <p key={line} className="text-xs text-ink-soft mt-1">
                    {line.replace(/^[^\w(]*/, '')}
                  </p>
                ))}
              </>
            ) : (
              <p className="text-sm text-bad">
                Petpooja could not be read: {checkResult.error}
              </p>
            )}
          </div>
        )}

        {/* The bills that are picked, and what can be done with them. */}
        {selectedBills.length > 0 && (
          <div className="sticky top-4 z-10 mb-4 panel bg-surface border border-rule rounded-card px-5 py-4 flex items-center gap-4 flex-wrap">
            <p className="text-sm">
              <strong>{selectedBills.length}</strong> bill(s) picked ·{' '}
              ₹{selectedTotal.toLocaleString('en-IN')}
            </p>
            <button onClick={() => openPayment(selectedBills)} className="btn-primary text-sm px-4 py-2">
              Mark them paid
            </button>
            <button onClick={() => setSelected([])} className="btn-secondary text-sm px-3 py-2">
              Clear
            </button>
            <p className="text-xs text-ink-soft">
              They were paid under one transfer, so one payment is asked for.
            </p>
          </div>
        )}

        <div className="flex items-center gap-3 mb-8 flex-wrap">
          <label htmlFor="bills-month" className="text-sm text-ink-soft">
            Period
          </label>
          <select
            id="bills-month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="field w-auto min-w-[11rem] text-sm py-1.5 px-2.5"
          >
            <option value="all">All months</option>
            {months.map((key) => (
              <option key={key} value={key}>{monthLabel(key)}</option>
            ))}
            <option value="custom">Custom period…</option>
          </select>

          {/* A custom period — any span of days. */}
          {month === 'custom' && (
            <div className="flex items-center gap-2 flex-wrap">
              <label htmlFor="bills-from" className="text-sm text-ink-soft">
                From
              </label>
              <input
                id="bills-from"
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="field w-auto text-sm py-1.5 px-2.5"
              />
              <label htmlFor="bills-to" className="text-sm text-ink-soft">
                To
              </label>
              <input
                id="bills-to"
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="field w-auto text-sm py-1.5 px-2.5"
              />
              {(from || to) && (
                <button
                  onClick={() => {
                    setFrom('');
                    setTo('');
                  }}
                  className="text-xs text-accent hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
          )}

          <p className="text-xs text-ink-soft">{periodNoteText}</p>
        </div>

        {message && <p className="mb-4 text-sm text-ink-soft">{message}</p>}

        {/* What the list is showing.

            The reader has to be able to tell, without counting rows, which
            bills are in it — and clicking a card further up the page brings
            this line into view. */}
        {!isLoading && (
          <p ref={listRef} className="text-xs text-ink-soft mb-4 scroll-mt-4">
            {showingText}
          </p>
        )}

        {isLoading ? (
          <p className="py-12 text-center text-ink-soft">Loading the bills…</p>
        ) : (view === 'bills' ? billRows.length : visible.length) === 0 ? (
          <div className="panel bg-surface border border-rule rounded-card p-12 text-center">
            <p className="text-ink font-medium mb-2">Nothing here</p>
            <p className="text-sm text-ink-soft">{emptyNote(filter, view)}</p>
          </div>
        ) : view === 'bills' ? (
          <>
            {/* What "entered" means. It is not the date on the bill, and the
                whole point of this list is the difference between the two. */}
            <p className="text-xs text-ink-soft mb-4 max-w-3xl">
              <strong>Entered</strong> is when the bill came into the books — the moment it was typed
              in, or the moment the nightly pull brought it in. It is not the date on the bill,
              which is in the <strong>Dated</strong> column, and the two are often far apart. Two
              copies of the same bill would sit one under the other here.
            </p>

            <div className="panel bg-surface border border-rule rounded-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[58rem]">
                  <thead>
                    <tr className="table-head">
                      <th className="table-cell w-8" />
                      <th className="table-cell text-left">Entered</th>
                      <th className="table-cell text-left">Supplier</th>
                      <th className="table-cell text-left">Bill</th>
                      <th className="table-cell text-left">Dated</th>
                      <th className="table-cell text-left">For</th>
                      <th className="table-cell text-right">Amount</th>
                      <th className="table-cell text-right">Status</th>
                      <th className="table-cell text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {billRows.map((bill) => (
                      <tr key={bill.id} className="border-t border-rule-soft">
                        <PickCell bill={bill} selected={selected} onToggle={toggleSelected} />
                        <EnteredCell bill={bill} />
                        <SupplierCell bill={bill} />
                        <BillCell bill={bill} />
                        <DateCell bill={bill} />
                        <PeriodCell
                          bill={bill}
                          editing={periodEdit?.id === bill.id}
                          draft={periodEdit || { start: '', end: '' }}
                          saving={periodSaving}
                          onEdit={() => openPeriod(bill)}
                          onChange={setPeriodEdit}
                          onSave={savePeriod}
                          onCancel={() => setPeriodEdit(null)}
                        />
                        <AmountCell bill={bill} />
                        <StatusCell bill={bill} />
                        <ActionCell
                          bill={bill}
                          onOpenPayment={openPayment}
                          onMarkUnpaid={(row) => setPaid(row, false)}
                        />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-3">
            {visible.map((line) => {
              const isOpen = openVendor === line.vendor;
              // **The working behind the figure** — what is owed, less the
              // debit notes that come off it.
              const working = dueWorking(line);
              return (
                <div key={line.vendor} className="panel bg-surface border border-rule rounded-card overflow-hidden">
                  <button
                    onClick={() => setOpenVendor(isOpen ? null : line.vendor)}
                    className="w-full flex items-start justify-between gap-4 p-5 text-left hover:bg-page"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-ink truncate">{line.vendor}</p>
                      <p className="text-xs text-ink-soft mt-1">
                        {line.unpaidCount} unpaid of {line.billCount} bill(s)
                        {line.oldestDate && ` · oldest ${line.oldestDate}`}
                      </p>
                    </div>

                    {/* **The net payable is the boldest thing on the line** — it
                        is what the restaurant owes this supplier — and the
                        working sits right below it, because a figure nobody can
                        check is a figure they have to take on trust.

                        A debit note that does not come off is named too: a
                        supplier with ₹2,28,309 of debit notes that were
                        settled along with the bills they belong to must not
                        read as a supplier with no debit notes at all. */}
                    <div className="text-right shrink-0">
                      {line.net !== 0 && (
                        <p className="font-serif text-2xl lg:text-3xl text-bad font-medium leading-tight">
                          ₹{line.net.toLocaleString('en-IN')}
                        </p>
                      )}
                      {line.unpaid > 0 && (
                        <p className="text-xs text-ink-soft mt-1">{working.working}</p>
                      )}
                      {working.settledNote && (
                        <p className="text-xs text-ink-muted mt-0.5">{working.settledNote}</p>
                      )}
                      {line.paid > 0 && (
                        <p className="text-xs text-ink-soft mt-1">
                          ₹{line.paid.toLocaleString('en-IN')} paid
                        </p>
                      )}
                    </div>
                  </button>

                  {isOpen && (
                    <table className="w-full text-sm border-t border-rule-soft">
                      <thead>
                        <tr className="table-head">
                          <th className="table-cell w-8" />
                          <th className="table-cell text-left">Bill</th>
                          <th className="table-cell text-left">Date</th>
                          <th className="table-cell text-left">For</th>
                          <th className="table-cell text-right">Amount</th>
                          <th className="table-cell text-right">Status</th>
                          <th className="table-cell text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {line.rows
                          .filter((bill) => billMatchesFilter(bill, filter))
                          .map((bill) => (
                            <tr key={bill.id} className="border-t border-rule-soft">
                              <PickCell bill={bill} selected={selected} onToggle={toggleSelected} />
                              <BillCell bill={bill} />
                              <DateCell bill={bill} />
                              <PeriodCell
                                bill={bill}
                                editing={periodEdit?.id === bill.id}
                                draft={periodEdit || { start: '', end: '' }}
                                saving={periodSaving}
                                onEdit={() => openPeriod(bill)}
                                onChange={setPeriodEdit}
                                onSave={savePeriod}
                                onCancel={() => setPeriodEdit(null)}
                              />
                              <AmountCell bill={bill} />
                              <StatusCell bill={bill} />
                              <ActionCell
                                bill={bill}
                                onOpenPayment={openPayment}
                                onMarkUnpaid={(row) => setPaid(row, false)}
                              />
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* The payment.
          The date it was paid, how it was paid and the bank's reference for
          it — written into the sheet, which is the record the books follow. */}
      {paymentBills && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 p-4 sm:p-6 overflow-y-auto">
          <div className="panel bg-surface rounded-card shadow-float w-full max-w-xl mt-10 sm:mt-20">
            <div className="panel-body p-8">
              <h2 className="font-serif text-2xl text-ink mb-2">
                {paymentBills.length === 1
                  ? 'Mark this bill paid'
                  : `Mark ${paymentBills.length} bills paid`}
              </h2>
              <p className="text-sm text-ink-soft mb-6">
                The payment is written into the accountant&apos;s sheet, and the sheet is what the
                books follow.
              </p>

              <ul className="text-sm mb-6">
                {paymentBills.map((bill) => (
                  <li
                    key={bill.id}
                    className="flex justify-between gap-4 border-b border-rule-soft py-2"
                  >
                    <span className="truncate">
                      {bill.vendor_name}
                      {bill.invoice_number ? ` · ${bill.invoice_number}` : ''}
                    </span>
                    <span className="text-ink-soft shrink-0">
                      ₹{Number(bill.amount || 0).toLocaleString('en-IN')}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="space-y-5">
                <div className="field">
                  <label htmlFor="payment-date" className="field-label block text-sm font-medium mb-2">
                    Date of payment
                  </label>
                  <input
                    id="payment-date"
                    type="date"
                    value={payment.date}
                    onChange={(e) => setPayment((prev) => ({ ...prev, date: e.target.value }))}
                    required
                    className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                  />
                </div>

                <div className="field">
                  <label htmlFor="payment-mode" className="field-label block text-sm font-medium mb-2">
                    Form of payment
                  </label>
                  <input
                    id="payment-mode"
                    type="text"
                    list="payment-modes"
                    value={payment.mode}
                    onChange={(e) => setPayment((prev) => ({ ...prev, mode: e.target.value }))}
                    placeholder="UPI"
                    required
                    className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                  />
                  <datalist id="payment-modes">
                    {PAYMENT_MODES.map((mode) => (
                      <option key={mode} value={mode} />
                    ))}
                  </datalist>
                  <p className="text-xs text-ink-soft mt-1.5">
                    UPI, cash, a bank transfer — pick one of the usual ones or type your own.
                  </p>
                </div>

                <div className="field">
                  <label htmlFor="payment-reference" className="field-label block text-sm font-medium mb-2">
                    Bank reference (UTR)
                  </label>
                  <input
                    id="payment-reference"
                    type="text"
                    value={payment.reference}
                    onChange={(e) => setPayment((prev) => ({ ...prev, reference: e.target.value }))}
                    placeholder="UTR / reference number"
                    className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                  />
                  <p className="text-xs text-ink-soft mt-1.5">
                    The number the bank gave the payment. Leave it empty if it was paid in cash.
                  </p>
                </div>

                {paymentBills.length > 1 && (
                  <p className="text-xs text-ink-soft">
                    The same payment is written to every bill picked — they were all closed under
                    one transfer.
                  </p>
                )}

                {paymentError && <p className="text-sm text-bad">{paymentError}</p>}

                <div className="flex items-center gap-3 pt-2">
                  <button
                    onClick={() => savePayment('paid')}
                    disabled={saving}
                    className="btn-primary text-sm px-5 py-2.5 disabled:opacity-50"
                  >
                    {saving ? 'Saving…' : 'Mark as paid'}
                  </button>
                  <button
                    onClick={() => setPaymentBills(null)}
                    className="btn-secondary text-sm px-4 py-2"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
