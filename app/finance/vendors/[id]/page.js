'use client';

/**
 * app/finance/vendors/[id]/page.js — one supplier, in full.
 *
 * What the Suppliers page shows as a line, opened up: who the supplier is,
 * every bill they have sent, every debit note against them, and what is
 * still owed.
 *
 * Nothing on this page is made up. If the books say nothing about a field, it
 * is blank.
 *
 * The one number that has to be right is **what is owed**. It is the same
 * figure the "money owed to suppliers" panel and the Bills page carry for
 * this supplier: the bills that have not been paid, less the **debit notes**
 * that come off them — the ones raised in the period those bills sit in. A
 * debit note in a period whose bills were already paid was already deducted
 * from that payment, so it has nothing left to reduce.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { sourceText } from '../../../../lib/expenseHelpers.js';
import {
  BILL_PERIOD_RULE_OPTIONS,
  periodLabel,
  resolvePeriod,
} from '../../../../lib/costPeriod.js';

const money = (value) => `₹${Number(value || 0).toLocaleString('en-IN')}`;

const dateText = (value) => {
  if (!value) return '—';
  const parsed = new Date(String(value).slice(0, 10) + 'T00:00:00');
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

export default function SupplierDetailPage({ params }) {
  const id = params?.id;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // The period the owner is looking at. Empty on either side means "all of
  // it" — so the page opens on everything on record, and a range narrows it.
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  // Which month this supplier's bills are for. It is a fact about the
  // supplier, so it is changed here — and every bill that follows the rule
  // moves with it.
  const [rule, setRule] = useState('same');
  const [ruleBusy, setRuleBusy] = useState(false);
  const [ruleNote, setRuleNote] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/finance/vendors/${id}`);
      const json = await res.json();
      if (json.success) {
        setData(json);
        setRule(json.vendor?.bill_period_rule || 'same');
        setError('');
      } else {
        setError(json.error || 'Could not load this supplier.');
      }
    } catch (err) {
      setError('Could not load this supplier.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Save the rule.
  const saveRule = async () => {
    setRuleBusy(true);
    setRuleNote('');
    try {
      const res = await fetch('/api/finance/vendors', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, bill_period_rule: rule }),
      });
      const json = await res.json();
      if (json.success) {
        setRuleNote(
          json.retagged
            ? `Saved. ${json.retagged} bill${json.retagged === 1 ? '' : 's'} moved with it.`
            : 'Saved.',
        );
        await load();
      } else {
        setRuleNote(json.error || 'That could not be saved.');
      }
    } catch {
      setRuleNote('That could not be saved.');
    } finally {
      setRuleBusy(false);
    }
  };

  if (loading) {
    return (
      <main className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <p className="text-sm text-ink-muted">Loading the supplier…</p>
        </div>
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <Link href="/finance/vendors" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Back to Suppliers
          </Link>
          <p className="note mt-6">{error || 'That supplier could not be found.'}</p>
        </div>
      </main>
    );
  }

  const { vendor, bills, debitNotes, totals } = data;
  const settled = bills.filter((bill) => bill.paid);

  // The ledger.
  //
  // Every bill that is not paid and every debit note, in date order, with a
  // running total — the statement for the period the owner is looking at.
  //
  // A debit note only comes off when it still has something to come off, and
  // that is decided by the one rule in `lib/debitNotes.js`: a note raised
  // before the bills were paid was already deducted from that payment. The
  // note says so on its own row, and it leaves the running total alone.
  const ledger = (() => {
    const rows = [];

    for (const bill of bills) {
      if (bill.paid) continue;
      const date = String(bill.invoice_date || '').slice(0, 10);
      if (from && date < from) continue;
      if (to && date > to) continue;
      rows.push({
        key: `bill-${bill.id}`,
        kind: 'bill',
        date,
        number: bill.invoice_number || '—',
        amount: Number(bill.amount || 0),
        source: bill.source,
        file: bill.invoice_attachment,
      });
    }

    for (const note of debitNotes) {
      // A note that is already in a payment made is **not part of what is due**.
      // It is on file — the list under the ledger has every one of them — but
      // the ledger is the statement of what is owed, and a note whose bills
      // were already settled has nothing left to come off. Showing it here
      // would put a line in the statement that never changes the answer.
      if (!note.open) continue;
      const date = String(note.date || note.invoice_date || '').slice(0, 10);
      if (from && date < from) continue;
      if (to && date > to) continue;
      rows.push({
        key: `note-${note.id}`,
        kind: 'note',
        date,
        number: note.invoice_number || '—',
        amount: Number(note.value || 0),
        source: note.source,
      });
    }

    // Date order, and on the same day a bill comes before the note against it.
    rows.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.kind === b.kind) return 0;
      return a.kind === 'bill' ? -1 : 1;
    });

    let balance = 0;
    let billsTotal = 0;
    let returnsTotal = 0;

    for (const row of rows) {
      if (row.kind === 'bill') {
        balance += row.amount;
        billsTotal += row.amount;
      } else {
        balance -= row.amount;
        returnsTotal += row.amount;
      }
      row.balance = balance;
    }

    return { rows, billsTotal, returnsTotal, net: billsTotal - returnsTotal };
  })();

  const ranged = !!(from || to);
  const rangeText = ranged
    ? `${from ? dateText(from) : 'the beginning'} to ${to ? dateText(to) : 'today'}`
    : '';

  const details = [
    ['Supplier name', vendor.name],
    ['GST number', vendor.gst_number],
    ['What they supply', vendor.description],
    ['Contact person', vendor.contact_person],
    ['Phone', vendor.phone],
    ['Email', vendor.email],
    ['Website', vendor.website],
    ['Rating', vendor.rating ? `${vendor.rating} out of 5` : ''],
    ['Defect rate', vendor.defect_rate ? `${vendor.defect_rate}%` : ''],
    ['Delivered on time', vendor.on_time_delivery_rate ? `${vendor.on_time_delivery_rate}%` : ''],
    [
      'Categories supplied',
      Array.isArray(vendor.categories_provided) && vendor.categories_provided.length
        ? vendor.categories_provided.join(', ')
        : '',
    ],
    ['On the list since', dateText(vendor.created_at)],
  ].filter(([, value]) => value);

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/finance/vendors" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Back to Suppliers
          </Link>
          <span className="text-ink-muted text-sm">Finance / Suppliers</span>
        </div>

        <div className="page-head mb-10">
          <h1 className="page-title font-serif">{vendor.name}</h1>
          <p className="page-purpose">
            Everything on file about {vendor.name}, every bill they have sent, and what is still owed to them.
          </p>
          <Link href={`/finance/vendors?edit=${vendor.id}`} className="btn-secondary text-xs px-3 py-2 mt-4 inline-flex items-center gap-1.5">
            Edit these details
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mb-10">
          <div className="panel p-6 figure-tile">
            <p className="figure-label text-ink-muted">Bills on record</p>
            <p className="figure mt-1">{totals.billCount}</p>
          </div>
          <div className="panel p-6 figure-tile">
            <p className="figure-label text-ink-muted">Still owed</p>
            <p className="figure mt-1">{money(totals.dues)}</p>
            <p className="text-xs text-ink-muted mt-1">
              {totals.unpaidCount} invoice{totals.unpaidCount === 1 ? '' : 's'} not paid
              {totals.returnsOpen > 0 &&
                ` · less ${money(totals.returnsOpen)} of goods returned`}
            </p>
          </div>
          <div className="panel p-6 figure-tile">
            <p className="figure-label text-ink-muted">Already paid</p>
            <p className="figure mt-1">{money(totals.paid)}</p>
            <p className="text-xs text-ink-muted mt-1">
              {settled.length} invoice{settled.length === 1 ? '' : 's'} settled
            </p>
          </div>
          <div className="panel p-6 figure-tile">
            <p className="figure-label text-ink-muted">Debit notes on file</p>
            <p className="figure mt-1">{money(totals.returns)}</p>
            <p className="text-xs text-ink-muted mt-1">
              {totals.returnsCount} note{totals.returnsCount === 1 ? '' : 's'} — goods returned
              {totals.returnsOpen > 0
                ? ` · ${money(totals.returnsOpen)} of it still comes off what is owed`
                : ' · already in the payments made'}
            </p>
          </div>
        </div>

        {(bills.length > 0 || debitNotes.length > 0 || ranged) && (
          <div className="panel mb-10">
            <div className="px-6 pt-6 flex flex-wrap items-start justify-between gap-6">
              <div className="max-w-md">
                <h2 className="panel-title">What is due</h2>
                <p className="text-sm text-ink-muted mt-1">
                  Every bill not paid and every debit note, in date order — what was bought in the
                  payable column, goods sent back in the deductible column. Set a range to see one
                  period at a time.
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="field-label" htmlFor="range-from">From</label>
                  <input
                    id="range-from"
                    type="date"
                    className="field w-[9.5rem]"
                    value={from}
                    max={to || undefined}
                    onChange={(event) => setFrom(event.target.value)}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="range-to">To</label>
                  <input
                    id="range-to"
                    type="date"
                    className="field w-[9.5rem]"
                    value={to}
                    min={from || undefined}
                    onChange={(event) => setTo(event.target.value)}
                  />
                </div>
                {ranged && (
                  <button
                    type="button"
                    className="btn-secondary text-xs px-3 py-2"
                    onClick={() => {
                      setFrom('');
                      setTo('');
                    }}
                  >
                    All time
                  </button>
                )}
              </div>
            </div>

            {ranged && (
              <p className="px-6 pt-3 text-sm text-ink-muted">
                Showing {rangeText}.
              </p>
            )}

            <div className="px-6 pt-4 overflow-x-auto">
              {ledger.rows.length === 0 ? (
                <p className="text-sm text-ink-muted pb-2">
                  {ranged
                    ? 'Nothing in this period. Widen the range, or choose “All time”.'
                    : `Nothing is owed on ${vendor.name} — no bill is unpaid, and there are no debit notes.`}
                </p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className="table-head text-left">Date</th>
                      <th className="table-head text-left">Invoice / Note</th>
                      <th className="table-head text-right">Payable</th>
                      <th className="table-head text-right">Deductible</th>
                      <th className="table-head text-right">Running total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.rows.map((row) => (
                      <tr key={row.key}>
                        <td className="table-cell whitespace-nowrap">{dateText(row.date)}</td>
                        <td className={`table-cell ${row.kind === 'note' ? 'text-good' : ''}`}>
                          {row.number}
                          {row.kind === 'bill' && row.file && (
                            <a
                              href={row.file}
                              target="_blank"
                              rel="noreferrer"
                              className="block text-xs text-accent hover:underline"
                            >
                              See the invoice
                            </a>
                          )}
                        </td>
                        <td className="table-cell text-right font-medium">
                          {row.kind === 'bill' ? money(row.amount) : ''}
                        </td>
                        <td
                          className={`table-cell text-right font-medium ${
                            row.kind === 'note' ? 'text-good' : ''
                          }`}
                        >
                          {row.kind === 'note' ? `− ${money(row.amount)}` : ''}
                        </td>
                        <td className="table-cell text-right text-ink-muted whitespace-nowrap">
                          {money(row.balance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="px-6 pb-6 pt-4">
              <div className="bg-page border border-rule rounded-card p-5">
                <p className="text-sm font-medium text-ink">
                  {ranged ? 'Net due for this period' : 'What is owed'}
                </p>
                <div className="mt-3 space-y-1.5 text-sm">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-ink-muted">
                      The bills not paid{ranged ? ` (${rangeText})` : ''}
                    </span>
                    <span className="font-medium">{money(ledger.billsTotal)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-ink-muted">Less the goods returned</span>
                    <span className="font-medium">− {money(ledger.returnsTotal)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-4 border-t border-rule pt-2">
                    <span className="font-medium">
                      {ranged ? 'Net due for this period' : 'What is owed'}
                    </span>
                    <span className="font-medium">{money(ledger.net)}</span>
                  </div>
                </div>
                {totals.returns > totals.returnsOpen && (
                  <p className="text-xs text-ink-muted mt-3">
                    {money(totals.returns - totals.returnsOpen)} of goods returned was already deducted
                    from a payment made, so it comes off nothing — it is on file, under the ledger.
                  </p>
                )}
                {ranged && (
                  <p className="text-xs text-ink-muted mt-3">
                    Across every period, {money(totals.dues)} is still owed.
                  </p>
                )}
                <p className="text-xs text-ink-muted mt-3">
                  A debit note is a purchase return — goods sent back to the supplier — and it comes off
                  what is owed. Only the ones raised in the period the bills are still unpaid do: a
                  debit note raised before the bills were paid was already deducted from that payment,
                  so it has nothing left to reduce.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ---- which month their bills are for ---------------------------- */}
        <div className="panel mb-6">
          <div className="px-6 pt-6">
            <h2 className="panel-title">Which month are their bills for?</h2>
            <p className="text-sm text-ink-muted mt-1">
              A bill is dated when it is raised, and a cost is incurred when it happens.
              KSEB raises its power bill on the first for the month before — so this says
              which month this supplier&apos;s bills belong to. A bill you have set by hand is
              never moved by this.
            </p>
          </div>
          <div className="px-6 pb-6 pt-4 flex flex-wrap items-end gap-4">
            <div className="field">
              <label className="field-label block text-sm font-medium mb-2" htmlFor="supplier-rule">
                Their bills are for
              </label>
              <select
                id="supplier-rule"
                className="field"
                value={rule}
                onChange={(e) => setRule(e.target.value)}
              >
                {BILL_PERIOD_RULE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
            <button onClick={saveRule} disabled={ruleBusy} className="btn-primary text-sm px-4 py-2">
              {ruleBusy ? 'Saving…' : 'Save'}
            </button>
            {ruleNote && <p className="text-sm text-ink-muted">{ruleNote}</p>}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-10">
          <div className="panel lg:col-span-1">
            <div className="px-6 pt-6">
              <h2 className="panel-title">Details on file</h2>
            </div>
            {details.length === 0 ? (
              <div className="px-6 pb-6 pt-3">
                <p className="text-sm text-ink-muted">Nothing has been recorded for this supplier yet.</p>
              </div>
            ) : (
              <dl className="hairline-list px-6 pb-6 pt-3">
                {details.map(([label, value]) => (
                  <div key={label} className="flex items-start justify-between gap-4 py-2.5">
                    <dt className="text-sm text-ink-muted">{label}</dt>
                    <dd className="text-sm text-ink text-right break-words">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>

          <div className="panel lg:col-span-2">
            <div className="px-6 pt-6">
              <h2 className="panel-title">Invoice history</h2>
              <p className="text-sm text-ink-muted mt-1">
                Every bill on record for {vendor.name}, newest first.
              </p>
            </div>
            {bills.length === 0 ? (
              <div className="px-6 pb-6 pt-3">
                <p className="text-sm text-ink-muted">No bills on record for this supplier.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className="table-head text-left">Date</th>
                      <th className="table-head text-left">For</th>
                      <th className="table-head text-left">Invoice</th>
                      <th className="table-head text-right">Amount</th>
                      <th className="table-head text-left">State</th>
                      <th className="table-head text-left">How it was paid</th>
                      <th className="table-head text-left">Came from</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bills.map((bill) => (
                      <tr key={bill.id}>
                        <td className="table-cell">{dateText(bill.invoice_date)}</td>
                        <td className="table-cell text-ink-muted">
                          {periodLabel(resolvePeriod(bill, rule))}
                        </td>
                        <td className="table-cell">{bill.invoice_number || '—'}</td>
                        <td className="table-cell text-right">{money(bill.amount)}</td>
                        <td className="table-cell">
                          {bill.paid ? (
                            <span className="pill-good">
                              Paid{bill.payment_date ? ` ${dateText(bill.payment_date)}` : ''}
                            </span>
                          ) : (
                            <span className="pill-bad">Due</span>
                          )}
                        </td>
                        <td className="table-cell text-ink-muted">
                          {bill.payment_mode || '—'}
                          {bill.bank_reference && (
                            <span className="block text-xs">Ref {bill.bank_reference}</span>
                          )}
                        </td>
                        <td className="table-cell text-ink-muted">{sourceText(bill.source)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {debitNotes.length > 0 && (
          <div className="panel">
            <div className="px-6 pt-6">
              <h2 className="panel-title">Debit notes on file</h2>
              <p className="text-sm text-ink-muted mt-1">
                Goods sent back to {vendor.name}. Each one is a purchase return, and it comes off what is owed
                when it was raised in the period the bills are still unpaid. They are line items in the
                statement above.
              </p>
            </div>
            <div className="px-6 pb-6 pt-3">
              <dl className="hairline-list">
                {debitNotes.map((note) => (
                  <div key={note.id} className="flex items-start justify-between gap-4 py-2.5">
                    <dt className="text-sm text-ink-muted">
                      {dateText(note.date)} · {note.invoice_number || '—'}
                      <span className="block text-xs">{sourceText(note.source)}</span>
                      <span className="block text-xs">
                        {note.open ? 'Comes off what is owed' : 'Already in a payment made'}
                      </span>
                    </dt>
                    <dd className="text-sm text-ink text-right whitespace-nowrap">{money(note.value)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
