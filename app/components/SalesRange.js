'use client';

import { useCallback, useEffect, useState } from 'react';
import { SALES_RANGES } from '../../lib/sales.js';

/**
 * app/components/SalesRange.js — the window the Sales pages show, and the
 * reading behind it.
 *
 * Four of the Sales pages can show a period, and they all show it the same
 * way: the presets, and two boxes for a range of days of the owner's own.
 *
 * **The window is the only thing the reader sends**, and it is a pair of
 * whole dates or nothing — the server checks them before they reach the
 * books.
 */

/**
 * Read one of the Sales module's views.
 *
 * @param {string} view 'trading', 'products', 'channels', 'bulk' or 'ceo'
 * @param {{range: string, from: string, to: string}} window the chosen period
 * @returns {{data: object|null, error: string|null, loading: boolean}}
 */
export function useSales(view, window) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const key = `${view}|${window?.range}|${window?.from}|${window?.to}|${window?.line || ''}`;

  useEffect(() => {
    let alive = true;
    setLoading(true);

    const params = new URLSearchParams({ view });
    if (window?.range) params.set('range', window.range);
    if (window?.from) params.set('from', window.from);
    if (window?.to) params.set('to', window.to);
    // The Bulk page's own line — the amount an order has to reach to be listed.
    if (window?.line) params.set('line', window.line);

    fetch(`/api/sales?${params.toString()}`)
      .then((res) => res.json())
      .then((answer) => {
        if (!alive) return;
        if (answer?.success === false) {
          setError(answer.error || 'The Sales module could not be read.');
          setData(null);
        } else {
          setError(null);
          setData(answer?.data || null);
        }
      })
      .catch((reason) => {
        if (!alive) return;
        setError(reason?.message || 'The Sales module could not be read.');
        setData(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return { data, error, loading };
}

/**
 * The window control.
 *
 * @param {object} props
 * @param {{range: string, from: string, to: string}} props.value the window
 * @param {(next: object) => void} props.onChange called with the new window
 * @param {boolean} [props.busy] true while the page is reading
 */
export default function SalesRange({ value, onChange, busy }) {
  const pick = useCallback((range) => {
    onChange({ range, from: '', to: '' });
  }, [onChange]);

  return (
    <div className="panel mb-6">
      <div className="panel-body flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-2">
          {SALES_RANGES.filter((r) => r.key !== 'custom').map((range) => (
            <button
              key={range.key}
              type="button"
              onClick={() => pick(range.key)}
              className={value.range === range.key ? 'btn-primary' : 'btn-secondary'}
            >
              {range.label}
            </button>
          ))}
        </div>

        <div className="flex items-end gap-3 ml-auto">
          <div>
            <label className="field-label" htmlFor="sales-from">From</label>
            <input
              id="sales-from"
              type="date"
              className="field"
              value={value.from || ''}
              onChange={(e) => onChange({ range: 'custom', from: e.target.value, to: value.to })}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="sales-to">To</label>
            <input
              id="sales-to"
              type="date"
              className="field"
              value={value.to || ''}
              onChange={(e) => onChange({ range: 'custom', from: value.from, to: e.target.value })}
            />
          </div>
          {busy ? <span className="text-sm text-ink-muted">Reading…</span> : null}
        </div>
      </div>
    </div>
  );
}
