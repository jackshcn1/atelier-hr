'use client';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '../../lib/supabaseClient';
import { EMPLOYEE_DIRECTORY_COLUMNS } from '../../lib/employeeSalary';

export default function MyPayslipsPage() {
  const supabase = createClient();
  const router = useRouter();

  const [currentUser, setCurrentUser] = useState(null);
  const [employee, setEmployee] = useState(null);
  const [payslips, setPayslips] = useState([]);
  const [runsMap, setRunsMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    loadEmployeePayslips();
  }, []);

  async function loadEmployeePayslips() {
    setLoading(true);
    setError('');

    // 1. Get current logged-in user
    const { data: { user }, error: authErr } = await supabase.auth.getUser();
    if (authErr || !user) {
      router.push('/login');
      return;
    }
    setCurrentUser(user);

    const userEmail = (user.email || '').toLowerCase().trim();

    // 2. Find employee record matching this email
    const { data: emp, error: empErr } = await supabase
      .from('employees')
      .select(EMPLOYEE_DIRECTORY_COLUMNS)
      .ilike('email', userEmail)
      .maybeSingle();

    if (empErr) {
      setError(`Error fetching profile: ${empErr.message}`);
      setLoading(false);
      return;
    }

    if (!emp) {
      setError(`No employee profile found for "${userEmail}". Please ensure your email matches the one on file with HR.`);
      setLoading(false);
      return;
    }

    setEmployee(emp);

    // 3. Fetch payroll runs
    const { data: runs } = await supabase
      .from('payroll_runs')
      .select('id, period, period_start, period_end, generated_on');

    const rMap = {};
    (runs || []).forEach(r => { rMap[r.id] = r; });
    setRunsMap(rMap);

    // 4. Fetch payslips / line items for this employee
    const { data: items, error: itemsErr } = await supabase
      .from('payroll_line_items')
      .select('*')
      .eq('employee_id', emp.employee_id)
      .not('payslip_number', 'is', null)
      .order('id', { ascending: false });

    if (itemsErr) {
      setError(`Error fetching payslips: ${itemsErr.message}`);
    } else {
      setPayslips(items || []);
    }

    setLoading(false);
  }

  async function handleLogout() {
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <p className="text-sm text-ink-muted">Loading your payslips...</p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="mx-auto max-w-2xl">
          <div className="page-head">
            <div>
              <h1 className="page-title">{employee?.name || 'My Portal'}</h1>
              <p className="page-purpose">
                Your monthly salary payslips will appear here once processed by HR
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={handleLogout} className="btn-secondary">
                Log out
              </button>
            </div>
          </div>

          {/* Profile card */}
          <div className="panel bg-surface border border-rule-soft rounded-card p-6 mb-6">
            <div className="text-2xs uppercase tracking-wide text-ink-muted">
              Employee Self-Service
            </div>
            <div className="mt-2 text-sm text-ink-soft">
              ID: <span className="font-medium text-ink">{employee?.employee_id}</span> · {employee?.department || '—'}
            </div>
            <div className="mt-1 text-sm text-ink-muted">
              {employee?.designation || '—'}
            </div>

            {/* Quick Links for Employees */}
            <div className="hairline-list mt-5">
              <a
                href="/tasks"
                className="flex items-center justify-between gap-4 py-3 transition-colors hover:bg-page"
              >
                <span className="text-sm font-medium text-ink">My Tasks &amp; Shift Checklists</span>
                <span className="text-sm font-medium text-accent">Open Hub →</span>
              </a>

              <a
                href="/documents"
                className="flex items-center justify-between gap-4 py-3 transition-colors hover:bg-page"
              >
                <span className="text-sm font-medium text-ink">Training Materials, SOPs &amp; Policies</span>
                <span className="text-sm text-ink-muted">→</span>
              </a>
            </div>
          </div>

          {error && (
            <div className="panel bg-surface border border-bad rounded-card p-4 mb-6 text-sm text-bad">
              {error}
            </div>
          )}

          {/* Payslips List */}
          <div>
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h2 className="panel-title">My Salary Payslips</h2>
              <span className="pill pill-quiet">{payslips.length}</span>
            </div>

            {payslips.length === 0 ? (
              <div className="note">
                <p className="font-medium text-ink">No payslips issued yet</p>
              </div>
            ) : (
              <div className="panel bg-surface border border-rule-soft rounded-card overflow-hidden">
                <div className="hairline-list">
                  {payslips.map(item => {
                    const run = runsMap[item.payroll_run_id];
                    const periodText = run?.period_start && run?.period_end
                      ? `${run.period_start} to ${run.period_end}`
                      : run?.period || '—';
                    const isPaid = item.payment_status === 'processed';
                    const netAmount = Number(item.total_pay || item.net_pay || 0);

                    return (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm text-ink">{item.payslip_number}</span>
                            <span className={`pill ${isPaid ? 'pill-good' : 'pill-warn'}`}>
                              {isPaid ? 'Paid' : 'Processing'}
                            </span>
                          </div>

                          <div className="mt-2 text-2xs uppercase tracking-wide text-ink-muted">
                            Pay Period
                          </div>
                          <div className="mt-0.5 text-sm text-ink">{periodText}</div>

                          {isPaid && item.salary_paid_date && (
                            <div className="mt-1 text-xs text-good">
                              Paid on {item.salary_paid_date}
                              {item.bank_reference_number && <span> • Ref: {item.bank_reference_number}</span>}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-4">
                          <div className="text-right">
                            <div className="text-2xs uppercase tracking-wide text-ink-muted">
                              Net Salary
                            </div>
                            <div className="mt-0.5 font-serif text-xl text-ink tnum">
                              ₹{netAmount.toLocaleString('en-IN')}
                            </div>
                          </div>

                          <a
                            href={`/payslips/${encodeURIComponent(item.payslip_number || item.id)}`}
                            className="btn-secondary text-xs"
                          >
                            View &amp; Download Payslip PDF
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
