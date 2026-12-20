'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { createClient } from '../../../lib/supabaseClient';
import { can } from '../../../lib/permissions.js';

/**
 * app/stock/[id]/page.js — one count.
 *
 * The owner's own description of the flow: *"my team will scan an item when
 * taking the stock and it should show the actual item name (as per petpooja
 * inventory) and they will enter the units in the rack. If an item is
 * rescanned, it will pull back what was entered previously, giving them the
 * option to add or reduce. When doing this, give them an option to also view
 * full table of stock taken till now. Once completed, they will submit. This
 * will now update closing stock in petpooja for that day. once that is updated,
 * it will give back a full variance report on our page."*
 *
 * ## The count is blind
 *
 * **The system figure is not on this page while the count is being taken.**
 * The owner was clear, and Petpooja says the same: count blind, and update
 * the system only after somebody has signed the count off. So the page shows
 * what the team counted and nothing else — the variance arrives with the
 * write, and it is counted against what Petpooja holds at that moment.
 *
 * ## The scan
 *
 * A barcode machine types the code and presses Enter. So the code box is
 * always focused, and Enter is the whole interaction. **A code that is not
 * known yet is not a dead end** — the page says what it knows about the code
 * and offers the ingredients it could be; picking one remembers the answer.
 *
 * ## The rescan
 *
 * *"If an item is rescanned, it will pull back what was entered previously,
 * giving them the option to add or reduce."* So the number already entered
 * comes back into the box, and there are two ways to change it: type the new
 * number, or add to it or take off from it.
 *
 * The way back is the list of counts — the directory this page was reached
 * from.
 */

/** How many lines to a page. */
const PAGE_SIZES = [10, 25, 50, 100];

/** What a count is doing, in the words of the page. */
const STATUS = {
  open: { label: 'Counting', tone: 'pill-warn' },
  submitted: { label: 'Waiting for sign-off', tone: 'pill-bad' },
  written: { label: 'Written to Petpooja', tone: 'pill-good' },
};

/** A number, without the noise a float brings. */
function num(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3)));
}

/** Money, the way the house writes it. */
function money(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  const sign = n < 0 ? '−' : '';
  return `${sign}₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A day, in the words of the page. */
function dayLabel(day) {
  if (!day) return '';
  const [y, m, d] = String(day).split('-').map(Number);
  if (!y || !m || !d) return day;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d} ${months[m - 1]} ${y}`;
}

/** A moment, in the words of the page. */
function moment(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export default function StockCountPage() {
  const { id } = useParams();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [profile, setProfile] = useState(null);
  const [count, setCount] = useState(null);
  const [lines, setLines] = useState([]);
  const [report, setReport] = useState(null);
  const [blind, setBlind] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // The scan.
  const [code, setCode] = useState('');
  const [current, setCurrent] = useState(null);
  const [qty, setQty] = useState('');
  const [mode, setMode] = useState('set');
  const [scanNote, setScanNote] = useState('');
  const scanRef = useRef(null);
  const qtyRef = useRef(null);

  // The table of what has been counted.
  const [showTable, setShowTable] = useState(false);
  const [tableSize, setTableSize] = useState(10);
  const [tablePage, setTablePage] = useState(1);

  const load = useCallback(async () => {
    try {
      setError('');
      const res = await fetch(`/api/stock/counts/${id}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'The count could not be loaded.');
      setCount(json.count);
      setLines(json.lines || []);
      setReport(json.report || null);
      setBlind(Boolean(json.blind));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data } = await supabase
            .from('profiles')
            .select('display_name, role, is_super_admin, permissions, access_status')
            .eq('id', user.id)
            .maybeSingle();
          setProfile(data || null);
        }
      } catch {
        // The profile only decides which buttons are offered.
      }
    })();
    load();
  }, [load, supabase]);

  useEffect(() => {
    if (scanRef.current) scanRef.current.focus();
  }, []);

  const maySignOff = can(profile, 'signoff_stock_count');
  const status = (count && STATUS[count.status]) || STATUS.open;

  const lineFor = useCallback(
    (itemId) => lines.find((line) => line.item_id === itemId) || null,
    [lines],
  );

  /**
   * A code was scanned.
   *
   * @param {string} scanned
   */
  async function lookup(scanned) {
    const value = String(scanned || '').trim();
    if (!value) return;
    setBusy(true);
    setError('');
    setNotice('');
    setScanNote('');
    try {
      const res = await fetch(`/api/stock/barcode?code=${encodeURIComponent(value)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'That code could not be read.');

      if (json.known) {
        const previous = lineFor(json.item.id);
        setCurrent({
          code: json.code,
          item: json.item,
          menuName: json.menuName,
          price: json.price,
          previous: previous ? Number(previous.qty) : null,
        });
        setMode('set');
        setQty(previous ? String(previous.qty) : '');
        setCode('');
        setTimeout(() => qtyRef.current?.focus(), 30);
      } else {
        // **Nothing is known about this code.** Say so, and offer what it could
        // be. The code is kept in the box, so the person can also search the
        // ingredient list for it.
        setCurrent({ code: json.code, item: null, candidates: json.candidates || [], menuName: json.menuName });
        setCode(value);
        setScanNote(
          json.menuName
            ? `We do not know this code yet. It is filed in billing as “${json.menuName}”. Which ingredient is it?`
            : 'We do not know this code yet. Which ingredient is it?',
        );
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  /** The person picked the ingredient a code stands for. */
  async function chooseItem(rmId) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/stock/barcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: current.code, item_id: rmId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'That code could not be remembered.');
      const previous = lineFor(json.item.id);
      setCurrent({
        code: json.code,
        item: json.item,
        menuName: json.menuName,
        price: json.price,
        previous: previous ? Number(previous.qty) : null,
      });
      setMode('set');
      setQty(previous ? String(previous.qty) : '');
      setCode('');
      setScanNote('Remembered — this code will mean this item from now on.');
      setTimeout(() => qtyRef.current?.focus(), 30);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  /** The count for the item in front of us was written down. */
  async function saveLine() {
    if (!current?.item) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/stock/counts/${id}/lines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item_id: current.item.id,
          qty,
          mode,
          code: current.code,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'The count could not be saved.');
      setNotice(`${json.line.name} — ${num(json.line.qty)} ${json.line.unit || ''} counted.`.replace(/\s+$/, ''));
      setCurrent(null);
      setQty('');
      setMode('set');
      setScanNote('');
      await load();
      setTimeout(() => scanRef.current?.focus(), 30);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  /** The count is finished. It waits for an administrator from here. */
  async function submitCount() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/stock/counts/${id}/submit`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'The count could not be submitted.');
      setNotice('The count is saved. An administrator signs it off, and Petpooja is updated.');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  /** The administrator accepts the count, and Petpooja is written. */
  async function signOff() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/stock/counts/${id}/write`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Petpooja could not be updated.');
      setNotice(json.note || 'Petpooja’s closing stock was updated.');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // The table of what has been counted.
  const tablePages = Math.max(1, Math.ceil(lines.length / tableSize));
  const tablePageSafe = Math.min(tablePage, tablePages);
  const tableRows = lines.slice((tablePageSafe - 1) * tableSize, tablePageSafe * tableSize);

  if (loading) {
    return (
      <main className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <p className="text-sm text-ink-muted">Loading the count…</p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/stock" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Stock Checking
          </Link>
        </div>

        <div className="page-head mb-8 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">
              {count ? dayLabel(count.count_date) : 'Stock Count'}
            </h1>
            <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3 max-w-2xl">
              {count?.status === 'open'
                ? 'Scan each item as you count it and type what is in the rack. The system figure stays hidden until the count is submitted.'
                : count?.status === 'submitted'
                  ? 'This count is saved and waiting for an administrator to sign it off. Petpooja is not updated until then.'
                  : 'This count was written into Petpooja’s closing stock. The variance is below.'}
            </p>
          </div>
          <span className={`pill ${status.tone} text-[11px]`}>{status.label}</span>
        </div>

        {error && (
          <div className="panel border border-bad bg-bad-wash px-4 py-3 mb-6">
            <p className="text-sm text-bad">{error}</p>
          </div>
        )}
        {notice && (
          <div className="panel border border-good bg-good-wash px-4 py-3 mb-6">
            <p className="text-sm text-good">{notice}</p>
          </div>
        )}

        {/* ---------------------------------------------------- the scan */}
        {count?.canEdit && (
          <section className="panel mb-6">
            <div className="panel-body">
              <label className="field-label" htmlFor="stock-scan">Scan the item</label>
              <div className="flex gap-2">
                <input
                  id="stock-scan"
                  ref={scanRef}
                  className="field text-lg"
                  value={code}
                  autoComplete="off"
                  placeholder="Scan the barcode, or type the code"
                  onChange={(e) => setCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      lookup(code);
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => lookup(code)}
                  disabled={busy || !code.trim()}
                  className="btn-secondary text-sm px-4 whitespace-nowrap"
                >
                  Look up
                </button>
              </div>
              <p className="text-xs text-ink-muted mt-2">
                The scanner types the code and presses Enter. Nothing here shows what the system
                believes — the count is blind.
              </p>

              {scanNote && (
                <p className="text-sm text-ink-muted mt-4">{scanNote}</p>
              )}

              {current && !current.item && (
                <div className="mt-4">
                  {current.candidates?.length ? (
                    <div className="hairline-list">
                      {current.candidates.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => chooseItem(item.id)}
                          disabled={busy}
                          className="w-full text-left px-3 py-2.5 hover:bg-page/60 flex items-center justify-between gap-3"
                        >
                          <span className="text-sm text-ink">{item.name}</span>
                          <span className="text-xs text-ink-muted shrink-0">
                            {item.unit || ''} {item.category ? `· ${item.category}` : ''}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-ink-muted">
                      Nothing looks like that code. Search for the ingredient instead.
                    </p>
                  )}
                </div>
              )}

              {current?.item && (
                <div className="mt-5 pt-5 border-t border-rule-soft">
                  <div className="flex items-baseline justify-between gap-3 flex-wrap">
                    <div>
                      <div className="font-serif text-xl text-ink">{current.item.name}</div>
                      <div className="text-xs text-ink-muted mt-0.5">
                        Code {current.code}
                        {current.item.unit ? ` · counted in ${current.item.unit}` : ''}
                        {current.item.category ? ` · ${current.item.category}` : ''}
                      </div>
                    </div>
                    {current.previous !== null && current.previous !== undefined && (
                      <div className="text-right">
                        <div className="text-[10px] uppercase tracking-wide text-ink-muted">Counted already</div>
                        <div className="font-serif text-xl text-ink tnum">
                          {num(current.previous)} {current.item.unit || ''}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex items-end gap-2 flex-wrap">
                    <div className="w-40">
                      <label className="field-label" htmlFor="stock-qty">
                        {mode === 'add'
                          ? 'How many more?'
                          : mode === 'reduce'
                            ? 'How many fewer?'
                            : current.previous !== null && current.previous !== undefined
                              ? 'The number in the rack'
                              : 'How many are in the rack?'}
                      </label>
                      <input
                        id="stock-qty"
                        ref={qtyRef}
                        className="field text-lg tnum"
                        inputMode="decimal"
                        value={qty}
                        onChange={(e) => setQty(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            saveLine();
                          }
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={saveLine}
                      disabled={busy || qty === ''}
                      className="btn-primary text-sm px-5 py-2.5"
                    >
                      {mode === 'add' ? 'Add it' : mode === 'reduce' ? 'Take it off' : 'Save this count'}
                    </button>
                    {mode !== 'set' && (
                      <button
                        type="button"
                        onClick={() => { setMode('set'); setQty(current.previous !== null && current.previous !== undefined ? String(current.previous) : ''); }}
                        className="btn-quiet text-sm"
                      >
                        Set it instead
                      </button>
                    )}
                  </div>

                  {current.previous !== null && current.previous !== undefined && mode === 'set' && (
                    <div className="mt-3 flex items-center gap-3 flex-wrap">
                      <span className="text-xs text-ink-muted">
                        Change it as much or as little as you need to.
                      </span>
                      <button
                        type="button"
                        onClick={() => { setMode('add'); setQty(''); }}
                        className="btn-secondary text-xs px-3 py-1.5"
                      >
                        Add to it
                      </button>
                      <button
                        type="button"
                        onClick={() => { setMode('reduce'); setQty(''); }}
                        className="btn-secondary text-xs px-3 py-1.5"
                      >
                        Take off
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {/* ------------------------------------------------ the count's own */}
        <section className="panel mb-6">
          <div className="panel-body">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div>
                <h2 className="panel-title">What has been counted</h2>
                <p className="text-sm text-ink-muted mt-1.5">
                  {lines.length} item{lines.length === 1 ? '' : 's'} in this count.
                  {count?.status === 'open' && ' The system figure is hidden until the count is submitted.'}
                </p>
              </div>
              {lines.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowTable((shown) => !shown)}
                  className="btn-secondary text-sm px-4 py-2.5"
                >
                  {showTable ? 'Hide the table' : `Show the full table (${lines.length})`}
                </button>
              )}
            </div>

            {showTable && (
              <div className="mt-5">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[540px]">
                    <thead>
                      <tr>
                        <th className="table-head">Item</th>
                        <th className="table-head">Code</th>
                        <th className="table-head text-right">Counted</th>
                        {!blind && <th className="table-head text-right">System</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {tableRows.map((line) => (
                        <tr key={line.item_id}>
                          <td className="table-cell">
                            {line.name}
                            {line.category ? (
                              <span className="text-xs text-ink-muted"> · {line.category}</span>
                            ) : null}
                          </td>
                          <td className="table-cell text-ink-muted text-xs">{line.barcode || '—'}</td>
                          <td className="table-cell text-right tnum">
                            {num(line.qty)} {line.unit || ''}
                          </td>
                          {!blind && (
                            <td className="table-cell text-right tnum text-ink-muted">
                              {line.system_stock !== null && line.system_stock !== undefined
                                ? num(line.system_stock)
                                : '—'}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between gap-3 mt-4 flex-wrap">
                  <div className="flex items-center gap-2 text-xs text-ink-muted">
                    <span>Show</span>
                    <select
                      className="field text-xs py-1 w-auto"
                      value={tableSize}
                      onChange={(e) => { setTableSize(Number(e.target.value)); setTablePage(1); }}
                    >
                      {PAGE_SIZES.map((size) => (
                        <option key={size} value={size}>{size}</option>
                      ))}
                    </select>
                    <span>at a time</span>
                  </div>
                  {tablePages > 1 && (
                    <div className="flex items-center gap-2 text-xs text-ink-muted">
                      <button
                        type="button"
                        onClick={() => setTablePage((p) => Math.max(1, p - 1))}
                        disabled={tablePageSafe <= 1}
                        className="btn-quiet text-xs px-2 py-1"
                      >
                        ← Previous
                      </button>
                      <span>{tablePageSafe} of {tablePages}</span>
                      <button
                        type="button"
                        onClick={() => setTablePage((p) => Math.min(tablePages, p + 1))}
                        disabled={tablePageSafe >= tablePages}
                        className="btn-quiet text-xs px-2 py-1"
                      >
                        Next →
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* --------------------------------------------------- the sign-off */}
        {count?.status === 'open' && (
          <div className="flex items-center gap-3 mb-8 flex-wrap">
            <button
              type="button"
              onClick={submitCount}
              disabled={busy || !count.canSubmit}
              className="btn-primary text-sm px-5 py-2.5"
            >
              {busy ? 'Saving…' : 'Submit the count'}
            </button>
            <span className="text-xs text-ink-muted">
              {count.canSubmit
                ? 'Submitting saves the count. Petpooja is not touched until an administrator signs it off.'
                : 'Count something first — there is nothing to submit.'}
            </span>
          </div>
        )}

        {count?.status === 'submitted' && (
          <section className="panel mb-8">
            <div className="panel-body">
              <h2 className="panel-title">Waiting for a sign-off</h2>
              <p className="text-sm text-ink-muted mt-1.5 max-w-prose">
                The count was submitted {moment(count.submitted_at)}
                {count.counted_by_name ? ` by ${count.counted_by_name}` : ''}. An administrator
                signs it off, and Petpooja’s closing stock for {dayLabel(count.count_date)} is
                updated with what was counted — only the items that were counted.
              </p>
              {count.write_error && (
                <p className="text-sm text-bad mt-3">{count.write_error}</p>
              )}
              {maySignOff ? (
                <button
                  type="button"
                  onClick={signOff}
                  disabled={busy}
                  className="btn-primary text-sm px-5 py-2.5 mt-4"
                >
                  {busy ? 'Writing to Petpooja…' : 'Sign off and update Petpooja'}
                </button>
              ) : (
                <p className="text-xs text-ink-muted mt-3">
                  Only an administrator can sign a count off.
                </p>
              )}
            </div>
          </section>
        )}

        {/* ------------------------------------------------ the variance */}
        {count?.status === 'written' && report && (
          <section className="panel mb-8">
            <div className="panel-body">
              <h2 className="panel-title">The variance</h2>
              <p className="text-sm text-ink-muted mt-1.5 max-w-prose">
                Petpooja’s closing stock for {count.petpooja_date || dayLabel(count.count_date)} was
                updated with {report.totals.items} item{report.totals.items === 1 ? '' : 's'}.
                The variance is what the racks held against what the system believed.
              </p>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
                <div className="panel px-4 py-3">
                  <div className="text-[10px] uppercase tracking-wide text-ink-muted">Short</div>
                  <div className="font-serif text-xl text-bad mt-0.5 tnum">
                    {num(report.totals.short_units)}
                    <span className="text-sm font-normal text-ink-muted"> units</span>
                  </div>
                </div>
                <div className="panel px-4 py-3">
                  <div className="text-[10px] uppercase tracking-wide text-ink-muted">Over</div>
                  <div className="font-serif text-xl text-good mt-0.5 tnum">
                    {num(report.totals.over_units)}
                    <span className="text-sm font-normal text-ink-muted"> units</span>
                  </div>
                </div>
                <div className="panel px-4 py-3">
                  <div className="text-[10px] uppercase tracking-wide text-ink-muted">Worth</div>
                  <div className="font-serif text-xl text-ink mt-0.5 tnum">
                    {money(report.totals.net_value)}
                  </div>
                </div>
                <div className="panel px-4 py-3">
                  <div className="text-[10px] uppercase tracking-wide text-ink-muted">Items</div>
                  <div className="font-serif text-xl text-ink mt-0.5 tnum">{report.totals.items}</div>
                </div>
              </div>

              <p className="text-xs text-ink-muted mt-4 max-w-prose">
                The money is valued at the <strong className="font-medium text-ink">menu price</strong> —
                what the dish sells for, not what the ingredient cost, because Petpooja keeps no
                price on a raw material.
                {report.totals.unpriced
                  ? ` ${report.totals.unpriced} of the ${report.totals.items} items have no price on file, and are counted in units only.`
                  : ''}
              </p>

              <div className="overflow-x-auto mt-5">
                <table className="w-full min-w-[720px]">
                  <thead>
                    <tr>
                      <th className="table-head">Item</th>
                      <th className="table-head text-right">Counted</th>
                      <th className="table-head text-right">System</th>
                      <th className="table-head text-right">Variance</th>
                      <th className="table-head text-right">Price</th>
                      <th className="table-head text-right">Worth</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((row) => (
                      <tr key={row.item_id}>
                        <td className="table-cell">
                          {row.name}
                          {row.category ? (
                            <span className="text-xs text-ink-muted"> · {row.category}</span>
                          ) : null}
                        </td>
                        <td className="table-cell text-right tnum">{num(row.counted)}</td>
                        <td className="table-cell text-right tnum text-ink-muted">
                          {num(row.system_stock)}
                        </td>
                        <td
                          className={`table-cell text-right tnum ${
                            row.variance === null
                              ? ''
                              : row.variance < 0
                                ? 'text-bad'
                                : row.variance > 0
                                  ? 'text-good'
                                  : 'text-ink-muted'
                          }`}
                        >
                          {row.variance === null ? '—' : num(row.variance)}
                        </td>
                        <td className="table-cell text-right tnum text-ink-muted">
                          {row.price ? money(row.price) : '—'}
                        </td>
                        <td className="table-cell text-right tnum">
                          {row.value === null ? 'No price on file' : money(row.value)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
