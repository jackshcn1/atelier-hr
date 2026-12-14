'use client';
import { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { createClient } from '../../../lib/supabaseClient';

function getBankNarration(payslipNumber, employeeName) {
  const cleanPayslip = String(payslipNumber || '').replace(/[^a-zA-Z0-9]/g, '');
  const firstName = String(employeeName || '').trim().split(/\s+/)[0].replace(/[^a-zA-Z0-9]/g, '');
  return `${cleanPayslip}${firstName}`;
}

function SalaryProcessingContent() {
  const supabase = createClient();
  const searchParams = useSearchParams();
  const runIdParam = searchParams.get('runId');

  const [runs, setRuns] = useState([]);
  const [selectedRunId, setSelectedRunId] = useState(runIdParam || '');
  const [lineItems, setLineItems] = useState([]);
  const [employeesMap, setEmployeesMap] = useState({});
  const [sensitiveInfoMap, setSensitiveInfoMap] = useState({});
  const [expandedId, setExpandedId] = useState(null);
  const [filter, setFilter] = useState('all'); // 'all' | 'pending' | 'processed'
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState(null);
  const [copiedField, setCopiedField] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Payment form state per item: { [lineItemId]: { paidDate: '', bankRef: '' } }
  const [formState, setFormState] = useState({});

  useEffect(() => {
    loadRuns();
  }, []);

  useEffect(() => {
    if (selectedRunId) {
      loadRunDetails(selectedRunId);
    }
  }, [selectedRunId]);

  async function loadRuns() {
    setLoading(true);
    const { data, error } = await supabase
      .from('payroll_runs')
      .select('id, period, period_start, period_end, generated_on, total_amount, status')
      .order('id', { ascending: false });

    if (!error && data && data.length > 0) {
      setRuns(data);
      if (!selectedRunId) {
        setSelectedRunId(data[0].id.toString());
      }
    }
    setLoading(false);
  }

  async function loadRunDetails(runId) {
    setLoading(true);
    setError('');

    // 1. Fetch line items for this run
    const { data: items, error: itemsError } = await supabase
      .from('payroll_line_items')
      .select('*')
      .eq('payroll_run_id', runId)
      .order('id', { ascending: true });

    if (itemsError) {
      setError(`Failed to load line items: ${itemsError.message}`);
      setLoading(false);
      return;
    }

    setLineItems(items || []);

    // Initialise form states with today's date or saved values
    const today = new Date().toISOString().slice(0, 10);
    const initialForms = {};
    (items || []).forEach(item => {
      initialForms[item.id] = {
        paidDate: item.salary_paid_date || today,
        bankRef: item.bank_reference_number || ''
      };
    });
    setFormState(initialForms);

    // 2. Fetch employee details for matching
    const empIds = (items || []).map(i => i.employee_id);
    if (empIds.length > 0) {
      const { data: empData } = await supabase
        .from('employees')
        .select('employee_id, name, designation, department, phone')
        .in('employee_id', empIds);

      const eMap = {};
      (empData || []).forEach(e => { eMap[e.employee_id] = e; });
      setEmployeesMap(eMap);

      // 3. Fetch sensitive info (bank details)
      const { data: sensitiveData } = await supabase
        .from('employee_sensitive_info')
        .select('employee_id, bank_account_holder_name, bank_name, bank_account_number, bank_ifsc_code')
        .in('employee_id', empIds);

      const sMap = {};
      (sensitiveData || []).forEach(s => { sMap[s.employee_id] = s; });
      setSensitiveInfoMap(sMap);
    }

    setLoading(false);
  }

  function handleFormChange(itemId, field, value) {
    setFormState(prev => ({
      ...prev,
      [itemId]: {
        ...prev[itemId],
        [field]: value
      }
    }));
  }

  function copyToClipboard(text, fieldKey) {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedField(fieldKey);
    setTimeout(() => setCopiedField(null), 2000);
  }

  async function handleSavePayment(item) {
    const form = formState[item.id] || {};
    const paidDate = form.paidDate || new Date().toISOString().slice(0, 10);
    const bankRef = (form.bankRef || '').trim();

    if (!bankRef) {
      setError(`Please enter a bank payment reference (UTR / transaction ID) for ${employeesMap[item.employee_id]?.name || item.employee_id}`);
      return;
    }

    setProcessingId(item.id);
    setError('');
    setMessage('');

    const user = (await supabase.auth.getUser()).data.user?.email || 'admin';

    const updates = {
      payment_status: 'processed',
      salary_paid_date: paidDate,
      bank_reference_number: bankRef,
      processed_at: new Date().toISOString(),
      processed_by: user
    };

    const { error: updateError } = await supabase
      .from('payroll_line_items')
      .update(updates)
      .eq('id', item.id);

    if (updateError) {
      setError(`Failed to save payment: ${updateError.message}`);
      setProcessingId(null);
      return;
    }

    // Audit log
    await supabase.from('audit_log').insert([{
      actor: user,
      action: item.payment_status === 'processed' ? 'updated salary payment reference' : 'processed salary payment',
      record_affected: `${item.employee_id} (${employeesMap[item.employee_id]?.name || 'Employee'}) - Payslip ${item.payslip_number}, Ref: ${bankRef}`
    }]);

    // Update local state
    setLineItems(prev => prev.map(i => i.id === item.id ? { ...i, ...updates } : i));
    setProcessingId(null);
    setMessage(`Payment recorded for ${employeesMap[item.employee_id]?.name || item.employee_id} (${item.payslip_number})`);
    setTimeout(() => setMessage(''), 4000);

    // Auto-collapse after successful processing
    setExpandedId(null);
  }

  async function handleRevertToPending(item) {
    setProcessingId(item.id);
    setError('');

    const user = (await supabase.auth.getUser()).data.user?.email || 'admin';
    const updates = {
      payment_status: 'pending',
      salary_paid_date: null,
      bank_reference_number: null,
      processed_at: null,
      processed_by: null
    };

    const { error: updateError } = await supabase
      .from('payroll_line_items')
      .update(updates)
      .eq('id', item.id);

    if (updateError) {
      setError(`Failed to revert status: ${updateError.message}`);
      setProcessingId(null);
      return;
    }

    await supabase.from('audit_log').insert([{
      actor: user,
      action: 'reverted salary payment to pending',
      record_affected: `${item.employee_id} (${employeesMap[item.employee_id]?.name || 'Employee'}) - Payslip ${item.payslip_number}`
    }]);

    setLineItems(prev => prev.map(i => i.id === item.id ? { ...i, ...updates } : i));
    setProcessingId(null);
  }

  // Filtered line items
  const filteredItems = useMemo(() => {
    return lineItems.filter(item => {
      const emp = employeesMap[item.employee_id] || {};
      const statusMatch =
        filter === 'all' ? true :
        filter === 'pending' ? item.payment_status !== 'processed' :
        item.payment_status === 'processed';

      if (!statusMatch) return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        (emp.name || '').toLowerCase().includes(q) ||
        (item.employee_id || '').toLowerCase().includes(q) ||
        (item.payslip_number || '').toLowerCase().includes(q) ||
        (item.bank_reference_number || '').toLowerCase().includes(q) ||
        (emp.department || '').toLowerCase().includes(q)
      );
    });
  }, [lineItems, employeesMap, filter, searchQuery]);

  // Statistics
  const totalCount = lineItems.length;
  const processedCount = lineItems.filter(i => i.payment_status === 'processed').length;
  const pendingCount = totalCount - processedCount;

  const totalAmount = lineItems.reduce((sum, i) => sum + Number(i.total_pay || i.net_pay || 0), 0);
  const processedAmount = lineItems.filter(i => i.payment_status === 'processed').reduce((sum, i) => sum + Number(i.total_pay || i.net_pay || 0), 0);
  const pendingAmount = totalAmount - processedAmount;

  const currentRun = runs.find(r => r.id.toString() === selectedRunId);

  return (
    <div>
      {/* Top Header */}
      <div className="page-head">
        <div className="min-w-0 flex-1">
          <h1 className="page-title">Salary Processing (Bank Payouts)</h1>
          <p className="page-purpose">Review employee bank details, copy pre-generated payslip numbers for bank narration, and record payment transaction references</p>
        </div>
        <a href="/payroll" className="btn-secondary shrink-0">
          ← Back to Payroll Calculation
        </a>
      </div>

      {/* Notifications */}
      {message && (
        <div className="panel rounded-card border-good bg-good-wash px-4 py-3 mb-4 text-sm text-good">
          {message}
        </div>
      )}
      {error && (
        <div className="panel rounded-card border-bad bg-bad-wash px-4 py-3 mb-4 text-sm text-bad">
          {error}
        </div>
      )}

      {/* Run Selection & Overview Bar */}
      <div className="panel panel-body mb-6">
        <div className="flex justify-between items-center flex-wrap gap-4">
          <div className="flex items-center gap-3">
            <label htmlFor="processing-run" className="text-sm font-medium text-ink">
              Select Payroll Run:
            </label>
            <select
              id="processing-run"
              value={selectedRunId}
              onChange={e => setSelectedRunId(e.target.value)}
              className="field w-auto max-w-md"
            >
              {runs.map(r => (
                <option key={r.id} value={r.id.toString()}>
                  Run #{r.id} ({r.period_start && r.period_end ? `${r.period_start} to ${r.period_end}` : r.period}) — ₹{(r.total_amount || 0).toLocaleString('en-IN')}
                </option>
              ))}
            </select>
          </div>

          {currentRun && (
            <div className="text-xs text-ink-muted">
              Period: <span className="text-ink font-medium">{currentRun.period_start && currentRun.period_end ? `${currentRun.period_start} to ${currentRun.period_end}` : currentRun.period}</span>
            </div>
          )}
        </div>

        {/* Progress KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-6">
          <div className="rounded-card border border-rule bg-page px-4 py-3">
            <div className="figure-tile">
              <div className="figure">₹{totalAmount.toLocaleString('en-IN')}</div>
              <div className="figure-label">Total payout · {totalCount} Employees</div>
            </div>
          </div>

          <div className="rounded-card border border-rule bg-good-wash px-4 py-3">
            <div className="text-2xs font-medium uppercase tracking-wide text-good">Processed (Paid)</div>
            <div className="text-xl font-medium text-good mt-1 tnum">₹{processedAmount.toLocaleString('en-IN')}</div>
            <div className="text-2xs text-good mt-1">{processedCount} of {totalCount} completed</div>
          </div>

          <div className="rounded-card border border-rule bg-warn-wash px-4 py-3">
            <div className="text-2xs font-medium uppercase tracking-wide text-warn">Pending processing</div>
            <div className="text-xl font-medium text-warn mt-1 tnum">₹{pendingAmount.toLocaleString('en-IN')}</div>
            <div className="text-2xs text-warn mt-1">{pendingCount} remaining</div>
          </div>
        </div>
      </div>

      {/* Filter and Search Toolbar */}
      <div className="flex justify-between items-center mb-4 flex-wrap gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setFilter('all')}
            className={`btn ${filter === 'all' ? 'btn-primary' : 'btn-secondary'}`}
          >
            All ({totalCount})
          </button>
          <button
            onClick={() => setFilter('pending')}
            className={`btn ${filter === 'pending' ? 'btn-primary' : 'btn-secondary'}`}
          >
            Pending ({pendingCount})
          </button>
          <button
            onClick={() => setFilter('processed')}
            className={`btn ${filter === 'processed' ? 'btn-primary' : 'btn-secondary'}`}
          >
            Processed ({processedCount})
          </button>
        </div>

        <input
          type="text"
          placeholder="Search name, ID, payslip #, bank ref..."
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          className="field w-80 max-w-full"
        />
      </div>

      {/* Employee Accordion List */}
      {loading ? (
        <div className="panel rounded-card p-12 text-center text-sm text-ink-muted">
          Loading salary processing data...
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="note text-center">
          No employees found matching the filter or search query.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {filteredItems.map(item => {
            const emp = employeesMap[item.employee_id] || {};
            const sensitive = sensitiveInfoMap[item.employee_id] || {};
            const isProcessed = item.payment_status === 'processed';
            const isExpanded = expandedId === item.id;
            const form = formState[item.id] || { paidDate: '', bankRef: '' };
            const dueAmount = Number(item.total_pay || item.net_pay || 0);

            return (
              <div
                key={item.id}
                className={`panel rounded-card overflow-hidden ${isProcessed ? 'bg-good-wash' : 'bg-surface'}`}
              >
                {/* Accordion Row Header */}
                <div
                  onClick={() => setExpandedId(isExpanded ? null : item.id)}
                  className={`px-5 py-4 flex justify-between items-center cursor-pointer select-none transition-colors ${
                    isProcessed ? 'bg-good-wash' : isExpanded ? 'bg-page' : 'bg-surface'
                  }`}
                >
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    {/* Status Pill */}
                    <span className={`pill ${isProcessed ? 'pill-good' : 'pill-warn'}`}>
                      {isProcessed ? 'Processed' : 'Pending'}
                    </span>

                    {/* Employee Info */}
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-ink">
                        {emp.name || item.employee_id}
                        <span className="font-normal text-xs text-ink-muted ml-2">
                          (ID: {item.employee_id}) • {emp.department || '—'} • {emp.designation || '—'}
                        </span>
                      </div>
                      {isProcessed && item.bank_reference_number && (
                        <div className="text-2xs text-good mt-1">
                          Paid on {item.salary_paid_date || '—'} • Bank Ref: <span className="font-medium">{item.bank_reference_number}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right side of row header: Payslip ID, Amount, Chevron */}
                  <div className="flex items-center gap-4 ml-3">
                    {/* Payslip & Bank Narration badge */}
                    <div className="flex flex-col items-end gap-0.5">
                      <button
                        onClick={e => {
                          e.stopPropagation();
                          const narration = getBankNarration(item.payslip_number, emp.name);
                          copyToClipboard(narration, `header-ps-${item.id}`);
                        }}
                        title="Click to copy Bank Narration (e.g. ATLEMP00023Manai)"
                        className="rounded-control border border-rule bg-page px-2 py-1 text-xs text-ink tnum hover:bg-page"
                      >
                        {getBankNarration(item.payslip_number, emp.name)}
                        <span className="text-2xs text-ink-muted ml-2">{copiedField === `header-ps-${item.id}` ? 'Copied' : 'Copy'}</span>
                      </button>
                      <span className="text-2xs text-ink-muted">Payslip: {item.payslip_number}</span>
                    </div>

                    {/* Amount Due */}
                    <div className="text-right min-w-[6rem]">
                      <div className="text-base font-medium text-good tnum">
                        ₹{dueAmount.toLocaleString('en-IN')}
                      </div>
                    </div>

                    {/* Chevron Icon */}
                    <span className={`text-xs text-ink-muted transition-transform ${isExpanded ? 'rotate-180' : ''}`}>
                      ▼
                    </span>
                  </div>
                </div>

                {/* Expanded Accordion Body */}
                {isExpanded && (
                  <div className="px-5 pb-5 pt-4 border-t border-rule-soft">

                    {/* Section 1: Bank Account Details (Highlighted for Transfer) */}
                    <div className="rounded-card border border-rule bg-page px-4 py-3 mt-3">
                      <div className="text-sm font-medium text-ink mb-3 flex justify-between items-center gap-3 flex-wrap">
                        <span>Bank Transfer Details</span>
                        <span className="text-2xs font-normal text-ink-muted">Use these details in your banking portal</span>
                      </div>

                      {sensitive.bank_account_number ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          <div>
                            <span className="text-2xs text-ink-muted block">Account Holder</span>
                            <span className="text-sm font-medium text-ink">
                              {sensitive.bank_account_holder_name || emp.name || '—'}
                            </span>
                          </div>

                          <div>
                            <span className="text-2xs text-ink-muted block">Bank Name</span>
                            <span className="text-sm font-medium text-ink">
                              {sensitive.bank_name || '—'}
                            </span>
                          </div>

                          <div>
                            <span className="text-2xs text-ink-muted block">Account Number</span>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-ink tnum">
                                {sensitive.bank_account_number}
                              </span>
                              <button
                                type="button"
                                onClick={() => copyToClipboard(sensitive.bank_account_number, `acc-${item.id}`)}
                                className="btn-secondary px-2 py-0.5 text-2xs"
                              >
                                {copiedField === `acc-${item.id}` ? 'Copied' : 'Copy'}
                              </button>
                            </div>
                          </div>

                          <div>
                            <span className="text-2xs text-ink-muted block">IFSC Code</span>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-ink tnum">
                                {sensitive.bank_ifsc_code}
                              </span>
                              <button
                                type="button"
                                onClick={() => copyToClipboard(sensitive.bank_ifsc_code, `ifsc-${item.id}`)}
                                className="btn-secondary px-2 py-0.5 text-2xs"
                              >
                                {copiedField === `ifsc-${item.id}` ? 'Copied' : 'Copy'}
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-card border border-bad bg-bad-wash px-3 py-2 text-xs text-bad">
                          Bank details not added in employee profile. Please check sensitive info table or employee record.
                        </div>
                      )}

                      {/* Payslip Number for Narration */}
                      <div className="mt-3 pt-3 border-t border-rule-soft flex justify-between items-center flex-wrap gap-2">
                        <div className="text-xs text-ink-soft">
                          Bank Narration / Remarks (no special characters):
                          <span className="text-ink font-medium ml-1.5 text-sm tnum">
                            {getBankNarration(item.payslip_number, emp.name)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const narration = getBankNarration(item.payslip_number, emp.name);
                            copyToClipboard(narration, `narration-${item.id}`);
                          }}
                          className="btn-secondary text-xs"
                        >
                          {copiedField === `narration-${item.id}` ? 'Copied Narration' : 'Copy Narration for Bank'}
                        </button>
                      </div>
                    </div>

                    {/* Section 2: Salary Calculation Details */}
                    <div className="mt-3 rounded-card border border-rule bg-surface px-4 py-3">
                      <div className="text-sm font-medium text-ink mb-3">
                        Calculation Summary
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 text-xs">
                        <div><span className="text-ink-muted">Present:</span> <span className="font-medium text-ink">{item.days_present ?? '—'} days</span></div>
                        <div><span className="text-ink-muted">Absent:</span> <span className="font-medium text-ink">{item.days_absent ?? '—'} days</span></div>
                        <div><span className="text-ink-muted">Paid Offs:</span> <span className="font-medium text-ink">{item.offs_paid ?? '—'} days</span></div>
                        <div><span className="text-ink-muted">Total Paid Days:</span> <span className="font-medium text-ink">{item.total_paid_days ?? '—'}</span></div>
                        <div><span className="text-ink-muted">Expected Hours:</span> <span className="font-medium text-ink">{item.expected_hours ?? '—'} hrs</span></div>
                        <div><span className="text-ink-muted">Actual Hours:</span> <span className="font-medium text-ink">{item.actual_hours ?? '—'} hrs</span></div>
                        <div><span className="text-ink-muted">Per-Day Salary:</span> <span className="font-medium text-ink">₹{item.per_day_salary ?? '—'}</span></div>
                        <div><span className="text-ink-muted">Fixed Pay:</span> <span className="font-medium text-ink">₹{(item.fixed_pay || 0).toLocaleString('en-IN')}</span></div>
                        <div><span className="text-ink-muted">Variable ({item.variable_percent || 0}%):</span> <span className="font-medium text-ink">₹{(item.variable_pay || 0).toLocaleString('en-IN')}</span></div>
                        <div><span className="text-ink-muted">Bonus:</span> <span className="font-medium text-ink">₹{(item.bonus_pay || 0).toLocaleString('en-IN')}</span> {item.bonus_description && `(${item.bonus_description})`}</div>
                        <div><span className="text-ink-muted">Deductions:</span> <span className="font-medium text-bad">-₹{(item.deduction_amount || 0).toLocaleString('en-IN')}</span> {item.deduction_reason && `(${item.deduction_reason})`}</div>
                        {item.prior_payouts_deduction > 0 && (
                          <div className="col-span-2 rounded-control bg-bad-wash px-2 py-1 text-bad">
                            <span>Less Mid-term Payouts:</span> <span className="font-medium">-₹{Number(item.prior_payouts_deduction).toLocaleString('en-IN')}</span>
                            {item.prior_payouts_notes && <span className="text-2xs ml-1.5 text-bad">({item.prior_payouts_notes})</span>}
                          </div>
                        )}
                        <div className="col-span-2 text-sm text-ink">
                          <span>Final Net Payout Due:</span> <span className="font-medium text-good text-base">₹{dueAmount.toLocaleString('en-IN')}</span>
                        </div>
                      </div>
                    </div>

                    {/* Section 3: Payment Confirmation Form */}
                    <div className={`mt-3 rounded-card border px-4 py-3 ${isProcessed ? 'border-good bg-good-wash' : 'border-warn bg-warn-wash'}`}>
                      <div className={`text-sm font-medium mb-3 ${isProcessed ? 'text-good' : 'text-warn'}`}>
                        {isProcessed ? 'Payment Details Recorded' : 'Record Bank Payment'}
                      </div>

                      <div className="flex gap-4 items-end flex-wrap">
                        <label className="block">
                          <span className="field-label">Salary Paid Date</span>
                          <input
                            type="date"
                            value={form.paidDate}
                            onChange={e => handleFormChange(item.id, 'paidDate', e.target.value)}
                            className="field text-sm"
                          />
                        </label>

                        <label className="block flex-1 min-w-[14rem]">
                          <span className="field-label">Bank Payment Reference / UTR Number *</span>
                          <input
                            type="text"
                            placeholder="e.g. UTR1234567890 or IMPS transaction ref"
                            value={form.bankRef}
                            onChange={e => handleFormChange(item.id, 'bankRef', e.target.value)}
                            className="field text-sm"
                          />
                        </label>

                        <button
                          type="button"
                          onClick={() => handleSavePayment(item)}
                          disabled={processingId === item.id}
                          className="btn-primary whitespace-nowrap"
                        >
                          {processingId === item.id ? 'Saving...' : isProcessed ? 'Update Reference' : 'Mark as Processed'}
                        </button>

                        {isProcessed && (
                          <>
                            <a
                              href={`/payslips/${encodeURIComponent(item.payslip_number || item.id)}`}
                              target="_blank"
                              rel="noreferrer"
                              className="btn-secondary whitespace-nowrap"
                            >
                              View Payslip
                            </a>
                            <button
                              type="button"
                              onClick={() => handleRevertToPending(item)}
                              disabled={processingId === item.id}
                              className="btn-secondary whitespace-nowrap"
                            >
                              Reset to Pending
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function SalaryProcessingPage() {
  return (
    <Suspense fallback={<div className="py-12 text-center text-sm text-ink-muted">Loading salary processing...</div>}>
      <SalaryProcessingContent />
    </Suspense>
  );
}

