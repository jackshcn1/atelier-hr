'use client';
import { useState, useEffect, Suspense } from 'react';
import { createClient } from '../../../lib/supabaseClient';
import { attachSalary } from '../../../lib/employeeSalary';

function MasterVariablePayDocContent() {
  const supabase = createClient();

  const [schemes, setSchemes] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    setLoading(true);
    setError('');

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setIsAdmin(false);
        setLoading(false);
        return;
      }

      const { data: profile } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();

      const privileged = !!(
        profile?.is_super_admin ||
        profile?.role === 'admin' ||
        profile?.role === 'super_admin' ||
        profile?.role === 'hr_manager' ||
        profile?.permissions?.manage_settings ||
        profile?.permissions?.manage_payroll ||
        profile?.permissions?.view_all_variable_pay
      );

      setIsAdmin(privileged);

      if (!privileged) {
        setLoading(false);
        return;
      }

      const [{ data: schemeList }, { data: empList }] = await Promise.all([
        supabase.from('variable_pay_schemes').select('*').order('id', { ascending: true }),
        supabase.from('employees').select('employee_id, name, designation, department, variable_pay_scheme').is('deleted_at', null).in('status', ['active', 'on-notice'])
      ]);

      // The pools are salaries, and the salary is read from the table of its
      // own — a super admin reads every pool, and nobody else reads another
      // person's.
      const empRows = empList || [];
      await attachSalary(supabase, empRows);

      setSchemes(schemeList || []);
      setEmployees(empRows);
    } catch (err) {
      setError(err.message || 'Failed to load schemes master data.');
    } finally {
      setLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="py-24 text-center">
        <p className="text-sm text-ink-muted">Loading Master Variable Pay Policy Schemes...</p>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="max-w-2xl mx-auto py-16 px-4 text-center">
        <div className="panel panel-body">
          <h2 className="panel-title mb-2">Admin Access Required</h2>
          <p className="text-sm text-ink-muted mb-6">
            This Master Variable Pay Policy Overview is restricted to authorized company administrators and management.
          </p>
          <a href="/documents" className="btn-secondary text-xs">
            ← Back to Documents Hub
          </a>
        </div>
      </div>
    );
  }

  // **The pools are salaries.** A reader who may not see the salaries is
  // not shown a pool of zero — a wrong figure on a money page is worse than
  // no figure at all.
  const poolsVisible = employees.length === 0
    || employees.some(e => e.current_variable_salary !== null && e.current_variable_salary !== undefined);

  return (
    <div className="pb-20 max-w-5xl mx-auto px-4 sm:px-6">
      {/* Top Header & Actions (Screen Only) */}
      <div className="print:hidden flex flex-wrap items-center justify-between gap-4 mb-6 pt-2">
        <div className="flex items-center gap-3">
          <a href="/documents?category=targets" className="btn-quiet text-xs">
            ← Documents
          </a>
          <span className="text-ink-muted">•</span>
          <span className="text-xs text-ink-muted">
            Scope: <strong className="text-ink">Executive Company Master</strong>
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <a
            href="/settings/variable-pay"
            className="btn-secondary text-xs"
          >
            Configure Schemes in Settings
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="btn-primary text-xs"
          >
            Print Master Document
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 mb-6 bg-bad-wash text-bad rounded-card text-sm border border-bad-rule">
          {error}
        </div>
      )}

      {/* =========================================================================
          MASTER DOCUMENT LETTERHEAD CONTAINER (Screen & Print Friendly)
          ========================================================================= */}
      <div className="bg-surface border border-rule rounded-card p-6 sm:p-10 text-ink leading-relaxed print:border-none print:p-0">

        {/* Document Header */}
        <div className="border-b-2 border-ink pb-5 mb-8 flex flex-wrap justify-between items-end gap-4">
          <div>
            <div className="text-2xs uppercase tracking-widest text-ink-muted">
              ATELIER HOSPITALITY · EXECUTIVE GOVERNANCE RECORD
            </div>
            <h1 className="page-title mt-2">
              Master Variable Pay Policy & Incentive Schemes Directory
            </h1>
            <p className="page-purpose">
              Comprehensive role-based metric distribution matrices, qualification floors, and governance schedules
            </p>
          </div>
          <div className="text-right text-2xs text-ink-muted ml-auto">
            <div>Document Ref: <strong className="text-ink">VP-MASTER-ALL</strong></div>
            <div>Active Schemes: <strong className="text-ink">{schemes.length}</strong></div>
            <div>Generated: {new Date().toISOString().slice(0, 10)}</div>
          </div>
        </div>

        {/* Executive Summary Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-10">
          <div className="panel p-4">
            <div className="figure-tile">
              <div className="text-2xs uppercase tracking-wide text-ink-muted">Configured Schemes</div>
              <div className="figure mt-1">{schemes.length}</div>
              <div className="text-xs text-ink-muted mt-1">Active departmental frameworks</div>
            </div>
          </div>

          <div className="panel p-4">
            <div className="figure-tile">
              <div className="text-2xs uppercase tracking-wide text-ink-muted">Staff on Variable Schemes</div>
              <div className="figure mt-1">
                {poolsVisible ? employees.filter(e => Number(e.current_variable_salary || 0) > 0).length : '—'}
              </div>
              <div className="text-xs text-ink-muted mt-1">Active and on-notice team members</div>
            </div>
          </div>

          <div className="panel p-4">
            <div className="figure-tile">
              <div className="text-2xs uppercase tracking-wide text-ink-muted">Total Monthly Target Pool</div>
              <div className="figure text-accent mt-1">
                {poolsVisible
                  ? `₹${employees.reduce((sum, e) => sum + Number(e.current_variable_salary || 0), 0).toLocaleString('en-IN')}`
                  : '—'}
              </div>
              <div className="text-xs text-ink-muted mt-1">At 100% on-target attainment across company</div>
            </div>
          </div>
        </div>

        {/* All Active Schemes Rendered in Real-Time */}
        <div className="space-y-12">
          {schemes.map((scheme, schemeIdx) => {
            const assignedStaff = employees.filter(e => e.variable_pay_scheme === scheme.name);
            const totalStaffPool = assignedStaff.reduce((s, e) => s + Number(e.current_variable_salary || 0), 0);
            const metrics = scheme.metrics || [];
            const totalWeightPct = metrics.reduce((sum, m) => sum + Math.round(Number(m.weight || 0) * 100), 0);

            return (
              <div key={scheme.id || scheme.name} className="border border-rule-soft rounded-card p-6 bg-page">
                {/* Scheme Title & Metadata */}
                <div className="flex flex-wrap justify-between items-start gap-4 pb-4 border-b border-rule-soft mb-5">
                  <div>
                    <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                      <span className="pill pill-quiet text-2xs">
                        Scheme #{schemeIdx + 1}
                      </span>
                      <span className="text-2xs text-ink-muted">
                        Identifier: <code className="font-mono text-ink">{scheme.name}</code>
                      </span>
                    </div>
                    <h2 className="panel-title">
                      {scheme.display_name}
                    </h2>
                    <div className="text-xs text-ink-muted mt-1">
                      Target Department: <strong className="text-ink">{scheme.department || 'All Departments'}</strong>
                    </div>
                  </div>

                  <div className="text-right text-xs">
                    <div className="font-medium text-ink">
                      {assignedStaff.length} Employee{assignedStaff.length !== 1 ? 's' : ''} Assigned
                    </div>
                    <div className="text-2xs text-good font-medium mt-1">
                      Pool: {poolsVisible ? `₹${totalStaffPool.toLocaleString('en-IN')}/mo` : '—'}
                    </div>
                  </div>
                </div>

                {/* Metrics Breakdown Table */}
                <div className="mb-5 overflow-x-auto border border-rule rounded-card bg-surface">
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className="table-head">Performance Metric</th>
                        <th className="table-head">Weight (%)</th>
                        <th className="table-head">Target Benchmark</th>
                        <th className="table-head">Measurement Mode</th>
                        <th className="table-head">Floors & Ceilings</th>
                      </tr>
                    </thead>
                    <tbody>
                      {metrics.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="table-cell text-center text-ink-muted italic">
                            No performance metrics configured for this scheme.
                          </td>
                        </tr>
                      ) : (
                        metrics.map((m, mIdx) => {
                          const weightPct = Math.round(Number(m.weight || 0) * 100);
                          return (
                            <tr key={m.id || mIdx} className="hover:bg-page">
                              <td className="table-cell align-top">
                                <div className="font-medium text-ink">{m.name}</div>
                                {m.comments && <div className="text-xs text-ink-muted mt-1">{m.comments}</div>}
                              </td>
                              <td className="table-cell align-top font-mono text-accent tnum">
                                {weightPct}%
                              </td>
                              <td className="table-cell align-top font-mono text-xs">
                                {m.target} {m.unit} ({m.direction === 'higher' ? 'Higher is better' : 'Lower is better'})
                              </td>
                              <td className="table-cell align-top capitalize text-xs text-ink">
                                {m.type || 'binary'}
                              </td>
                              <td className="table-cell align-top text-xs text-ink-muted">
                                {m.floor !== null && m.floor !== undefined ? (
                                  <div>Min Floor: {m.floor} {m.unit} (0% below)</div>
                                ) : (
                                  <div>Floor: None</div>
                                )}
                                {m.ceiling !== null && m.ceiling !== undefined && (
                                  <div>Ceiling: {m.ceiling} {m.unit} (capped)</div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="bg-page">
                        <td className="table-cell font-medium">Total Scheme Allocation Weight</td>
                        <td className="table-cell font-mono text-accent tnum">
                          {totalWeightPct}%
                        </td>
                        <td colSpan={3} className="table-cell text-right">
                          {totalWeightPct === 100 ? (
                            <span className="pill pill-good">✓ Balanced (100%)</span>
                          ) : (
                            <span className="pill pill-warn">Total is {totalWeightPct}% (expected 100%)</span>
                          )}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Policy Guidelines & Legal Wording for this Scheme */}
                <div className="bg-page p-4 border border-rule-soft rounded-card text-xs space-y-2">
                  <div className="text-2xs uppercase tracking-wide text-ink font-medium">
                    Governance Guidelines & Disbursal Rules:
                  </div>
                  {scheme.policy_guidelines ? (
                    <div className="whitespace-pre-line text-ink-muted leading-relaxed">
                      {scheme.policy_guidelines}
                    </div>
                  ) : (
                    <p className="text-ink-muted italic">
                      Standard company variable pay guidelines apply (20th to 19th cycle, Petpooja POS verification, attendance thresholds).
                    </p>
                  )}

                  {scheme.terms_and_conditions && (
                    <div className="pt-2 border-t border-rule-soft mt-2 text-ink italic">
                      <strong>Employee Sign-off Declaration:</strong> &ldquo;{scheme.terms_and_conditions}&rdquo;
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Master Sign-off Footer */}
        <div className="mt-12 pt-6 border-t border-rule-soft grid grid-cols-2 gap-10 text-center text-xs">
          <div>
            <div className="border-b border-ink/40 pb-10 mb-2"></div>
            <strong className="text-ink">Atelier Operations & HR Directorate</strong>
            <div className="text-2xs text-ink-muted">Policy Authority & Auditor</div>
          </div>
          <div>
            <div className="border-b border-ink/40 pb-10 mb-2"></div>
            <strong className="text-ink">Executive Management</strong>
            <div className="text-2xs text-ink-muted">Compensation Committee Approval</div>
          </div>
        </div>
      </div>

      {/* Global CSS for Print */}
      <style jsx global>{`
        @media print {
          nav, header, aside, .no-print {
            display: none !important;
          }
          body {
            background: #FFFDFA !important;
            color: #1A1613 !important;
            font-size: 11px !important;
          }
          @page {
            margin: 12mm 15mm 12mm 15mm;
            size: A4 portrait;
          }
        }
      `}</style>
    </div>
  );
}

export default function MasterVariablePayDocPage() {
  return (
    <Suspense fallback={<div className="py-24 text-center text-sm text-ink-muted">Loading Master Variable Pay Policy Document…</div>}>
      <MasterVariablePayDocContent />
    </Suspense>
  );
}
