'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '../../lib/supabaseClient';
import { can } from '../../lib/permissions.js';

/**
 * app/stock/page.js — the stock check.
 *
 * The owner's ask: *"a Stock checking page, where my team should be able to
 * take actual physical stock via our page, which should sync back and update
 * the actual closing stock in Petpooja to find the variance between actual and
 * system stock."*
 *
 * So this is the way in: **every count that has been taken**, and the way to
 * take another one.
 *
 * ## Two things live here
 *
 *   **The counts.** The whole record, newest first — what each count was for,
 *   how many items are in it, and where it stands: counting, waiting for a
 *   sign-off, or written into Petpooja.
 *
 *   **The item list.** The ingredients and their codes, as they were last read
 *   from Petpooja. **The count is blind**, so the list says how many
 *   ingredients there are and when they were read — it does not say what
 *   Petpooja believes it holds.
 *
 * The way back is the toolbox — the same rule every tool follows.
 */

/** What a count is doing, in the words of the page. */
const STATUS = {
  open: { label: 'Counting', tone: 'pill-warn' },
  submitted: { label: 'Waiting for sign-off', tone: 'pill-bad' },
  written: { label: 'Written to Petpooja', tone: 'pill-good' },
};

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

export default function StockPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [profile, setProfile] = useState(null);
  const [counts, setCounts] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [countDate, setCountDate] = useState('');

  const load = useCallback(async () => {
    try {
      setError('');
      const [countsRes, itemsRes] = await Promise.all([
        fetch('/api/stock/counts'),
        fetch('/api/stock/items'),
      ]);
      const countsJson = await countsRes.json();
      const itemsJson = await itemsRes.json();
      if (!countsRes.ok) throw new Error(countsJson.error || 'The counts could not be loaded.');
      setCounts(countsJson.counts || []);
      if (countsJson.default_count_date) setCountDate(countsJson.default_count_date);
      if (itemsRes.ok) setSummary(itemsJson.summary || null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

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

  const mayRefresh = can(profile, 'refresh_stock_items');

  async function startCount() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/stock/counts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ count_date: countDate || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'The count could not be started.');
      router.push(`/stock/${json.count.id}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  async function refreshItems() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/stock/refresh', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Petpooja could not be read.');
      setNotice(json.note || 'The item list was read from Petpooja.');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const open = counts.filter((count) => count.status === 'open');
  const waiting = counts.filter((count) => count.status === 'submitted');
  const written = counts.filter((count) => count.status === 'written');

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/tools" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Tools
          </Link>
        </div>

        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Stock Checking</h1>
          <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3 max-w-2xl">
            Count what is actually in the racks. The count is blind — the system figure stays
            hidden until it is submitted — and an administrator signs it off before Petpooja’s
            closing stock is updated.
          </p>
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

        <div className="grid gap-3 sm:grid-cols-3 mb-8">
          <div className="panel px-4 py-3">
            <div className="text-[10px] uppercase tracking-wide text-ink-muted">Counting now</div>
            <div className="font-serif text-xl text-ink mt-0.5">{open.length}</div>
          </div>
          <div className="panel px-4 py-3">
            <div className="text-[10px] uppercase tracking-wide text-ink-muted">Waiting for sign-off</div>
            <div className="font-serif text-xl text-ink mt-0.5">{waiting.length}</div>
          </div>
          <div className="panel px-4 py-3">
            <div className="text-[10px] uppercase tracking-wide text-ink-muted">Written to Petpooja</div>
            <div className="font-serif text-xl text-ink mt-0.5">{written.length}</div>
          </div>
        </div>

        <div className="panel mb-6">
          <div className="panel-body">
            <div className="flex items-end gap-4 flex-wrap">
              <div>
                <label
                  htmlFor="count-date"
                  className="block text-sm font-medium text-ink-soft mb-1"
                >
                  The day being counted
                </label>
                <input
                  id="count-date"
                  type="date"
                  value={countDate}
                  onChange={(e) => setCountDate(e.target.value)}
                  className="px-2.5 py-2 rounded-control border border-rule text-sm"
                />
              </div>
              <button
                type="button"
                onClick={startCount}
                disabled={busy}
                className="btn-primary text-sm px-5 py-2.5"
              >
                {busy ? 'Starting…' : 'Start a count'}
              </button>
              {open.length > 0 && (
                <Link href={`/stock/${open[0].id}`} className="btn-secondary text-sm px-4 py-2.5">
                  Continue the count in progress
                </Link>
              )}
            </div>
            <p className="text-sm text-ink-muted mt-3 max-w-prose">
              Petpooja closes the stock for a day that has ended, so this is yesterday by
              default. If the racks are counted at the end of the day, choose that day instead —
              the count waits, and is written when that day has ended.
            </p>
          </div>
        </div>

        <section className="panel mb-8">
          <div className="panel-body">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div>
                <h2 className="panel-title">The item list</h2>
                <p className="text-sm text-ink-muted mt-1.5 max-w-prose">
                  The ingredients and the codes on their labels, as they were last read from
                  Petpooja. This is the list every count is made against.
                </p>
              </div>
              {mayRefresh && (
                <button type="button" onClick={refreshItems} disabled={busy} className="btn-secondary text-sm px-4 py-2.5">
                  {busy ? 'Reading…' : 'Read from Petpooja'}
                </button>
              )}
            </div>

            <div className="hairline-list mt-5">
              <div className="flex items-center justify-between py-2.5 text-sm">
                <span className="text-ink-muted">Ingredients held</span>
                <span className="text-ink tnum">{summary?.items ?? '—'}</span>
              </div>
              <div className="flex items-center justify-between py-2.5 text-sm">
                <span className="text-ink-muted">Codes known</span>
                <span className="text-ink tnum">{summary?.codes ?? '—'}</span>
              </div>
              <div className="flex items-center justify-between py-2.5 text-sm">
                <span className="text-ink-muted">Codes matched to an ingredient</span>
                <span className="text-ink tnum">{summary?.bound ?? '—'}</span>
              </div>
              <div className="flex items-center justify-between py-2.5 text-sm">
                <span className="text-ink-muted">Last read</span>
                <span className="text-ink">{summary?.lastRead ? moment(summary.lastRead) : 'Never'}</span>
              </div>
            </div>
          </div>
        </section>

        <section>
          <h2 className="panel-title mb-4">Every count</h2>
          {loading ? (
            <p className="text-sm text-ink-muted">Loading the counts…</p>
          ) : !counts.length ? (
            <div className="panel px-4 py-6">
              <p className="text-sm text-ink-muted">
                No count has been taken yet. Start one and scan the items as you count them.
              </p>
            </div>
          ) : (
            <div className="panel">
              <div className="hairline-list">
                {counts.map((count) => {
                  const status = STATUS[count.status] || STATUS.open;
                  return (
                    <Link
                      key={count.id}
                      href={`/stock/${count.id}`}
                      className="flex items-center justify-between gap-4 px-4 py-3.5 hover:bg-page/60"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-ink">
                            {dayLabel(count.count_date)}
                          </span>
                          <span className={`pill text-[10px] ${status.tone}`}>{status.label}</span>
                        </div>
                        <div className="text-xs text-ink-muted mt-0.5">
                          {count.lines} item{count.lines === 1 ? '' : 's'} counted
                          {count.counted_by_name ? ` · ${count.counted_by_name}` : ''}
                          {count.petpooja_date ? ` · written for ${count.petpooja_date}` : ''}
                        </div>
                      </div>
                      <span className="text-xs text-ink-muted shrink-0">Open →</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
