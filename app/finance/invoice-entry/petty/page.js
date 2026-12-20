'use client';

import { useState, useEffect, useRef, useMemo, Fragment } from 'react';
import Link from 'next/link';
import {
  describePettyCorrection,
  isCashPayment,
  pettyBalance,
  pettyRunningBalance,
} from '../../../../lib/pettyCash.js';
// The petty cash float.
//
// One form with two kinds of entry:
//
//   Cash entry  money loaded into the float — it goes up
//   Expense     money spent out of the float — it comes down
//
// **The float is the cash in the drawer.** An expense paid in cash took money
// out of it; an expense paid by UPI, by card or by bank transfer did not, so
// it leaves the float exactly as it was. The rule lives in `lib/pettyCash.js`,
// so the page, the route and the checks cannot disagree about it.
//
// The balance is the running difference, and it is the money actually in the
// drawer. An expense over the balance shows red: the float has been overdrawn
// and needs a top-up.
//
// **An administrator may put a mistake right.** The form switches into
// "correcting" mode — the same form, not a second one — and the kind of the
// entry is fixed there, because a cash entry and an expense are two separate
// books and the voucher number says which one this is in. An entry can also be
// **taken out of the float altogether**, and both are written down.

const EXPENSE_CATEGORIES = [
  'Groceries',
  'Cleaning & supplies',
  'Petty repairs',
  'Transport / delivery',
  'Ice & gas',
  'Packaging',
  'Staff meal',
  'Other',
];

const PAYMENT_METHODS = ['Cash', 'UPI', 'Card', 'Bank transfer'];

export default function PettyCashPage() {
  const [ledger, setLedger] = useState([]);
  const [loading, setLoading] = useState(true);
  const [kind, setKind] = useState('expense');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [description, setDescription] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [paymentMethod, setPaymentMethod] = useState(PAYMENT_METHODS[0]);
  const [reference, setReference] = useState('');

  // The receipt — the bill, or the slip for a cash top-up.
  const [file, setFile] = useState(null);
  // So the file box can be emptied after an entry is saved.
  const fileBox = useRef(null);

  // The vouchers that are to be printed, and the box that picks them all.
  //
  // A full A4 sheet for every ten-rupee purchase is a waste of paper, so the
  // picked vouchers are printed the size of a cheque and packed onto one
  // sheet — ten to a sheet.
  const [picked, setPicked] = useState([]);
  const allBox = useRef(null);

  // **What this person may do, and what has been done to the float.**
  //
  // The route says which, so the controls on the page are the controls that
  // are allowed — and the record of every correction and every removal comes
  // with the ledger, so the drawer can be counted against it.
  const [canEdit, setCanEdit] = useState(false);
  const [corrections, setCorrections] = useState([]);

  // **The entry being put right**, and the entry being taken out. Both turn
  // the page into a single working state — there is one form, and it does one
  // thing at a time.
  const [correcting, setCorrecting] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [reason, setReason] = useState('');

  useEffect(() => {
    fetchLedger();
  }, []);

  const togglePick = (id) =>
    setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  const toggleAll = () =>
    setPicked((list) => (list.length === ledger.length ? [] : ledger.map((row) => row.id)));

  // The box at the head of the column says "some of them" when only some are
  // picked — a tick there would say "all of them", and that is not so.
  useEffect(() => {
    if (!allBox.current) return;
    allBox.current.indeterminate = picked.length > 0 && picked.length < ledger.length;
  }, [picked, ledger.length]);

  const pickedRows = ledger.filter((row) => picked.includes(row.id));
  const pickedTotal = pickedRows.reduce((sum, row) => sum + Number(row.amount || 0), 0);

  /**
   * The categories and the ways of payment, as the list offers them.
   *
   * **Whatever is already in the ledger is in the list.** An entry that was
   * filed under a category the closed list does not carry would otherwise be
   * shown under the first one, and a correction would silently change it.
   */
  const categories = useMemo(() => {
    const used = ledger.map((row) => row.category).filter(Boolean);
    return [...new Set([...EXPENSE_CATEGORIES, ...used])];
  }, [ledger]);

  const paymentMethods = useMemo(() => {
    const used = ledger.map((row) => row.payment_method).filter(Boolean);
    return [...new Set([...PAYMENT_METHODS, ...used])];
  }, [ledger]);

  async function fetchLedger() {
    try {
      const res = await fetch('/api/finance/petty-cash');
      const json = await res.json();
      if (json.success) {
        setLedger(json.data);
        setCanEdit(Boolean(json.canEdit));
        setCorrections(json.corrections || []);
      }
    } catch (error) {
      setMessage('Could not load the petty cash ledger.');
    } finally {
      setLoading(false);
    }
  }

  // The balance is the running difference: money in minus money out.
  const balance = pettyBalance(ledger);
  // And the balance after each entry, so a float that has gone short is seen
  // to be covered and then filled by the cash that comes later.
  const afterEach = pettyRunningBalance(ledger);

  // **The record of what was done to the float**, gathered by entry.
  const correctionsByEntry = useMemo(() => {
    const map = new Map();
    for (const record of corrections) {
      const list = map.get(record.entry_id) || [];
      list.push(record);
      map.set(record.entry_id, list);
    }
    return map;
  }, [corrections]);

  // **The entries that were taken out of the float.** They are gone from the
  // ledger — that is what taking one out means — so the record of them is
  // what is left, and it is what the drawer is counted against.
  const takenOut = useMemo(() => {
    const inLedger = new Set(ledger.map((row) => row.id));
    const out = [];
    for (const [entryId, list] of correctionsByEntry.entries()) {
      if (inLedger.has(entryId)) continue;
      const removal = list.find((record) => record.action === 'removed');
      if (!removal) continue;
      out.push({
        id: entryId,
        removal,
        changes: list.filter((record) => record.action === 'corrected'),
      });
    }
    return out.sort((a, b) => String(b.removal.created_at).localeCompare(String(a.removal.created_at)));
  }, [correctionsByEntry, ledger]);

  // **The kind of the entry on the form.** A correction carries the kind of
  // the entry it is correcting — the kind is fixed — so the form shows that
  // kind and the toggle is locked.
  const formKind = correcting ? correcting.type : kind;
  const isCashEntry = formKind === 'deposit';

  /** Put the form into "correcting" mode, with the entry's own figures. */
  function startCorrecting(entry) {
    setCorrecting(entry);
    setRemoving(null);
    setReason('');
    setMessage('');
    setAmount(String(entry.amount ?? ''));
    setDate(entry.date || new Date().toISOString().split('T')[0]);
    setDescription(entry.description || '');
    setVendorName(entry.vendor_name || '');
    setCategory(entry.category || categories[0]);
    setPaymentMethod(entry.payment_method || paymentMethods[0]);
    setReference(entry.reference || '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /** Leave the correction and go back to a blank form. */
  function cancelCorrecting() {
    setCorrecting(null);
    setReason('');
    setMessage('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setMessage('');

    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setMessage('Give an amount above zero.');
      return;
    }
    if (formKind === 'expense' && !vendorName.trim()) {
      setMessage('Say who it was paid to.');
      return;
    }

    // **A correction goes to the entry that is being corrected.** The kind is
    // not sent — it is fixed — and the receipt is not sent either: the file
    // sits in Drive under the voucher number, and a correction does not move
    // it.
    if (correcting) {
      await saveCorrection(correcting, value);
      return;
    }

    // The details and the receipt go up **together**, so the receipt can be
    // named after the voucher number the entry is about to carry.
    const body = new FormData();
    body.append('type', formKind);
    body.append('amount', String(value));
    body.append('date', date);
    if (formKind === 'deposit') {
      // A cash entry is money loaded into the float. **It does not ask where
      // the money came from** — the float is the cash in the drawer, and cash
      // in the drawer is a cash entry, whatever route the money took to get
      // here.
      body.append('description', description.trim() || 'Cash loaded into petty cash');
    } else {
      body.append('description', description.trim());
      body.append('vendor_name', vendorName.trim());
      body.append('category', category);
      body.append('payment_method', paymentMethod);
      body.append('reference', reference.trim());
    }
    if (file) body.append('file', file);

    try {
      setBusy(true);
      const res = await fetch('/api/finance/petty-cash', { method: 'POST', body });
      const json = await res.json();

      if (!json.success) {
        setMessage(json.error || 'Could not save the entry.');
        return;
      }

      const voucher = json.data?.voucher_no;
      setAmount('');
      setDescription('');
      setVendorName('');
      setReference('');
      setFile(null);
      if (fileBox.current) fileBox.current.value = '';
      setMessage(
        (formKind === 'deposit'
          ? 'Cash loaded into petty cash.'
          : isCashPayment(paymentMethod)
            ? 'Expense recorded — it comes off the float.'
            : 'Expense recorded — no cash left the drawer, so the float is unchanged.') +
          (voucher ? ` Voucher ${voucher}.` : '')
      );
      fetchLedger();
    } catch (error) {
      setMessage('Could not save the entry.');
    } finally {
      setBusy(false);
    }
  }

  /** The correction itself — the entry put right, and written down. */
  async function saveCorrection(entry, value) {
    const body = {
      amount: value,
      date,
      description: description.trim(),
    };
    if (entry.type === 'expense') {
      body.vendor_name = vendorName.trim();
      body.category = category;
      body.payment_method = paymentMethod;
      body.reference = reference.trim();
    }
    if (reason.trim()) body.reason = reason.trim();

    try {
      setBusy(true);
      const res = await fetch(`/api/finance/petty-cash/${entry.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();

      if (!json.success) {
        setMessage(json.error || 'Could not save the correction.');
        return;
      }

      const changed = (json.changes || []).length;
      setMessage(
        changed
          ? `Voucher ${entry.voucher_no || ''} corrected — it is written down under the entry.`.trim()
          : 'Nothing was different, so nothing was changed.',
      );
      cancelCorrecting();
      fetchLedger();
    } catch (error) {
      setMessage('Could not save the correction.');
    } finally {
      setBusy(false);
    }
  }

  /** Take an entry out of the float — the drawer is counted without it. */
  async function removeEntry(entry) {
    const why = reason.trim();
    if (!why) {
      setMessage('Say why the entry is being taken out of the float.');
      return;
    }

    try {
      setBusy(true);
      const res = await fetch(`/api/finance/petty-cash/${entry.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: why }),
      });
      const json = await res.json();

      if (!json.success) {
        setMessage(json.error || 'Could not take the entry out of the float.');
        return;
      }

      setRemoving(null);
      setReason('');
      setMessage(`Voucher ${entry.voucher_no || ''} taken out of the float — it is written down.`);
      fetchLedger();
    } catch (error) {
      setMessage('Could not take the entry out of the float.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/tools" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Tools
          </Link>
          <span className="text-ink-muted text-sm">Tools / Petty Cash</span>
        </div>

        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Petty Cash</h1>
          <p className="page-purpose text-ink-soft text-base lg:text-lg mt-3">
            The cash float. A cash entry loads money into it; an expense paid in cash takes money out of
            it. The balance is what is actually in the drawer.
          </p>
          <p className="text-sm text-ink-soft mt-2">
            An expense paid by UPI, by card or by bank transfer does not come out of the drawer, so it
            leaves the float as it was — but it is still a cost, and it is still counted against the month.
          </p>
          <p className="text-sm text-ink-soft mt-2">
            Every entry carries a voucher number — <span className="font-medium">EXP</span> for an
            expense, <span className="font-medium">CAS</span> for a cash entry — and a receipt can be
            attached to keep with it. The receipt stays on file; the voucher is what gets printed.
          </p>
          {canEdit && (
            <p className="text-sm text-ink-soft mt-2">
              A mistake in the float can be put right: <span className="font-medium">Correct</span> changes
              the entry and writes down what was changed, and <span className="font-medium">Take out</span>{' '}
              removes it from the float altogether. Both are recorded, so the drawer can be counted against
              the float and the two agree.
            </p>
          )}
        </div>

        <div className="panel bg-surface border border-rule rounded-card p-6 mb-8">
          <p className="text-ink-muted text-sm font-medium mb-2 uppercase tracking-wide">Balance in the float</p>
          <p className={`font-serif text-4xl ${balance < 0 ? 'text-warn' : 'text-ink'}`}>
            ₹{balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </p>
          {balance < 0 && (
            <p className="text-sm text-ink-soft mt-2">
              The float is short by ₹{Math.abs(balance).toLocaleString('en-IN', { minimumFractionDigits: 2 })}.
              That happens when somebody paid from their own hand and the cash is yet to come from the bank.
              The next cash entry covers the shortfall, and then fills the rest.
            </p>
          )}
        </div>

        <div className="panel bg-surface border border-rule rounded-card p-6 lg:p-8 mb-8 max-w-2xl">
          <div className="panel-body">
            {correcting && (
              <div className="mb-6 pb-6 border-b border-rule-soft">
                <p className="font-medium">
                  Correcting voucher {correcting.voucher_no || ''}
                </p>
                <p className="text-sm text-ink-soft mt-1">
                  The kind of an entry is fixed — a cash entry and an expense are two separate books, and
                  the voucher number says which one this is in. The receipt stays where it is.
                </p>
              </div>
            )}

            {/* **The kind of an entry is fixed**, so a correction does not
                offer a choice — it says what the entry is. */}
            {correcting ? (
              <p className="mb-8 text-sm">
                <span className={`pill ${isCashEntry ? 'pill-good' : 'pill-warn'}`}>
                  {isCashEntry ? 'Cash entry' : 'Expense'}
                </span>
                <span className="text-ink-soft ml-2">
                  — this is what the entry is, and it does not change.
                </span>
              </p>
            ) : (
              <div className="flex gap-2 mb-8">
                <button
                  type="button"
                  onClick={() => setKind('deposit')}
                  className={`px-5 py-2.5 rounded-control text-sm border ${
                    isCashEntry ? 'bg-ink text-white border-ink' : 'border-rule text-ink-soft'
                  }`}
                >
                  Cash entry
                </button>
                <button
                  type="button"
                  onClick={() => setKind('expense')}
                  className={`px-5 py-2.5 rounded-control text-sm border ${
                    !isCashEntry ? 'bg-ink text-white border-ink' : 'border-rule text-ink-soft'
                  }`}
                >
                  Expense
                </button>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="field">
                  <label className="field-label block text-sm font-medium mb-2">Amount (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    required
                    className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                  />
                </div>

                <div className="field">
                  <label className="field-label block text-sm font-medium mb-2">Date</label>
                  <input
                    type="date"
                    value={date}
                    max={new Date().toISOString().split('T')[0]}
                    onChange={(e) => setDate(e.target.value)}
                    required
                    className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                  />
                </div>

                {isCashEntry ? (
                  <div className="field md:col-span-2">
                    <label className="field-label block text-sm font-medium mb-2">What it was for</label>
                    <input
                      type="text"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="e.g. Monday float for the kitchen"
                      className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                    />
                    <p className="text-xs text-ink-soft mt-1.5">
                      Money put into the drawer. It covers any shortfall first, and then fills the rest.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="field">
                      <label className="field-label block text-sm font-medium mb-2">Paid to</label>
                      <input
                        type="text"
                        value={vendorName}
                        onChange={(e) => setVendorName(e.target.value)}
                        placeholder="Who was paid"
                        required
                        className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                      />
                    </div>
                    <div className="field">
                      <label className="field-label block text-sm font-medium mb-2">Category</label>
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                        className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                      >
                        {categories.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label className="field-label block text-sm font-medium mb-2">Paid by</label>
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value)}
                        className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                      >
                        {paymentMethods.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                      <p className="text-xs text-ink-soft mt-1.5">
                        {isCashPayment(paymentMethod)
                          ? 'Paid in cash, so it came out of the drawer and the float goes down by this much.'
                          : 'Paid another way, so no cash passed through the drawer. The float is left as it was, and the cost is still counted.'}
                      </p>
                    </div>
                    <div className="field">
                      <label className="field-label block text-sm font-medium mb-2">Receipt / reference</label>
                      <input
                        type="text"
                        value={reference}
                        onChange={(e) => setReference(e.target.value)}
                        placeholder="Bill number or receipt"
                        className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                      />
                    </div>
                    <div className="field md:col-span-2">
                      <label className="field-label block text-sm font-medium mb-2">What it was for</label>
                      <input
                        type="text"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="e.g. Two bags of ice for the weekend"
                        className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                      />
                    </div>
                  </>
                )}
              </div>

              {/* **The receipt is not changed.** The file sits in Drive under the
                  voucher number, so a correction leaves it where it is. */}
              {!correcting && (
                <div className="field">
                  <label className="field-label block text-sm font-medium mb-2">
                    {isCashEntry ? 'The slip (if you have one)' : 'The receipt'}
                  </label>
                  <input
                    ref={fileBox}
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                    className="w-full text-sm text-ink-soft file:mr-3 file:px-4 file:py-2 file:rounded-control file:border file:border-rule file:bg-surface file:text-sm file:text-ink"
                  />
                  <p className="text-xs text-ink-soft mt-1.5">
                    {file
                      ? `Attached — ${file.name}`
                      : 'A PDF or a photograph of the receipt. It goes into the restaurant’s Drive folder, named after its voucher number, so the folder reads as the voucher book.'}
                  </p>
                </div>
              )}

              {correcting && (
                <div className="field">
                  <label className="field-label block text-sm font-medium mb-2">Why? (optional)</label>
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="What was wrong with it"
                    className="w-full px-3 py-2 border border-rule rounded-control focus:outline-none focus:border-accent"
                  />
                  <p className="text-xs text-ink-soft mt-1.5">
                    What was changed is written down either way — this is the reason beside it.
                  </p>
                </div>
              )}

              <div className="flex gap-4 pt-2 flex-wrap">
                <button type="submit" disabled={busy} className="btn-primary px-6 py-3 disabled:opacity-50">
                  {busy
                    ? 'Saving…'
                    : correcting
                      ? 'Save the correction'
                      : isCashEntry
                        ? 'Load cash'
                        : 'Record expense'}
                </button>
                {correcting && (
                  <button type="button" onClick={cancelCorrecting} className="btn-secondary px-6 py-3">
                    Cancel
                  </button>
                )}
              </div>

              {message && (
                <p className="text-sm text-ink-soft">{message}</p>
              )}
            </form>
          </div>
        </div>

        {/* The vouchers that are picked, and what can be done with them.

            A full A4 sheet for a ten-rupee purchase is a waste of paper, so
            the picked vouchers are printed the size of a cheque and packed
            onto one sheet — ten to a sheet. */}
        {picked.length > 0 && (
          <div className="sticky top-4 z-10 mb-4 panel bg-surface border border-rule rounded-card px-5 py-4 flex items-center gap-4 flex-wrap">
            <p className="text-sm">
              <strong>{picked.length}</strong> voucher(s) picked · ₹{pickedTotal.toLocaleString('en-IN')}
            </p>
            <Link
              href={`/finance/invoice-entry/petty/vouchers?ids=${picked.join(',')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-primary text-sm px-4 py-2"
            >
              {picked.length === 1 ? 'Print it on one sheet' : 'Print them on one sheet'}
            </Link>
            <button type="button" onClick={() => setPicked([])} className="btn-secondary text-sm px-3 py-2">
              Clear
            </button>
            <p className="text-xs text-ink-soft">
              Ten to a sheet, each the size of a cheque. The receipt stays on file — open it from
              the ledger.
            </p>
          </div>
        )}

        <div className="panel bg-surface border border-rule rounded-card overflow-hidden">
          <h2 className="text-lg font-medium text-ink p-6 pb-4">The ledger</h2>
          <p className="text-xs text-ink-soft px-6 pb-4 -mt-2">
            Tick the vouchers to print them together — ten to a sheet, each the size of a cheque.
          </p>
          <p className="text-xs text-ink-soft px-6 pb-4 -mt-2">
            The float is the cash in the drawer. An expense paid another way did not come out of the
            drawer, so nothing is shown against “Out of the float” and the float is left as it was.
          </p>
          {loading ? (
            <p className="p-6 pt-0 text-ink-soft">Loading…</p>
          ) : ledger.length === 0 ? (
            <p className="p-6 pt-0 text-ink-soft">
              Nothing recorded yet. A cash entry loads the float to begin with.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="table-head">
                  <th className="table-cell text-left w-10">
                    <input
                      ref={allBox}
                      type="checkbox"
                      checked={ledger.length > 0 && picked.length === ledger.length}
                      onChange={toggleAll}
                      aria-label="Pick every voucher"
                    />
                  </th>
                  <th className="table-cell text-left">Date</th>
                  <th className="table-cell text-left">Voucher</th>
                  <th className="table-cell text-left">Entry</th>
                  <th className="table-cell text-left">Details</th>
                  <th className="table-cell text-right">Into the float</th>
                  <th className="table-cell text-right">Out of the float</th>
                  <th className="table-cell text-right">Float after</th>
                  <th className="table-cell text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((item) => {
                  const isDeposit = item.type === 'deposit';
                  // **The float is the cash in the drawer** — an expense paid
                  // any other way did not come out of it.
                  const paidInCash = isCashPayment(item.payment_method);
                  const mine = correctionsByEntry.get(item.id) || [];
                  // **The accountant's sheet is the record of its own rows**, so
                  // a correction is made there and comes in on the next pull.
                  const fromSheet = item.source === 'sheet';
                  const isRemoving = removing?.id === item.id;
                  return (
                    <Fragment key={item.id}>
                      <tr className="border-t border-rule-soft">
                        <td className="table-cell">
                          <input
                            type="checkbox"
                            checked={picked.includes(item.id)}
                            onChange={() => togglePick(item.id)}
                            aria-label={`Pick voucher ${item.voucher_no || item.id}`}
                          />
                        </td>
                        <td className="table-cell text-ink-soft whitespace-nowrap">{item.date}</td>
                        <td className="table-cell whitespace-nowrap">
                          <span className="font-medium">{item.voucher_no || '—'}</span>
                        </td>
                        <td className="table-cell">
                          <span className={`pill ${isDeposit ? 'pill-good' : 'pill-warn'}`}>
                            {isDeposit ? 'Cash entry' : 'Expense'}
                          </span>
                        </td>
                        <td className="table-cell">
                          <span className="font-medium">{item.vendor_name || item.description || '—'}</span>
                          {isDeposit && item.description && item.vendor_name && (
                            <span className="block text-xs text-ink-soft">{item.description}</span>
                          )}
                          {!isDeposit && !paidInCash && (
                            <span className="block text-xs text-ink-soft">
                              ₹{Number(item.amount).toLocaleString('en-IN')} · paid by {item.payment_method} —
                              not from the drawer
                            </span>
                          )}
                          {!isDeposit && paidInCash && item.payment_method && (
                            <span className="block text-xs text-ink-soft">{item.payment_method}</span>
                          )}
                        </td>
                        <td className="table-cell text-right text-good whitespace-nowrap">
                          {isDeposit ? `₹${Number(item.amount).toLocaleString('en-IN')}` : ''}
                        </td>
                        <td className="table-cell text-right text-bad whitespace-nowrap">
                          {!isDeposit && paidInCash ? `₹${Number(item.amount).toLocaleString('en-IN')}` : ''}
                        </td>
                        <td className="table-cell text-right whitespace-nowrap">
                          {(() => {
                            const after = afterEach.get(item.id);
                            if (after === undefined) return '—';
                            return (
                              <span className={after < 0 ? 'text-warn' : 'text-ink-soft'}>
                                ₹{after.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="table-cell text-right">
                          <div className="flex items-center justify-end gap-3">
                            {item.receipt_url && (
                              <a
                                href={item.receipt_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-accent hover:underline text-xs"
                              >
                                Receipt
                              </a>
                            )}
                            {canEdit && !fromSheet && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => startCorrecting(item)}
                                  className="text-accent hover:underline text-xs whitespace-nowrap"
                                >
                                  Correct
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRemoving(isRemoving ? null : item);
                                    setCorrecting(null);
                                    setReason('');
                                    setMessage('');
                                  }}
                                  className="text-bad hover:underline text-xs whitespace-nowrap"
                                >
                                  Take out
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* **What was done to this entry**, and the panel that
                          takes it out of the float. */}
                      {(mine.length > 0 || isRemoving) && (
                        <tr className="border-t border-rule-soft">
                          <td colSpan={9} className="table-cell">
                            {mine.length > 0 && (
                              <ul className="space-y-1.5">
                                {mine.map((record) => (
                                  <li key={record.id} className="text-xs text-ink-soft">
                                    <span className="font-medium text-ink">
                                      {record.action === 'removed' ? 'Taken out of the float' : 'Corrected'}
                                    </span>
                                    {record.action === 'corrected' && (
                                      <> — {describePettyCorrection(record.field, record.old_value, record.new_value)}</>
                                    )}
                                    {record.action === 'removed' && (
                                      <> — ₹{Number(record.removed_amount || 0).toLocaleString('en-IN')} off the float</>
                                    )}
                                    {record.reason && <> — “{record.reason}”</>}
                                    {record.created_by_name && (
                                      <span className="text-ink-muted">
                                        {' '}— {record.created_by_name}, {String(record.created_at).slice(0, 10)}
                                      </span>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}

                            {isRemoving && (
                              <div className="mt-3 pt-3 border-t border-rule-soft">
                                <p className="text-sm font-medium">
                                  Take voucher {item.voucher_no || ''} out of the float?
                                </p>
                                <p className="text-xs text-ink-soft mt-1">
                                  It leaves the float, so the balance and the drawer agree without it. The entry
                                  is kept in the record, with who took it out and why.
                                </p>
                                <input
                                  type="text"
                                  value={reason}
                                  onChange={(e) => setReason(e.target.value)}
                                  placeholder="Why it is being taken out"
                                  className="w-full max-w-md px-3 py-2 mt-3 border border-rule rounded-control focus:outline-none focus:border-accent"
                                />
                                <div className="flex gap-3 mt-3">
                                  <button
                                    type="button"
                                    onClick={() => removeEntry(item)}
                                    disabled={busy}
                                    className="btn-danger px-4 py-2 text-sm disabled:opacity-50"
                                  >
                                    {busy ? 'Taking it out…' : 'Take it out of the float'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRemoving(null);
                                      setReason('');
                                    }}
                                    className="btn-secondary px-4 py-2 text-sm"
                                  >
                                    Keep it
                                  </button>
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* **The entries that were taken out of the float.** They are gone
            from the ledger — that is what taking one out means — so the
            record of them is what is left, and it is what the drawer is
            counted against. */}
        {takenOut.length > 0 && (
          <div className="panel bg-surface border border-rule rounded-card p-6 mt-8">
            <h2 className="text-lg font-medium text-ink">Taken out of the float</h2>
            <p className="text-xs text-ink-soft mt-2 mb-4">
              These entries are not in the float any more. They are kept here, with who took them out and
              why, so the drawer can be counted against the float and the two agree.
            </p>
            <ul className="space-y-4">
              {takenOut.map((entry) => (
                <li key={entry.id} className="text-sm">
                  <p>
                    <span className="font-medium">{entry.removal.voucher_no || '—'}</span>
                    {entry.removal.removed_date && (
                      <span className="text-ink-soft"> · {entry.removal.removed_date}</span>
                    )}
                    {entry.removal.removed_vendor_name && (
                      <span className="text-ink-soft"> · {entry.removal.removed_vendor_name}</span>
                    )}
                    <span className="text-ink-soft">
                      {' '}· ₹{Number(entry.removal.removed_amount || 0).toLocaleString('en-IN')}
                    </span>
                  </p>
                  {entry.removal.removed_description && (
                    <p className="text-xs text-ink-soft">{entry.removal.removed_description}</p>
                  )}
                  {entry.changes.map((record) => (
                    <p key={record.id} className="text-xs text-ink-soft">
                      Corrected — {describePettyCorrection(record.field, record.old_value, record.new_value)}
                      {record.reason && <> — “{record.reason}”</>}
                    </p>
                  ))}
                  {entry.removal.reason && (
                    <p className="text-xs text-ink-soft">Taken out — “{entry.removal.reason}”</p>
                  )}
                  {entry.removal.created_by_name && (
                    <p className="text-xs text-ink-muted">
                      {entry.removal.created_by_name} · {String(entry.removal.created_at).slice(0, 10)}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </main>
  );
}
