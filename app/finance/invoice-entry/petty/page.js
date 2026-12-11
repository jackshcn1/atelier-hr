'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { isCashPayment, pettyBalance, pettyRunningBalance } from '../../../../lib/pettyCash.js';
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

  async function fetchLedger() {
    try {
      const res = await fetch('/api/finance/petty-cash');
      const json = await res.json();
      if (json.success) setLedger(json.data);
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

  async function handleSubmit(e) {
    e.preventDefault();
    setMessage('');

    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setMessage('Give an amount above zero.');
      return;
    }
    if (kind === 'expense' && !vendorName.trim()) {
      setMessage('Say who it was paid to.');
      return;
    }

    // The details and the receipt go up **together**, so the receipt can be
    // named after the voucher number the entry is about to carry.
    const body = new FormData();
    body.append('type', kind);
    body.append('amount', String(value));
    body.append('date', date);
    if (kind === 'deposit') {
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
        (kind === 'deposit'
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

  const isCashEntry = kind === 'deposit';

  return (
    <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812]">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/tools" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Tools
          </Link>
          <span className="text-[#8b6f4e] text-sm">Tools / Petty Cash</span>
        </div>

        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Petty Cash</h1>
          <p className="page-purpose text-[#6b635c] text-base lg:text-lg mt-3">
            The cash float. A cash entry loads money into it; an expense paid in cash takes money out of
            it. The balance is what is actually in the drawer.
          </p>
          <p className="text-sm text-[#6b635c] mt-2">
            An expense paid by UPI, by card or by bank transfer does not come out of the drawer, so it
            leaves the float as it was — but it is still a cost, and it is still counted against the month.
          </p>
          <p className="text-sm text-[#6b635c] mt-2">
            Every entry carries a voucher number — <span className="font-medium">EXP</span> for an
            expense, <span className="font-medium">CAS</span> for a cash entry — and a receipt can be
            attached to keep with it. The receipt stays on file; the voucher is what gets printed.
          </p>
        </div>

        <div className="panel bg-white border border-[#ebe8e4] rounded-card shadow-sm p-6 mb-8">
          <p className="text-[#8b6f4e] text-sm font-medium mb-2 uppercase tracking-wide">Balance in the float</p>
          <p className={`font-serif text-4xl ${balance < 0 ? 'text-amber-700' : 'text-[#1e1812]'}`}>
            ₹{balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </p>
          {balance < 0 && (
            <p className="text-sm text-[#6b635c] mt-2">
              The float is short by ₹{Math.abs(balance).toLocaleString('en-IN', { minimumFractionDigits: 2 })}.
              That happens when somebody paid from their own hand and the cash is yet to come from the bank.
              The next cash entry covers the shortfall, and then fills the rest.
            </p>
          )}
        </div>

        <div className="panel bg-white border border-[#ebe8e4] rounded-card shadow-sm p-6 lg:p-8 mb-8 max-w-2xl">
          <div className="panel-body">
            <div className="flex gap-2 mb-8">
              <button
                type="button"
                onClick={() => setKind('deposit')}
                className={`px-5 py-2.5 rounded-control text-sm border ${
                  isCashEntry ? 'bg-[#1e1812] text-white border-[#1e1812]' : 'border-[#ebe8e4] text-[#6b635c]'
                }`}
              >
                Cash entry
              </button>
              <button
                type="button"
                onClick={() => setKind('expense')}
                className={`px-5 py-2.5 rounded-control text-sm border ${
                  !isCashEntry ? 'bg-[#1e1812] text-white border-[#1e1812]' : 'border-[#ebe8e4] text-[#6b635c]'
                }`}
              >
                Expense
              </button>
            </div>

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
                    className="w-full px-3 py-2 border border-[#ebe8e4] rounded-control focus:outline-none focus:border-[#8b6f4e]"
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
                    className="w-full px-3 py-2 border border-[#ebe8e4] rounded-control focus:outline-none focus:border-[#8b6f4e]"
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
                      className="w-full px-3 py-2 border border-[#ebe8e4] rounded-control focus:outline-none focus:border-[#8b6f4e]"
                    />
                    <p className="text-xs text-[#6b635c] mt-1.5">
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
                        className="w-full px-3 py-2 border border-[#ebe8e4] rounded-control focus:outline-none focus:border-[#8b6f4e]"
                      />
                    </div>
                    <div className="field">
                      <label className="field-label block text-sm font-medium mb-2">Category</label>
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                        className="w-full px-3 py-2 border border-[#ebe8e4] rounded-control focus:outline-none focus:border-[#8b6f4e]"
                      >
                        {EXPENSE_CATEGORIES.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label className="field-label block text-sm font-medium mb-2">Paid by</label>
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value)}
                        className="w-full px-3 py-2 border border-[#ebe8e4] rounded-control focus:outline-none focus:border-[#8b6f4e]"
                      >
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                      <p className="text-xs text-[#6b635c] mt-1.5">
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
                        className="w-full px-3 py-2 border border-[#ebe8e4] rounded-control focus:outline-none focus:border-[#8b6f4e]"
                      />
                    </div>
                    <div className="field md:col-span-2">
                      <label className="field-label block text-sm font-medium mb-2">What it was for</label>
                      <input
                        type="text"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="e.g. Two bags of ice for the weekend"
                        className="w-full px-3 py-2 border border-[#ebe8e4] rounded-control focus:outline-none focus:border-[#8b6f4e]"
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="field">
                <label className="field-label block text-sm font-medium mb-2">
                  {isCashEntry ? 'The slip (if you have one)' : 'The receipt'}
                </label>
                <input
                  ref={fileBox}
                  type="file"
                  accept="application/pdf,image/jpeg,image/png"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  className="w-full text-sm text-[#6b635c] file:mr-3 file:px-4 file:py-2 file:rounded-control file:border file:border-[#ebe8e4] file:bg-white file:text-sm file:text-[#1e1812]"
                />
                <p className="text-xs text-[#6b635c] mt-1.5">
                  {file
                    ? `Attached — ${file.name}`
                    : 'A PDF or a photograph of the receipt. It goes into the restaurant’s Drive folder, named after its voucher number, so the folder reads as the voucher book.'}
                </p>
              </div>

              <div className="flex gap-4 pt-2">
                <button type="submit" disabled={busy} className="btn-primary px-6 py-3 disabled:opacity-50">
                  {busy ? 'Saving…' : isCashEntry ? 'Load cash' : 'Record expense'}
                </button>
              </div>

              {message && (
                <p className="text-sm text-[#6b635c]">{message}</p>
              )}
            </form>
          </div>
        </div>

        {/* The vouchers that are picked, and what can be done with them.

            A full A4 sheet for a ten-rupee purchase is a waste of paper, so
            the picked vouchers are printed the size of a cheque and packed
            onto one sheet — ten to a sheet. */}
        {picked.length > 0 && (
          <div className="sticky top-4 z-10 mb-4 panel bg-white border border-[#ebe8e4] rounded-card shadow-sm px-5 py-4 flex items-center gap-4 flex-wrap">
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
            <p className="text-xs text-[#6b635c]">
              Ten to a sheet, each the size of a cheque. The receipt stays on file — open it from
              the ledger.
            </p>
          </div>
        )}

        <div className="panel bg-white border border-[#ebe8e4] rounded-card shadow-sm overflow-hidden">
          <h2 className="text-lg font-medium text-[#1e1812] p-6 pb-4">The ledger</h2>
          <p className="text-xs text-[#6b635c] px-6 pb-4 -mt-2">
            Tick the vouchers to print them together — ten to a sheet, each the size of a cheque.
          </p>
          <p className="text-xs text-[#6b635c] px-6 pb-4 -mt-2">
            The float is the cash in the drawer. An expense paid another way did not come out of the
            drawer, so nothing is shown against “Out of the float” and the float is left as it was.
          </p>
          {loading ? (
            <p className="p-6 pt-0 text-[#6b635c]">Loading…</p>
          ) : ledger.length === 0 ? (
            <p className="p-6 pt-0 text-[#6b635c]">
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
                  return (
                    <tr key={item.id} className="border-t border-[#f0ede9]">
                      <td className="table-cell">
                        <input
                          type="checkbox"
                          checked={picked.includes(item.id)}
                          onChange={() => togglePick(item.id)}
                          aria-label={`Pick voucher ${item.voucher_no || item.id}`}
                        />
                      </td>
                      <td className="table-cell text-[#6b635c] whitespace-nowrap">{item.date}</td>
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
                          <span className="block text-xs text-[#6b635c]">{item.description}</span>
                        )}
                        {!isDeposit && !paidInCash && (
                          <span className="block text-xs text-[#6b635c]">
                            ₹{Number(item.amount).toLocaleString('en-IN')} · paid by {item.payment_method} —
                            not from the drawer
                          </span>
                        )}
                        {!isDeposit && paidInCash && item.payment_method && (
                          <span className="block text-xs text-[#6b635c]">{item.payment_method}</span>
                        )}
                      </td>
                      <td className="table-cell text-right text-emerald-700 whitespace-nowrap">
                        {isDeposit ? `₹${Number(item.amount).toLocaleString('en-IN')}` : ''}
                      </td>
                      <td className="table-cell text-right text-rose-700 whitespace-nowrap">
                        {!isDeposit && paidInCash ? `₹${Number(item.amount).toLocaleString('en-IN')}` : ''}
                      </td>
                      <td className="table-cell text-right whitespace-nowrap">
                        {(() => {
                          const after = afterEach.get(item.id);
                          if (after === undefined) return '—';
                          return (
                            <span className={after < 0 ? 'text-amber-700' : 'text-[#6b635c]'}>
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
                              className="text-[#8b6f4e] hover:underline text-xs"
                            >
                              Receipt
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </main>
  );
}
