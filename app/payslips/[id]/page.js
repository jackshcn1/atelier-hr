'use client';
import { useState, useEffect } from 'react';
import { useParams } from 'next/navigation';
import { createClient } from '../../../lib/supabaseClient';
import { numberToWordsINR } from '../../../lib/numberToWords';
import { computeSalarySplit } from '../../../lib/salarySplit';
import { EMPLOYEE_DIRECTORY_COLUMNS } from '../../../lib/employeeSalary';

export default function PayslipViewPage() {
  const params = useParams();
  const rawId = params?.id;
  const supabase = createClient();

  const [lineItem, setLineItem] = useState(null);
  const [payrollRun, setPayrollRun] = useState(null);
  const [employee, setEmployee] = useState(null);
  const [sensitiveInfo, setSensitiveInfo] = useState(null);
  const [payrollSettings, setPayrollSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (rawId) loadPayslipData(rawId);
  }, [rawId]);

  async function loadPayslipData(identifier) {
    setLoading(true);
    setError('');

    const decoded = decodeURIComponent(identifier).trim();

    // Query line item by payslip_number or id
    let query = supabase.from('payroll_line_items').select('*');
    if (/^\d+$/.test(decoded)) {
      query = query.or(`id.eq.${decoded},payslip_number.eq.${decoded}`);
    } else {
      query = query.eq('payslip_number', decoded);
    }

    const { data: items, error: itemErr } = await query.limit(1);

    if (itemErr || !items || items.length === 0) {
      setError(`Payslip "${decoded}" not found.`);
      setLoading(false);
      return;
    }

    const item = items[0];
    setLineItem(item);

    // Fetch parent run
    const { data: run } = await supabase
      .from('payroll_runs')
      .select('*')
      .eq('id', item.payroll_run_id)
      .single();
    setPayrollRun(run);

    // Fetch employee
    const { data: emp } = await supabase
      .from('employees')
      .select(EMPLOYEE_DIRECTORY_COLUMNS)
      .eq('employee_id', item.employee_id)
      .single();
    setEmployee(emp);

    // Fetch sensitive info (bank details)
    const { data: sens } = await supabase
      .from('employee_sensitive_info')
      .select('*')
      .eq('employee_id', item.employee_id)
      .maybeSingle();
    setSensitiveInfo(sens);

    // Fetch payroll settings for basic/hra split display
    const { data: settings } = await supabase
      .from('payroll_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    setPayrollSettings(settings);

    setLoading(false);
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <p className="text-sm text-ink-muted">Loading payslip details...</p>
        </div>
      </main>
    );
  }

  if (error || !lineItem) {
    return (
      <main className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <div className="panel bg-surface border border-bad rounded-card p-4 mb-6 text-sm text-bad">
            {error || 'Payslip not found.'}
          </div>
          <div>
            <a href="/payslips" className="btn-secondary">
              ← Back to All Payslips
            </a>
          </div>
        </div>
      </main>
    );
  }

  const fixedPaid = Number(lineItem.fixed_pay || 0);
  const split = computeSalarySplit(fixedPaid, payrollSettings);

  const varAmt = Number(lineItem.variable_pay || 0);
  const bonusAmt = Number(lineItem.bonus_pay || 0);
  const deductionAmt = Number(lineItem.deduction_amount || 0);
  const priorPayoutsAmt = Number(lineItem.prior_payouts_deduction || 0);
  const netPay = Number(lineItem.total_pay || lineItem.net_pay || 0);

  // Clean Bank Narration
  const cleanPayslip = String(lineItem.payslip_number || '').replace(/[^a-zA-Z0-9]/g, '');
  const firstName = String(employee?.name || '').trim().split(/\s+/)[0].replace(/[^a-zA-Z0-9]/g, '');
  const bankNarration = `${cleanPayslip}${firstName}`;

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="payslip-frame max-w-shell mx-auto px-6 py-16 lg:py-24">
        {/* Top Action Bar (Hidden in Print) */}
        <div className="no-print mx-auto mb-8 flex max-w-[800px] flex-wrap items-center justify-between gap-4">
          <a href="/payslips" className="btn-secondary text-xs">
            ← Back to Payslips Directory
          </a>
          <button onClick={() => window.print()} className="btn-primary">
            Print / Download PDF
          </button>
        </div>

        {/* Printable A4 Payslip Container */}
        <div className="payslip-container mx-auto w-full max-w-[800px] rounded-card border border-rule bg-surface px-9 py-8 text-ink">
          {/* Company Header */}
          <div className="border-b-2 border-ink pb-4 text-center">
            <h1 className="font-serif text-2xl tracking-tight text-ink">
              Atelier Next Plate Innovations LLP
            </h1>
            <p className="mt-1 text-xs text-ink-soft">
              Koluthara Towers, Pattom, Trivandrum 695004, Kerala
            </p>
            <p className="mt-1 text-xs font-medium text-ink-soft">
              GSTIN: 32ACLFA9308E1ZL
            </p>
            <div className="mt-3">
              <span className="pill pill-quiet">Salary Payslip</span>
            </div>
          </div>

          {/* Payslip & Pay Period Meta Grid */}
          <div className="mt-6 rounded-card border border-rule-soft bg-page px-4 py-3">
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <div>
                <div className="text-2xs uppercase tracking-wide text-ink-muted">Payslip Number</div>
                <div className="mt-0.5 font-mono text-sm font-medium text-accent">
                  {lineItem.payslip_number || '—'}
                </div>
              </div>
              <div>
                <div className="text-2xs uppercase tracking-wide text-ink-muted">Pay Period</div>
                <div className="mt-0.5 text-sm font-medium text-ink">
                  {payrollRun?.period_start && payrollRun?.period_end
                    ? `${payrollRun.period_start} to ${payrollRun.period_end}`
                    : payrollRun?.period || '—'}
                </div>
              </div>
              <div>
                <div className="text-2xs uppercase tracking-wide text-ink-muted">Payment Status &amp; Date</div>
                <div className={`mt-0.5 text-sm font-medium ${lineItem.payment_status === 'processed' ? 'text-good' : 'text-warn'}`}>
                  {lineItem.payment_status === 'processed'
                    ? `PAID on ${lineItem.salary_paid_date || '—'}`
                    : 'PENDING PROCESSING'}
                </div>
              </div>
              <div>
                <div className="text-2xs uppercase tracking-wide text-ink-muted">Bank Reference / Narration</div>
                <div className="mt-0.5 text-sm font-medium text-ink">
                  {lineItem.bank_reference_number ? `Ref: ${lineItem.bank_reference_number}` : '—'}
                  <span className="ml-2 font-normal text-ink-muted">({bankNarration})</span>
                </div>
              </div>
            </div>
          </div>

          {/* Employee & Bank Information Grid */}
          <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="panel rounded-card">
              <div className="border-b border-rule-soft px-4 py-2">
                <h2 className="panel-title text-base">Employee Details</h2>
              </div>
              <div className="hairline-list">
                <div className="flex items-baseline justify-between gap-4 px-4 py-2">
                  <span className="text-xs text-ink-muted">Employee Name:</span>
                  <span className="text-sm font-medium text-ink">{employee?.name || lineItem.employee_id}</span>
                </div>
                <div className="flex items-baseline justify-between gap-4 px-4 py-2">
                  <span className="text-xs text-ink-muted">Employee ID (Petpooja):</span>
                  <span className="font-mono text-sm font-medium text-ink">{lineItem.employee_id}</span>
                </div>
                <div className="flex items-baseline justify-between gap-4 px-4 py-2">
                  <span className="text-xs text-ink-muted">Designation:</span>
                  <span className="text-sm font-medium text-ink">{employee?.designation || '—'}</span>
                </div>
                <div className="flex items-baseline justify-between gap-4 px-4 py-2">
                  <span className="text-xs text-ink-muted">Department:</span>
                  <span className="text-sm font-medium text-ink">{employee?.department || '—'}</span>
                </div>
                <div className="flex items-baseline justify-between gap-4 px-4 py-2">
                  <span className="text-xs text-ink-muted">Date of Joining:</span>
                  <span className="text-sm font-medium text-ink">{employee?.date_of_joining || '—'}</span>
                </div>
              </div>
            </div>

            <div className="panel rounded-card">
              <div className="border-b border-rule-soft px-4 py-2">
                <h2 className="panel-title text-base">Bank &amp; Payment Account</h2>
              </div>
              <div className="hairline-list">
                <div className="flex items-baseline justify-between gap-4 px-4 py-2">
                  <span className="text-xs text-ink-muted">Account Holder:</span>
                  <span className="text-sm font-medium text-ink">{sensitiveInfo?.bank_account_holder_name || employee?.name || '—'}</span>
                </div>
                <div className="flex items-baseline justify-between gap-4 px-4 py-2">
                  <span className="text-xs text-ink-muted">Bank Name:</span>
                  <span className="text-sm font-medium text-ink">{sensitiveInfo?.bank_name || '—'}</span>
                </div>
                <div className="flex items-baseline justify-between gap-4 px-4 py-2">
                  <span className="text-xs text-ink-muted">Account Number:</span>
                  <span className="font-mono text-sm font-medium tracking-wide text-ink">{sensitiveInfo?.bank_account_number || '—'}</span>
                </div>
                <div className="flex items-baseline justify-between gap-4 px-4 py-2">
                  <span className="text-xs text-ink-muted">IFSC Code:</span>
                  <span className="font-mono text-sm font-medium text-ink">{sensitiveInfo?.bank_ifsc_code || '—'}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Attendance & Hours Summary */}
          <div className="mt-6 rounded-card border border-rule-soft bg-page px-4 py-3">
            <div className="grid grid-cols-2 gap-4 text-center sm:grid-cols-3 lg:grid-cols-6">
              <div>
                <div className="text-2xs uppercase tracking-wide text-ink-muted">DAYS PRESENT</div>
                <div className="mt-0.5 text-sm font-medium text-ink">{lineItem.days_present ?? '—'}</div>
              </div>
              <div>
                <div className="text-2xs uppercase tracking-wide text-ink-muted">DAYS ABSENT</div>
                <div className="mt-0.5 text-sm font-medium text-ink">{lineItem.days_absent ?? '—'}</div>
              </div>
              <div>
                <div className="text-2xs uppercase tracking-wide text-ink-muted">PAID OFFS</div>
                <div className="mt-0.5 text-sm font-medium text-ink">{lineItem.offs_paid ?? '—'}</div>
              </div>
              <div>
                <div className="text-2xs uppercase tracking-wide text-ink-muted">TOTAL PAID DAYS</div>
                <div className="mt-0.5 text-sm font-medium text-accent">{lineItem.total_paid_days ?? '—'}</div>
              </div>
              <div>
                <div className="text-2xs uppercase tracking-wide text-ink-muted">EXPECTED HRS</div>
                <div className="mt-0.5 text-sm font-medium text-ink">{lineItem.expected_hours ?? '—'} h</div>
              </div>
              <div>
                <div className="text-2xs uppercase tracking-wide text-ink-muted">ACTUAL WORKED</div>
                <div className="mt-0.5 text-sm font-medium text-ink">{lineItem.actual_hours ?? '—'} h</div>
              </div>
            </div>
          </div>

          {/* Earnings & Deductions */}
          <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Earnings */}
            <section className="panel overflow-hidden rounded-card">
              <div className="border-b border-rule bg-page px-4 py-2 text-2xs font-medium uppercase tracking-wide text-ink-muted">
                Earnings (₹)
              </div>
              <div className="hairline-list">
                <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
                  <span className="text-sm text-ink-soft">Basic + DA</span>
                  <span className="text-sm font-medium text-ink tnum">₹{split.basic_da.toLocaleString('en-IN')}</span>
                </div>
                {split.hra > 0 && (
                  <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
                    <span className="text-sm text-ink-soft">HRA (House Rent Allowance)</span>
                    <span className="text-sm font-medium text-ink tnum">₹{split.hra.toLocaleString('en-IN')}</span>
                  </div>
                )}
                {split.other_allowances > 0 && (
                  <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
                    <span className="text-sm text-ink-soft">Other Allowances</span>
                    <span className="text-sm font-medium text-ink tnum">₹{split.other_allowances.toLocaleString('en-IN')}</span>
                  </div>
                )}
                {varAmt > 0 && (
                  <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
                    <span className="text-sm text-ink-soft">
                      Variable Pay ({lineItem.variable_percent || 0}% Target)
                    </span>
                    <span className="text-sm font-medium text-ink tnum">₹{varAmt.toLocaleString('en-IN')}</span>
                  </div>
                )}
                {varAmt > 0 && lineItem.variable_breakdown && Array.isArray(lineItem.variable_breakdown) && lineItem.variable_breakdown.length > 0 && (
                  <div className="bg-page px-4 py-3">
                    <div className="text-2xs font-medium uppercase tracking-wide text-accent">
                      Performance Criteria Breakdown
                    </div>
                    <div className="mt-2 flex flex-col gap-2">
                      {lineItem.variable_breakdown.map((m, idx) => (
                        <div key={m.metric_id || idx} className="flex items-baseline justify-between gap-4 text-xs">
                          <span className="text-ink-soft">
                            • {m.metric_name} ({Math.round(Number(m.weight || 0) * 100)}% wt):{' '}
                            <span className="font-medium text-ink">
                              {m.type === 'binary'
                                ? (m.attainmentRate >= 1 ? 'Achieved (100%)' : 'Missed (0%)')
                                : `${m.actual}${m.unit || ''} (${m.attainmentPct}%)`}
                            </span>
                          </span>
                          <span className={`font-medium tnum ${m.payoutAmount > 0 ? 'text-good' : 'text-ink-muted'}`}>
                            ₹{Number(m.payoutAmount || 0).toLocaleString('en-IN')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {bonusAmt > 0 && (
                  <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
                    <span className="text-sm text-ink-soft">
                      Bonus {lineItem.bonus_description ? `(${lineItem.bonus_description})` : ''}
                    </span>
                    <span className="text-sm font-medium text-good tnum">₹{bonusAmt.toLocaleString('en-IN')}</span>
                  </div>
                )}
              </div>
              <div className="flex items-baseline justify-between gap-4 border-t border-rule bg-page px-4 py-2.5">
                <span className="text-sm font-medium text-ink">Total Gross Earnings</span>
                <span className="text-sm font-medium text-ink tnum">
                  ₹{(fixedPaid + varAmt + bonusAmt).toLocaleString('en-IN')}
                </span>
              </div>
            </section>

            {/* Deductions */}
            <section className="panel overflow-hidden rounded-card">
              <div className="border-b border-rule bg-page px-4 py-2 text-2xs font-medium uppercase tracking-wide text-ink-muted">
                Deductions (₹)
              </div>
              <div className="hairline-list">
                {deductionAmt > 0 && (
                  <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
                    <span className="text-sm text-ink-soft">
                      {lineItem.deduction_reason ? `Deduction (${lineItem.deduction_reason})` : 'Other Deductions'}
                    </span>
                    <span className="text-sm font-medium text-bad tnum">
                      -₹{deductionAmt.toLocaleString('en-IN')}
                    </span>
                  </div>
                )}
                {priorPayoutsAmt > 0 && (
                  <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
                    <span className="text-sm text-ink-soft">
                      Less: Prior Mid-term Payouts
                    </span>
                    <span className="text-sm font-medium text-bad tnum">
                      -₹{priorPayoutsAmt.toLocaleString('en-IN')}
                    </span>
                  </div>
                )}
                {deductionAmt === 0 && priorPayoutsAmt === 0 && (
                  <div className="px-4 py-6 text-center text-sm italic text-ink-muted">
                    No deductions for this pay period.
                  </div>
                )}
              </div>
              <div className="flex items-baseline justify-between gap-4 border-t border-rule bg-page px-4 py-2.5">
                <span className="text-sm font-medium text-ink">Total Deductions</span>
                <span className="text-sm font-medium text-bad tnum">
                  -₹{(deductionAmt + priorPayoutsAmt).toLocaleString('en-IN')}
                </span>
              </div>
            </section>
          </div>

          {/* Net Salary Payable */}
          <div className="mt-6 rounded-card border border-rule bg-page px-6 py-5">
            <div className="text-2xs uppercase tracking-wide text-ink-muted">
              Net Salary Paid
            </div>
            <div className="figure mt-2 text-accent">
              ₹{netPay.toLocaleString('en-IN')}
            </div>
            <div className="figure-label">{numberToWordsINR(netPay)}</div>
          </div>

          {/* Signatures & Computer generated note */}
          <div className="mt-8 flex flex-wrap justify-between gap-6 border-t border-rule pt-6 text-xs text-ink-muted">
            <div>
              <div>This is a computer-generated payslip and does not require a physical signature.</div>
              <div className="mt-1">For questions regarding this statement, contact HR / Management.</div>
            </div>
            <div className="text-center">
              <div className="w-40 border-t border-rule pt-2 font-medium text-ink-soft">
                Authorized Signatory
              </div>
              <div className="mt-1 text-2xs text-ink-muted">Atelier Next Plate Innovations LLP</div>
            </div>
          </div>
        </div>

        {/* Print-specific Stylesheet */}
        <style jsx global>{`
          @media print {
            body {
              background: white !important;
              color: black !important;
              padding: 0 !important;
              margin: 0 !important;
            }
            nav, .no-print {
              display: none !important;
            }
            main {
              padding: 0 !important;
              max-width: 100% !important;
              margin: 0 !important;
              min-height: 0 !important;
              background: white !important;
            }
            .payslip-frame {
              padding: 0 !important;
              max-width: none !important;
            }
            .payslip-container {
              border: none !important;
              box-shadow: none !important;
              padding: 20px !important;
              max-width: 100% !important;
              width: 100% !important;
            }
          }
        `}</style>
      </div>
    </main>
  );
}
