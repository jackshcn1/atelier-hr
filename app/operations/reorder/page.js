'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';

/**
 * app/operations/reorder/page.js — what should be on its way to us right now.
 *
 * ## What this page is
 *
 * The re-ordering layer, put where the person who acts on it will find it.
 * For every pack the outlet buys, it says **how much should be ordered** — and
 * **why**, under the number, in the words a person can argue with.
 *
 * ## What this page is not
 *
 * **Nothing is ordered from here.** A line here is a suggestion. The counter
 * head turns a vendor's lines into a draft order, approves it, and only then
 * is it pushed into Petpooja's purchase order system — where the vendor sees
 * it and where the bill that comes back can point at it.
 *
 * ## The working is under the number
 *
 * The house rule, and it matters most here: **a figure carries its working
 * underneath it.** So the order quantity is the headline, and under it is the
 * everyday rate, the weekday factor, the seasonal factor, the cover and what
 * is already in the rack. A suggestion nobody can question is a suggestion
 * nobody will act on.
 *
 * ## The vendors and their packs
 *
 * **A vendor is a fact only a person knows.** How many days they take, how
 * much a pack holds, and which packs they bring — Petpooja holds none of it,
 * and it does not need to. So the second tab is where that is written down,
 * and the first tab reads it.
 */

/** The two tabs. */
const TABS = [
  { key: 'order', label: 'The suggested order' },
  { key: 'vendors', label: 'Vendors & packs' },
];

/** The money, the way the house writes it. */
function money(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/** A number with its decimals, and nothing when there is nothing. */
function qty(value) {
  if (value === null || value === undefined) return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-IN', { maximumFractionDigits: 1 });
}

/** The day, written the way a person writes it. */
function dayLabel(day) {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day || '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** The line under the number — the working, in words. */
function workingLine(line) {
  const w = line.working || {};
  const bits = [];
  bits.push(`we use ${qty(w.baseline_daily)} a day`);
  if (w.weekday_factor && w.weekday_factor !== 1) bits.push(`${w.weekday_factor}× for that weekday`);
  if (w.seasonal_factor && w.seasonal_factor !== 1) bits.push(`${w.seasonal_factor}× for that month`);
  if (w.cover_days) bits.push(`${w.cover_days} days of cover`);
  if (w.on_hand) bits.push(`${qty(w.on_hand)} in the rack`);
  if (w.on_order) bits.push(`${qty(w.on_order)} already on its way`);
  return bits.join(' · ');
}

/**
 * One line of the suggested order.
 *
 * @param {object} props
 */
function OrderLine({ line }) {
  const [open, setOpen] = useState(false);
  const w = line.working || {};

  return (
    <>
      <tr className="border-b border-rule-soft">
        <td className="table-cell text-left align-top">
          <div className="font-medium text-ink">{line.item_name}</div>
          {line.unit ? <div className="text-[11px] text-ink-muted">{line.unit}</div> : null}
        </td>
        <td className="table-cell text-right align-top tnum whitespace-nowrap">{qty(line.on_hand)}</td>
        <td className="table-cell text-right align-top tnum whitespace-nowrap">{qty(line.expected_daily)}</td>
        <td className="table-cell text-right align-top tnum whitespace-nowrap">
          {w.days_of_cover === null || w.days_of_cover === undefined ? '—' : `${qty(w.days_of_cover)} d`}
        </td>
        <td className="table-cell text-right align-top tnum whitespace-nowrap font-semibold text-ink">
          {qty(line.suggested_qty)}
          {line.packs ? <div className="text-[11px] font-normal text-ink-muted">{qty(line.packs)} packs</div> : null}
        </td>
        <td className="table-cell text-right align-top tnum whitespace-nowrap">
          {line.line_total === null ? '—' : `₹${money(line.line_total)}`}
        </td>
        <td className="table-cell text-right align-top">
          <button
            type="button"
            className="btn-quiet text-[11px] px-2 py-1"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
          >
            {open ? 'Hide' : 'Why?'}
          </button>
        </td>
      </tr>
      {open ? (
        <tr className="border-b border-rule-soft">
          <td className="table-cell text-left" colSpan={7}>
            <div className="text-[11px] text-ink-muted leading-relaxed">
              <div>{workingLine(line)}</div>
              <div className="mt-1">
                minimum level {qty(w.min_level)} · target level {qty(w.target_level)} · they come every{' '}
                {w.order_cycle_days || 0} day(s) · {w.lead_time_days || 0} day(s) to answer
                {w.typical_day !== undefined ? ` · a typical day is ${qty(w.typical_day)}` : ''}
                {w.unit_cost ? ` · ${rupees(w.unit_cost)} a unit` : ''}
                {w.counted_stock !== undefined && Number(w.counted_stock) < 0
                  ? ` · the count reads ${qty(w.counted_stock)}, so the order is worked out from an empty rack`
                  : ''}
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

/** A rate in rupees, with its decimals only when it has them. */
function rupees(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/**
 * One vendor's section of the suggested order.
 */
function VendorGroup({ group, canWrite, onDraft, busy }) {
  const lines = group.lines.filter((line) => Number(line.suggested_qty || 0) > 0);
  const nothing = lines.length === 0;
  // **A retail vendor is ordered through a purchase order; a kitchen vendor
  // is phoned.** The list is the same — what it becomes is not.
  const isRetail = group.kind === 'retail';

  return (
    <section className="panel bg-surface border border-rule-soft rounded-card mb-6">
      <div className="panel-body p-6 lg:p-8">
        <div className="flex items-start justify-between gap-4 flex-wrap mb-5">
          <div>
            <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-1">{group.vendor_name}</h2>
            <p className="text-xs text-ink-muted">
              {group.order_cycle_days
                ? `comes every ${group.order_cycle_days} day(s)`
                : 'No rhythm on file yet'}
              {group.lead_time_days ? ` · ${group.lead_time_days} day(s) to answer` : ''}
              {group.pack_size ? ` · ${qty(group.pack_size)} ${group.pack_unit || 'a pack'} to a pack` : ''}
              {' · '}
              <span className="text-accent">{isRetail ? 'a purchase order' : 'a call list'}</span>
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-[11px] uppercase tracking-wide text-ink-muted">The order</div>
              <div className="font-serif text-2xl text-ink tnum">₹{money(group.total)}</div>
            </div>
            <button
              type="button"
              className="btn btn-primary text-xs px-3 py-2"
              disabled={!canWrite || nothing || busy}
              onClick={() => onDraft(group.vendor_id)}
              title={!canWrite ? 'You may not make an order here.' : nothing ? 'Nothing to order from this vendor.' : 'Make a draft order'}
            >
              {busy ? 'Making…' : isRetail ? 'Make a draft order' : 'Make a call list'}
            </button>
          </div>
        </div>

        {nothing ? (
          <p className="text-sm text-ink-muted">
            Nothing to order from this vendor right now — what is in the rack covers what we use.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="table-head">
                  <th className="table-cell text-left">Pack</th>
                  <th className="table-cell text-right">In the rack</th>
                  <th className="table-cell text-right">A day</th>
                  <th className="table-cell text-right">Cover</th>
                  <th className="table-cell text-right">Order</th>
                  <th className="table-cell text-right">Value</th>
                  <th className="table-cell text-right">Working</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <OrderLine key={`${group.vendor_id}:${line.item_name}`} line={line} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * The vendor master — who supplies what, and how long they take.
 */
function VendorCard({ vendor, assigned, packs, canWrite, onVendor, onAssign, onUnassign, busy }) {
  const [search, setSearch] = useState('');

  const choices = useMemo(() => {
    const taken = new Set(assigned.map((a) => a.item_name));
    const needle = search.trim().toLowerCase();
    return packs
      .filter((pack) => !taken.has(pack.name))
      .filter((pack) => !needle || pack.name.toLowerCase().includes(needle))
      .slice(0, 12);
  }, [assigned, packs, search]);

  return (
    <section className="panel bg-surface border border-rule-soft rounded-card mb-6">
      <div className="panel-body p-6 lg:p-8">
        <div className="flex items-start justify-between gap-4 flex-wrap mb-4">
          <div>
            <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-1">{vendor.name}</h2>
            <p className="text-xs text-ink-muted">
              {[vendor.contact_person, vendor.phone, vendor.email].filter(Boolean).join(' · ') || 'No contact on file yet'}
            </p>
          </div>
          <span className="pill pill-quiet text-[11px]">{assigned.length} pack(s)</span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
          <label className="block">
            <span className="field-label">Days to deliver</span>
            <input
              className="field text-sm w-full"
              type="number"
              min="0"
              defaultValue={vendor.lead_time_days ?? ''}
              disabled={!canWrite || busy}
              onBlur={(e) => onVendor(vendor.id, { lead_time_days: e.target.value })}
            />
          </label>          <label className="block">
            <span className="field-label">How much a pack holds</span>
            <input
              className="field text-sm w-full"
              type="number"
              min="0"
              step="0.01"
              defaultValue={vendor.pack_size ?? ''}
              disabled={!canWrite || busy}
              onBlur={(e) => onVendor(vendor.id, { pack_size: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="field-label">A pack is called</span>
            <input
              className="field text-sm w-full"
              defaultValue={vendor.pack_unit ?? ''}
              disabled={!canWrite || busy}
              onBlur={(e) => onVendor(vendor.id, { pack_unit: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="field-label">They come every</span>
            <input
              className="field text-sm w-full"
              type="number"
              min="1"
              defaultValue={vendor.order_cycle_days ?? 2}
              disabled={!canWrite || busy}
              onBlur={(e) => onVendor(vendor.id, { order_cycle_days: e.target.value })}
            />
          </label>
        </div>

        {vendor.kind === 'retail' ? (
          <div className="mb-5">
            <label className="block max-w-sm">
              <span className="field-label">Their number in Petpooja</span>
              <input
                className="field text-sm w-full"
                defaultValue={vendor.petpooja_vendor_id ?? ''}
                placeholder="the supplier id, from Petpooja's vendor list"
                disabled={!canWrite || busy}
                onBlur={(e) => onVendor(vendor.id, { petpooja_vendor_id: e.target.value })}
              />
            </label>
            <p className="text-[11px] text-ink-muted mt-2">
              {vendor.petpooja_vendor_id
                ? 'With this number, an approved order can be written into Petpooja’s own purchase order list.'
                : 'Without this number, an approved order stays here — it cannot be written into Petpooja. The number is on the vendor’s row in Petpooja’s vendor list.'}
            </p>
          </div>
        ) : null}

        <h3 className="panel-title text-xs uppercase tracking-wide text-ink-muted mb-2">The packs they bring</h3>
        {assigned.length === 0 ? (
          <p className="text-sm text-ink-muted mb-4">
            No pack is assigned to this vendor yet — so nothing is suggested for them.
          </p>
        ) : (
          <ul className="mb-4">
            {assigned.map((pack) => (
              <li key={pack.item_name} className="flex items-center justify-between gap-3 py-1.5 border-b border-rule-soft">
                <span className="text-sm text-ink">{pack.item_name}</span>
                <span className="flex items-center gap-3">
                  <span className="text-[11px] text-ink-muted tnum">
                    {pack.per_day ? `${qty(pack.per_day)} a day` : ''}
                    {pack.stock !== undefined ? ` · ${qty(pack.stock)} in the rack` : ''}
                  </span>
                  {canWrite ? (
                    <button
                      type="button"
                      className="btn-quiet text-[11px] px-2 py-1"
                      disabled={busy}
                      onClick={() => onUnassign(vendor.id, pack.item_name)}
                    >
                      Remove
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}

        {canWrite ? (
          <div className="flex items-end gap-3 flex-wrap">
            <label className="block flex-1 min-w-[220px]">
              <span className="field-label">Add a pack they bring</span>
              <input
                className="field text-sm w-full"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Type part of the name…"
              />
            </label>
            <select
              className="field text-sm w-full sm:w-auto"
              value=""
              disabled={busy || choices.length === 0}
              onChange={(e) => {
                if (!e.target.value) return;
                onAssign(vendor.id, e.target.value);
                setSearch('');
              }}
            >
              <option value="">{choices.length ? 'Choose a pack…' : 'Nothing matches'}</option>
              {choices.map((pack) => (
                <option key={pack.name} value={pack.name}>
                  {pack.name} — {qty(pack.per_day)} a day
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>
    </section>
  );
}

/**
 * The orders that are open.
 *
 * **A draft is a draft, an approved order is an order, and a pushed order is in
 * Petpooja.** The panel says which of the three each one is, because the
 * difference is the whole point: nothing is ordered until a person says so.
 */
function DraftPanel({ draft, vendorName, canWrite, busy, onApprove, onPush, onCancel }) {
  const lines = draft.lines || [];
  const total = lines.reduce((sum, line) => sum + Number(line.line_total || 0), 0);
  const status = draft.status;

  const badge =
    status === 'pushed' ? 'pill-good' : status === 'approved' ? 'pill-warn' : 'pill-quiet';
  const label =
    status === 'pushed'
      ? `In Petpooja${draft.petpooja_po_number ? ` as PO ${draft.petpooja_po_number}` : ''}`
      : status === 'approved'
        ? 'Approved — ready to push into Petpooja'
        : 'Waiting for approval';

  return (
    <section className="panel bg-surface border border-rule-soft rounded-card mb-6">
      <div className="panel-body p-6 lg:p-8">
        <div className="flex items-start justify-between gap-4 flex-wrap mb-4">
          <div>
            <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-1">{vendorName}</h2>
            <p className="text-xs text-ink-muted">{label}</p>
          </div>
          <div className="flex items-center gap-3">
            <span className={`pill ${badge} text-[11px]`}>{status}</span>
            <div className="text-right">
              <div className="text-[11px] uppercase tracking-wide text-ink-muted">The order</div>
              <div className="font-serif text-xl text-ink tnum">₹{money(total)}</div>
            </div>
          </div>
        </div>

        {lines.length ? (
          <div className="overflow-x-auto mb-4">
            <table className="w-full">
              <thead>
                <tr className="table-head">
                  <th className="table-cell text-left">Pack</th>
                  <th className="table-cell text-right">Order</th>
                  <th className="table-cell text-right">Value</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.item_name} className="border-b border-rule-soft">
                    <td className="table-cell text-left">
                      <span className="text-ink">{line.item_name}</span>
                      {line.unit ? <span className="text-[11px] text-ink-muted"> · {line.unit}</span> : null}
                    </td>
                    <td className="table-cell text-right tnum whitespace-nowrap">{qty(line.suggested_qty)}</td>
                    <td className="table-cell text-right tnum whitespace-nowrap">
                      {line.line_total === null || line.line_total === undefined ? '—' : `₹${money(line.line_total)}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-ink-muted mb-4">This order has no lines.</p>
        )}

        {canWrite ? (
          <div className="flex items-center gap-3 flex-wrap">
            {status === 'draft' ? (
              <button
                type="button"
                className="btn btn-primary text-xs px-3 py-2"
                disabled={busy}
                onClick={() => onApprove(draft.id)}
              >
                Approve this order
              </button>
            ) : null}

            {status === 'approved' ? (
              <button
                type="button"
                className="btn btn-primary text-xs px-3 py-2"
                disabled={busy}
                onClick={() => onPush(draft.id)}
                title="Write this order into Petpooja's purchase order list, as a draft."
              >
                {busy ? 'Writing it into Petpooja…' : 'Push into Petpooja'}
              </button>
            ) : null}

            {status !== 'pushed' ? (
              <button
                type="button"
                className="btn btn-secondary text-xs px-3 py-2"
                disabled={busy}
                onClick={() => onCancel(draft.id)}
              >
                Cancel
              </button>
            ) : null}
          </div>
        ) : (
          <p className="text-[11px] text-ink-muted">
            You may read these orders, but making and pushing them is the counter head's.
          </p>
        )}
      </div>
    </section>
  );
}

export default function ReorderPage() {
  const [tab, setTab] = useState('order');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [canWrite, setCanWrite] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/reorder', { headers: { 'Content-Type': 'application/json' } });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'The suggestion could not be loaded.');
      setData(json);
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // May this person make an order here?
  //
  // **The route knows, and it says so.** Reading the re-order is open to
  // everybody; making an order is the counter head's. The answer comes with
  // the page rather than being worked out here, so the controls drawn are the
  // controls allowed.
  useEffect(() => {
    if (!data) return;
    setCanWrite(Boolean(data.can_write));
  }, [data]);

  const post = async (body) => {
    setBusy(true);
    try {
      const res = await fetch('/api/reorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'That did not go through.');
      await load();
      return json;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  /**
   * Writing an approved order into Petpooja.
   *
   * **It is its own request, and it is slower than the rest.** Opening a
   * Petpooja session means a browser, and on the hosted site that browser takes
   * a while to unpack — so the push lives on its own address and the page says
   * what it is doing while it waits.
   */
  const push = async (draftId) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/reorder/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draft_id: draftId }),
      });
      const json = await res.json();
      if (!res.ok) {
        const left = json?.left_out?.length
          ? ` ${json.left_out.map((l) => `${l.item_name} — ${l.reason}`).join('; ')}`
          : '';
        throw new Error(`${json?.error || 'The order did not go into Petpooja.'}${left}`);
      }
      await load();
      setNotice(
        json.po_number
          ? `The order is in Petpooja as PO ${json.po_number}, as a draft. Open it in Petpooja and submit it.`
          : 'The order is in Petpooja, as a draft. Open it in Petpooja and submit it.',
      );
      return json;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const suggestion = data?.suggestion;
  const groups = suggestion?.groups || [];
  const packs = data?.packs || [];
  const drafts = data?.drafts || [];

  // **The name of the vendor each draft is for.**
  const vendorNameById = useMemo(() => {
    const map = {};
    for (const group of groups) map[group.vendor_id] = group.vendor_name;
    return map;
  }, [groups]);

  // The packs each vendor brings.
  const assignedByVendor = useMemo(() => {
    const map = {};
    for (const group of groups) {
      map[group.vendor_id] = group.lines.map((line) => ({
        item_name: line.item_name,
        per_day: line.expected_daily,
        stock: line.on_hand,
      }));
    }
    return map;
  }, [groups]);

  const totalPacks = groups.reduce((sum, g) => sum + g.lines.filter((l) => Number(l.suggested_qty || 0) > 0).length, 0);

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/operations" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Operations
          </Link>
          <span className="text-ink-muted text-sm">Module / Operations</span>
        </div>

        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Re-ordering</h1>
          <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3">
            What should be on its way to us right now — worked out from what we use, what is in the rack,
            and how long the vendor takes.
          </p>
        </div>

        <div className="flex items-center gap-2 mb-6 border-b border-rule-soft">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`px-3 py-2 text-sm border-b-2 -mb-px ${
                tab === item.key ? 'border-accent text-ink font-medium' : 'border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {notice ? (
          <div className="panel bg-surface border border-rule rounded-card mb-6">
            <div className="panel-body p-5">
              <p className="text-sm text-good">{notice}</p>
              <button type="button" className="btn btn-secondary text-xs px-3 py-1.5 mt-3" onClick={() => setNotice('')}>
                Close
              </button>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="panel bg-surface border border-rule rounded-card mb-6">
            <div className="panel-body p-5">
              <p className="text-sm text-bad">{error}</p>
              <button type="button" className="btn btn-secondary text-xs px-3 py-1.5 mt-3" onClick={load}>
                Try again
              </button>
            </div>
          </div>
        ) : null}

        {!suggestion ? (
          <p className="text-sm text-ink-muted">Working out the suggestion…</p>
        ) : tab === 'order' ? (
          <>
            <div className="panel bg-surface border border-rule-soft rounded-card mb-6">
              <div className="panel-body p-6 grid grid-cols-2 md:grid-cols-4 gap-4">
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-ink-muted">Ordering for</div>
                  <div className="font-serif text-xl text-ink mt-1">{dayLabel(suggestion.date)}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-ink-muted">Packs to order</div>
                  <div className="font-serif text-xl text-ink mt-1 tnum">{totalPacks}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-ink-muted">Vendors</div>
                  <div className="font-serif text-xl text-ink mt-1 tnum">{groups.length}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-ink-muted">The value</div>
                  <div className="font-serif text-xl text-ink mt-1 tnum">₹{money(suggestion.total)}</div>
                </div>
              </div>
            </div>

            {drafts.length ? (
              <>
                <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-3">
                  The orders that are open
                </h2>
                {drafts.map((draft) => (
                  <DraftPanel
                    key={draft.id}
                    draft={draft}
                    vendorName={vendorNameById[draft.vendor_id] || 'A vendor'}
                    canWrite={canWrite}
                    busy={busy}
                    onApprove={(id) => post({ action: 'approve', draft_id: id })}
                    onPush={push}
                    onCancel={(id) => post({ action: 'cancel', draft_id: id })}
                  />
                ))}
              </>
            ) : null}

            {groups.length === 0 ? (
              <div className="panel bg-surface border border-rule-soft rounded-card">
                <div className="panel-body p-8">
                  <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-3">
                    No pack is assigned to a vendor yet
                  </h2>
                  <p className="text-sm text-ink-muted mb-4">
                    A suggestion needs to know who brings what, and that is not in the books — Petpooja does not
                    hold it either. Open <strong>Vendors &amp; packs</strong> and say which vendor brings which
                    pack; it takes a minute, and it is the only thing standing between this page and a working
                    order.
                  </p>
                  <button type="button" className="btn btn-primary text-xs px-3 py-2" onClick={() => setTab('vendors')}>
                    Open Vendors &amp; packs
                  </button>
                </div>
              </div>
            ) : (
              groups.map((group) => (
                <VendorGroup
                  key={group.vendor_id}
                  group={group}
                  canWrite={canWrite}
                  busy={busy}
                  onDraft={(vendorId) => post({ action: 'draft', vendor_id: vendorId, date: suggestion.date })}
                />
              ))
            )}
          </>
        ) : (
          <>
            <div className="panel bg-surface border border-rule-soft rounded-card mb-6">
              <div className="panel-body p-6">
                <h2 className="panel-title text-sm uppercase tracking-wide text-ink-muted mb-2">
                  Three facts only a person knows
                </h2>
                <p className="text-sm text-ink-muted">
                  How many days the vendor takes, how much a pack holds, and which packs they bring. Petpooja holds
                  none of these, and it does not need to — this is where they are written down, and the suggestion
                  reads them from here. <strong>Give them the same delivery time and pack size</strong> and the
                  suggestions follow what the vendor actually does.
                </p>
              </div>
            </div>

            {groups.length === 0 ? (
              <p className="text-sm text-ink-muted">
                No vendor is on file yet. The suppliers on the bills are added to the supplier list — open
                <Link href="/finance/vendors" className="text-accent underline mx-1">Suppliers</Link>
                to see them.
              </p>
            ) : (
              groups.map((group) => (
                <VendorCard
                  key={group.vendor_id}
                  vendor={{
                    id: group.vendor_id,
                    name: group.vendor_name,
                    kind: group.kind,
                    lead_time_days: group.lead_time_days,
                    order_cycle_days: group.order_cycle_days,
                    pack_size: group.pack_size,
                    pack_unit: group.pack_unit,
                    petpooja_vendor_id: group.petpooja_vendor_id,
                  }}
                  assigned={assignedByVendor[group.vendor_id] || []}
                  packs={packs}
                  canWrite={canWrite}
                  busy={busy}
                  onVendor={(vendorId, patch) => post({ action: 'vendor', vendor_id: vendorId, ...patch })}
                  onAssign={(vendorId, itemName) => post({ action: 'assign', vendor_id: vendorId, item_name: itemName })}
                  onUnassign={(vendorId, itemName) => post({ action: 'unassign', vendor_id: vendorId, item_name: itemName })}
                />
              ))
            )}
          </>
        )}
      </div>
    </main>
  );
}
