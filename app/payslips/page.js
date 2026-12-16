'use client';
import { useState, useEffect, useMemo, Suspense } from 'react';
import { createClient } from '../../lib/supabaseClient';

function PayslipsListContent() {
  const supabase = createClient();

  const [lineItems, setLineItems] = useState([]);
  const [employeesMap, setEmployeesMap] = useState({});
  const [runsMap, setRunsMap] = useState({});
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPeriod, setSelectedPeriod] = useState('all');
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copiedField, setCopiedField] = useState(null);

  useEffect(() => {
    loadAllPayslips();
  }, []);

  async function loadAllPayslips() {
    setLoading(true);
    setError('');

    // 1. Fetch all payroll runs
    const { data: runs, error: runsErr } = await supabase
      .from('payroll_runs')
      .select('*')
      .order('id', { ascending: false });

    if (runsErr) {
      setError(runsErr.message);
      setLoading(false);
      return;
    }

    const rMap = {};
    (runs || []).forEach(r => { rMap[r.id] = r; });
    setRunsMap(rMap);

    // 2. Fetch all line items with payslip numbers
    const { data: items, error: itemsErr } = await supabase
      .from('payroll_line_items')
      .select('*')
      .not('payslip_number', 'is', null)
      .order('id', { ascending: false });

    if (itemsErr) {
      setError(itemsErr.message);
      setLoading(false);
      return;
    }

    setLineItems(items || []);

    // 3. Fetch employee details
    const { data: emps } = await supabase
      .from('employees')
      .select('employee_id, name, designation, department');

    const eMap = {};
    (emps || []).forEach(e => { eMap[e.employee_id] = e; });
    setEmployeesMap(eMap);

    setLoading(false);
  }

  function copyToClipboard(text, fieldKey) {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedField(fieldKey);
    setTimeout(() => setCopiedField(null), 2000);
  }

  // Filter options for dropdown
  const uniquePeriods = useMemo(() => {
    const periods = new Set();
    Object.values(runsMap).forEach(r => {
      const label = r.period_start && r.period_end ? `${r.period_start} to ${r.period_end}` : r.period;
      if (label) periods.add(label);
    });
    return Array.from(periods);
  }, [runsMap]);

  // Filtered line items
  const filteredItems = useMemo(() => {
    return lineItems.filter(item => {
      const emp = employeesMap[item.employee_id] || {};
      const run = runsMap[item.payroll_run_id] || {};
      const runPeriodLabel = run.period_start && run.period_end ? `${run.period_start} to ${run.period_end}` : run.period;

      // Status filter
      if (selectedStatus === 'paid' && item.payment_status !== 'processed') return false;
      if (selectedStatus === 'pending' && item.payment_status === 'processed') return false;

      // Period filter
      if (selectedPeriod !== 'all' && runPeriodLabel !== selectedPeriod) return false;

      // Search query filter (matches Employee Name, ID, Payslip ID, Bank Reference, Department)
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();

      return (
        (emp.name || '').toLowerCase().includes(q) ||
        (item.employee_id || '').toLowerCase().includes(q) ||
        (item.payslip_number || '').toLowerCase().includes(q) ||
        (item.bank_reference_number || '').toLowerCase().includes(q) ||
        (emp.department || '').toLowerCase().includes(q) ||
        (emp.designation || '').toLowerCase().includes(q)
      );
    });
  }, [lineItems, employeesMap, runsMap, searchQuery, selectedPeriod, selectedStatus]);

  const totalAmount = filteredItems.reduce((sum, i) => sum + Number(i.total_pay || i.net_pay || 0), 0);

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        {/* Header */}
        <div className="page-head">
          <div>
            <h1 className="page-title">Payslips Directory</h1>
            <p className="page-purpose">
              Search, view, and print official A4 salary payslips for all historical employee payouts
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a href="/payroll/processing" className="btn-primary">
              Salary Processing →
            </a>
          </div>
        </div>

        {error && (
          <div className="panel bg-surface border border-bad rounded-card p-4 mb-6 text-sm text-bad">
            {error}
          </div>
        )}

        {/* Search & Filter Toolbar */}
        <div className="panel bg-surface border border-rule-soft rounded-card p-4 mb-8 flex flex-wrap items-center gap-4 justify-between">
          {/* Search Bar */}
          <div className="flex-1 min-w-[280px]">
            <input
              type="text"
              placeholder="Search Employee name, Payslip ID, Bank UTR ref..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="field w-full"
            />
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={selectedPeriod}
              onChange={e => setSelectedPeriod(e.target.value)}
              className="field w-auto text-sm"
            >
              <option value="all">All Pay Periods</option>
              {uniquePeriods.map(p => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>

            <select
              value={selectedStatus}
              onChange={e => setSelectedStatus(e.target.value)}
              className="field w-auto text-sm"
            >
              <option value="all">All Statuses</option>
              <option value="paid">Paid Only</option>
              <option value="pending">Pending Payment Only</option>
            </select>
          </div>
        </div>

        {/* Quick Summary */}
        <div className="flex flex-wrap items-end justify-between gap-6 mb-8">
          <p className="text-sm text-ink-muted">
            Showing <span className="font-medium text-ink">{filteredItems.length}</span> payslips
            {searchQuery && <span> matching "<em>{searchQuery}</em>"</span>}
          </p>
          <div className="figure-tile w-64 text-right">
            <div className="figure text-accent">
              ₹{totalAmount.toLocaleString('en-IN')}
            </div>
            <div className="figure-label">Total value</div>
          </div>
        </div>

        {/* Payslips Table */}
        {loading ? (
          <div className="note text-center">Loading payslips directory...</div>
        ) : filteredItems.length === 0 ? (
          <div className="note text-center">No payslips found matching your search.</div>
        ) : (
          <div className="panel overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[58rem]">
                <thead>
                  <tr>
                    <th className="table-head">Payslip ID</th>
                    <th className="table-head">Employee Name</th>
                    <th className="table-head">Department</th>
                    <th className="table-head">Pay Period</th>
                    <th className="table-head">Payment Date</th>
                    <th className="table-head text-right">Net Paid</th>
                    <th className="table-head">Bank Ref (UTR)</th>
                    <th className="table-head">Status</th>
                    <th className="table-head text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredItems.map(item => {
                    const emp = employeesMap[item.employee_id] || {};
                    const run = runsMap[item.payroll_run_id] || {};
                    const isPaid = item.payment_status === 'processed';
                    const periodText = run.period_start && run.period_end ? `${run.period_start} to ${run.period_end}` : run.period;
                    const netPay = Number(item.total_pay || item.net_pay || 0);

                    return (
                      <tr key={item.id}>
                        <td className="table-cell">
                          <span className="block whitespace-nowrap font-mono text-xs text-accent">
                            {item.payslip_number}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyToClipboard(item.payslip_number, `list-ps-${item.id}`)}
                            className="mt-0.5 block text-2xs text-ink-muted hover:text-accent transition-colors"
                            title="Copy Payslip ID"
                          >
                            {copiedField === `list-ps-${item.id}` ? 'Copied' : 'Copy'}
                          </button>
                        </td>

                        <td className="table-cell">
                          <span className="block font-medium text-ink">
                            {emp.name || item.employee_id}
                          </span>
                          <span className="block text-xs text-ink-muted">
                            ID: {item.employee_id}
                          </span>
                        </td>

                        <td className="table-cell text-ink-soft">{emp.department || '—'}</td>
                        <td className="table-cell text-xs text-ink-soft">
                          {run.period_start && run.period_end ? (
                            <>
                              <span className="whitespace-nowrap">{run.period_start}</span> to{' '}
                              <span className="whitespace-nowrap">{run.period_end}</span>
                            </>
                          ) : (
                            periodText || '—'
                          )}
                        </td>
                        <td className="table-cell whitespace-nowrap text-xs text-ink-soft">{item.salary_paid_date || '—'}</td>

                        <td className="table-cell text-right font-medium text-ink">
                          ₹{netPay.toLocaleString('en-IN')}
                        </td>

                        <td className="table-cell">
                          {item.bank_reference_number ? (
                            <>
                              <span className="block font-mono text-xs text-ink-soft">
                                {item.bank_reference_number}
                              </span>
                              <button
                                type="button"
                                onClick={() => copyToClipboard(item.bank_reference_number, `list-ref-${item.id}`)}
                                className="mt-0.5 block text-2xs text-ink-muted hover:text-accent transition-colors"
                                title="Copy Bank Ref"
                              >
                                {copiedField === `list-ref-${item.id}` ? 'Copied' : 'Copy'}
                              </button>
                            </>
                          ) : (
                            <span className="text-ink-muted">—</span>
                          )}
                        </td>

                        <td className="table-cell">
                          <span className={`pill ${isPaid ? 'pill-good' : 'pill-warn'}`}>
                            {isPaid ? 'Paid' : 'Pending'}
                          </span>
                        </td>

                        <td className="table-cell text-right">
                          <a
                            href={`/payslips/${encodeURIComponent(item.payslip_number || item.id)}`}
                            className="text-xs whitespace-nowrap text-ink-muted hover:text-accent transition-colors"
                          >
                            View / Print PDF
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}

export default function PayslipsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-page text-ink max-w-shell mx-auto px-6 py-16 lg:py-24">
          <div className="note text-center">Loading payslips directory...</div>
        </div>
      }
    >
      <PayslipsListContent />
    </Suspense>
  );
}
