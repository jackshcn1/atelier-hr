'use client';
import { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { createClient } from '../../lib/supabaseClient';
import { monthGrid } from '../../lib/calendar.js';

// The calendar — what is coming up.
//
// Three sets of dates are read from the books: the service schedules on the
// assets, the compliance register's renewals, and the warranties. Nothing is
// created here — a routine that comes due is something the owner schedules
// from this page, not something that appears on its own.

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const KIND_TONE = {
  routine: 'bg-[#fdf3e3] text-[#8b6f4e]',
  compliance: 'bg-[#eef2f7] text-[#3f5a78]',
  warranty: 'bg-[#eaf4ec] text-[#3f6b4b]',
};

const KIND_LABEL = {
  routine: 'Service',
  compliance: 'Compliance',
  warranty: 'Warranty',
};

function monthName(month) {
  return ['January','February','March','April','May','June','July','August','September','October','November','December'][month - 1];
}

function prettyDate(iso) {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function whenText(days) {
  if (days === null || days === undefined) return '';
  if (days < 0) return `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ago`;
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

export default function CalendarPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');

  const now = new Date();
  const [month, setMonth] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 });

  const load = useCallback(async () => {
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/calendar', {
        headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {}
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'The calendar could not be read.');
      setData(d);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const entries = data?.entries || [];
  const figures = data?.figures || {};
  const windowDays = data?.windowDays || 90;

  // The entries on each day, for the month grid.
  const byDate = useMemo(() => {
    const map = new Map();
    for (const entry of entries) {
      if (!map.has(entry.date)) map.set(entry.date, []);
      map.get(entry.date).push(entry);
    }
    return map;
  }, [entries]);

  const cells = useMemo(() => monthGrid(month.year, month.month), [month]);

  // What is coming up: what is overdue, and what falls inside the window.
  const coming = useMemo(
    () => entries.filter(e => e.days <= windowDays),
    [entries, windowDays]
  );

  const moveMonth = (delta) => {
    setMonth(prev => {
      let { year, month: m } = prev;
      m += delta;
      if (m < 1) { m = 12; year -= 1; }
      if (m > 12) { m = 1; year += 1; }
      return { year, month: m };
    });
  };

  /**
   * How many things fall in a month.
   *
   * The arrows carry the count, so a person can tell at a glance which month
   * is worth looking at instead of clicking through an empty one.
   */
  const countIn = useMemo(() => {
    const counts = new Map();
    for (const entry of entries) {
      const key = entry.date.slice(0, 7);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return (year, month) => counts.get(`${year}-${String(month).padStart(2, '0')}`) || 0;
  }, [entries]);

  const thisMonth = countIn(month.year, month.month);
  const prevMonth = month.month === 1 ? countIn(month.year - 1, 12) : countIn(month.year, month.month - 1);
  const nextMonth = month.month === 12 ? countIn(month.year + 1, 1) : countIn(month.year, month.month + 1);

  /** Raise a real maintenance job for a routine that has come due. */
  const scheduleJob = async (entry) => {
    setBusy(entry.id);
    setMessage('');
    setError('');
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/maintenance/jobs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          asset_serial: entry.asset_number,
          asset_name: entry.asset_name,
          service_type: 'Routine Service',
          priority: 'Normal',
          issues: { 'Scheduled service': true },
          comments: `Scheduled from the calendar — ${entry.title}`,
          status: 'pending_approval',
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'The job could not be raised.');
      setMessage(`Job ${d.job?.id} is open for approval — it is on the maintenance list now.`);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  /** Say the work was done, so the next one is a cadence later. */
  const markServiced = async (entry) => {
    setBusy(entry.id);
    setMessage('');
    setError('');
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const today = new Date().toISOString().slice(0, 10);
      const res = await fetch('/api/assets', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          asset_number: entry.asset_number,
          last_maintenance_date: today,
          maintenance_since: today,
          note: 'Marked serviced from the calendar',
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'The asset could not be changed.');
      setMessage(`${entry.title} — done today. The next one is now a cadence later.`);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  if (loading) {
    return (
      <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812] flex items-center justify-center">
        <div className="text-sm text-[#6b635c]">Reading the calendar…</div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812]">
      <div className="max-w-6xl mx-auto px-6 py-16 lg:py-24">
        <div className="page-head mb-8">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Calendar</h1>
          <p className="page-purpose">
            Everything that is coming up: the service schedules on your equipment, the compliance
            records that have to be renewed, and the warranties that are running out.
          </p>
        </div>

        {error && (
          <div className="bg-[#fbeaea] border border-[#e6c3c3] text-[#8c2f2f] text-xs rounded p-3 mb-6">{error}</div>
        )}
        {message && (
          <div className="bg-[#eaf4ec] border border-[#c6dfcd] text-[#2f5b3d] text-xs rounded p-3 mb-6">{message}</div>
        )}

        {/* The figures */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-8">
          <div className="panel bg-white border border-[#ebe8e4] rounded-card p-4">
            <div className="figure-label">Overdue</div>
            <div className="figure">{figures.overdue ?? 0}</div>
          </div>
          <div className="panel bg-white border border-[#ebe8e4] rounded-card p-4">
            <div className="figure-label">Next 30 days</div>
            <div className="figure">{figures.dueIn30 ?? 0}</div>
          </div>
          <div className="panel bg-white border border-[#ebe8e4] rounded-card p-4">
            <div className="figure-label">Next {windowDays} days</div>
            <div className="figure">{figures.dueIn90 ?? 0}</div>
          </div>
          <div className="panel bg-white border border-[#ebe8e4] rounded-card p-4">
            <div className="figure-label">Service schedules</div>
            <div className="figure">{figures.routines ?? 0}</div>
          </div>
        </div>

        {/* The month */}
        <section className="panel bg-white border border-[#ebe8e4] rounded-card p-5 mb-8">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-serif text-xl">
              {monthName(month.month)} {month.year}
              {thisMonth > 0 && (
                <span className="text-sm font-sans text-[#6b635c] ml-2">
                  {thisMonth} thing{thisMonth === 1 ? '' : 's'}
                </span>
              )}
            </h2>
            <div className="flex items-center gap-2">
              <button
                onClick={() => moveMonth(-1)}
                className="btn-secondary text-xs px-2 py-1"
                title={prevMonth > 0 ? `${prevMonth} thing${prevMonth === 1 ? '' : 's'} in the previous month` : 'The previous month'}
                aria-label="The previous month"
              >
                ←{prevMonth > 0 && <span className="ml-1 text-[#8b6f4e]">{prevMonth}</span>}
              </button>
              <button onClick={() => setMonth({ year: now.getFullYear(), month: now.getMonth() + 1 })} className="btn-quiet text-xs px-2 py-1">Today</button>
              <button
                onClick={() => moveMonth(1)}
                className="btn-secondary text-xs px-2 py-1"
                title={nextMonth > 0 ? `${nextMonth} thing${nextMonth === 1 ? '' : 's'} in the next month` : 'The next month'}
                aria-label="The next month"
              >
                {nextMonth > 0 && <span className="mr-1 text-[#8b6f4e]">{nextMonth}</span>}→
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-px bg-[#ebe8e4] border border-[#ebe8e4] rounded overflow-hidden">
            {WEEKDAYS.map(day => (
              <div key={day} className="bg-white px-2 py-1.5 text-[11px] font-medium text-[#6b635c] text-center">{day}</div>
            ))}
            {cells.map((day, index) => (
              <div key={index} className={`bg-white min-h-[84px] p-1.5 ${day ? '' : 'bg-[#faf9f8]'}`}>
                {day && (
                  <>
                    <div className="text-[11px] text-[#6b635c] mb-1">{Number(day.slice(8, 10))}</div>
                    {(byDate.get(day) || []).map(entry => (
                      <Link
                        key={entry.id}
                        href={entry.href}
                        title={`${entry.title} — ${entry.detail}`}
                        className={`block text-[10px] leading-tight px-1.5 py-0.5 mb-0.5 truncate rounded ${KIND_TONE[entry.kind] || 'bg-[#f6f4f2] text-[#6b635c]'}`}
                      >
                        {entry.title}
                      </Link>
                    ))}
                  </>
                )}
              </div>
            ))}
          </div>

          <div className="flex items-center gap-4 mt-3 text-[11px] text-[#6b635c]">
            {Object.entries(KIND_LABEL).map(([kind, label]) => (
              <span key={kind} className="flex items-center gap-1.5">
                <span className={`w-3 h-3 rounded-sm ${KIND_TONE[kind]}`} /> {label}
              </span>
            ))}
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Coming up */}
          <section className="panel bg-white border border-[#ebe8e4] rounded-card p-5">
            <h2 className="font-serif text-xl mb-1">Coming up</h2>
            <p className="text-xs text-[#6b635c] mb-4">
              What is overdue, and what falls inside the next {windowDays} days.
            </p>

            {coming.length === 0 ? (
              <p className="text-xs text-gray-400 italic">Nothing is due in the next {windowDays} days.</p>
            ) : (
              <div className="space-y-3">
                {coming.map(entry => (
                  <div key={entry.id} className="border-b border-[#ebe8e4] pb-3 last:border-0 last:pb-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">{entry.title}</div>
                        <div className="text-[11px] text-[#6b635c]">
                          {prettyDate(entry.date)} · {whenText(entry.days)} · {entry.detail}
                        </div>
                      </div>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full shrink-0 ${KIND_TONE[entry.kind] || 'pill-quiet'}`}>
                        {KIND_LABEL[entry.kind] || entry.kind}
                      </span>
                    </div>

                    {entry.action === 'schedule' && (
                      <div className="flex items-center gap-2 mt-2">
                        {entry.open_job ? (
                          <>
                            <Link
                              href={`/operations/maintenance/${encodeURIComponent(entry.open_job.id)}`}
                              className="text-[11px] text-[#8b6f4e] underline"
                            >
                              Job {entry.open_job.id} is already open for this
                            </Link>
                            <button
                              onClick={() => markServiced(entry)}
                              disabled={busy === entry.id}
                              className="btn-secondary text-[11px] px-2.5 py-1"
                            >
                              Mark serviced
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              onClick={() => scheduleJob(entry)}
                              disabled={busy === entry.id}
                              className="btn-primary text-[11px] px-2.5 py-1"
                            >
                              {busy === entry.id ? 'Working…' : 'Schedule the job'}
                            </button>
                            <button
                              onClick={() => markServiced(entry)}
                              disabled={busy === entry.id}
                              className="btn-secondary text-[11px] px-2.5 py-1"
                            >
                              Mark serviced
                            </button>
                          </>
                        )}
                        <Link href={entry.href} className="text-[11px] text-[#8b6f4e] underline ml-1">Open the asset</Link>
                      </div>
                    )}
                    {entry.action === 'open' && (
                      <div className="mt-2">
                        <Link href={entry.href} className="text-[11px] text-[#8b6f4e] underline">
                          {entry.kind === 'compliance' ? 'Open the compliance register' : 'Open the asset'}
                        </Link>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* The service schedules */}
          <section className="panel bg-white border border-[#ebe8e4] rounded-card p-5">
            <h2 className="font-serif text-xl mb-1">Service schedules</h2>
            <p className="text-xs text-[#6b635c] mb-4">
              The equipment that has a service cadence. Set one on an asset, and it comes round here.
            </p>

            {(data?.routines || []).length === 0 ? (
              <p className="text-xs text-gray-400 italic">
                No equipment has a service schedule yet. Open an asset and set one.
              </p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#ebe8e4] text-left">
                    <th className="py-2">Asset</th>
                    <th className="py-2">Service</th>
                    <th className="py-2">Every</th>
                    <th className="py-2">Next due</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.routines || []).map(routine => (
                    <tr key={routine.asset_number} className="border-b border-[#ebe8e4] last:border-0">
                      <td className="py-2">
                        <Link href={`/operations/assets/${routine.asset_number}`} className="text-[#8b6f4e] hover:underline">
                          {routine.name}
                        </Link>
                        <div className="text-[10px] text-[#6b635c]">{routine.asset_number}</div>
                      </td>
                      <td className="py-2">{routine.task}</td>
                      <td className="py-2">{routine.cadence_label}</td>
                      <td className="py-2">{prettyDate(routine.next_due)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
