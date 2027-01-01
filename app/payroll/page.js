'use client';
import { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { createClient } from '../../lib/supabaseClient';
import { parseHours, daysInPeriod, calculateEmployeePayroll } from '../../lib/payroll';
import { computeEmployeeVariablePayout } from '../../lib/variablePayCalculator';
import { EMPLOYED_STATUSES } from '../../lib/employmentStatus';
import { attachSalary, salaryText, EMPLOYEE_DIRECTORY_COLUMNS } from '../../lib/employeeSalary';

function getDefaultPayrollCycle() {
  const today = new Date();
  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth(); // 0-indexed
  const currentDate = today.getDate();

  let endYear = currentYear;
  let endMonth = currentMonth;

  if (currentDate < 20) {
    endMonth -= 1;
    if (endMonth < 0) {
      endMonth = 11;
      endYear -= 1;
    }
  }

  let startYear = endYear;
  let startMonth = endMonth - 1;
  if (startMonth < 0) {
    startMonth = 11;
    startYear -= 1;
  }

  const startStr = `${startYear}-${String(startMonth + 1).padStart(2, '0')}-20`;
  const endStr = `${endYear}-${String(endMonth + 1).padStart(2, '0')}-19`;
  return { start: startStr, end: endStr };
}

export default function PayrollPage() {
  const supabase = createClient();
  const defaultCycle = getDefaultPayrollCycle();

  // Mode: 'regular' | 'adhoc'
  const [payrollMode, setPayrollMode] = useState('regular');

  // Dates
  const [periodStart, setPeriodStart] = useState(defaultCycle.start);
  const [periodEnd, setPeriodEnd] = useState(defaultCycle.end);

  // Adhoc specific state
  const [allEmployeesList, setAllEmployeesList] = useState([]);
  const [selectedAdhocEmpId, setSelectedAdhocEmpId] = useState('');
  const [adhocReason, setAdhocReason] = useState('');
  const [adhocDaysWorked, setAdhocDaysWorked] = useState('');

  // Table state
  const [variablePercents, setVariablePercents] = useState({});
  const [rawRows, setRawRows] = useState([]);
  const [results, setResults] = useState([]);
  const [unmatchedCodes, setUnmatchedCodes] = useState([]);
  const [error, setError] = useState('');
  const [savedRun, setSavedRun] = useState(null);
  const [activeRunId, setActiveRunId] = useState(null);
  const [pastRuns, setPastRuns] = useState([]);
  const [saving, setSaving] = useState(false);
  const [loadingExisting, setLoadingExisting] = useState(false);

  // Variable Pay Schemes & Metric Modal
  const [schemes, setSchemes] = useState([]);
  const [showMetricModal, setShowMetricModal] = useState(false);
  const [selectedEmpForMetrics, setSelectedEmpForMetrics] = useState(null);
  const [selectedSchemeName, setSelectedSchemeName] = useState('');
  const [metricInputValues, setMetricInputValues] = useState({});

  useEffect(() => {
    loadPastRuns();
    loadEmployees();
    loadSchemes();
    if (payrollMode === 'regular') {
      checkAndLoadExistingRun(defaultCycle.start, defaultCycle.end);
    }
  }, []);

  async function loadSchemes() {
    const { data } = await supabase.from('variable_pay_schemes').select('*').eq('is_active', true).order('id', { ascending: true });
    if (data) setSchemes(data);
  }

  async function loadEmployees() {
    // **The salary is not a field of the employee's record.** It is read from
    // the table of its own, and only a super admin may read it — so the
    // payroll sheet is a super admin's page, and it says so when it is not.
    const { data } = await supabase.from('employees').select('employee_id, name, designation, department').in('status', EMPLOYED_STATUSES).is('deleted_at', null);
    if (data) {
      await attachSalary(supabase, data);
      setAllEmployeesList(data);
    }
  }

  async function loadPastRuns() {
    const { data, error } = await supabase
      .from('payroll_runs')
      .select('id, period, period_start, period_end, run_type, notes, generated_on, total_amount, status')
      .order('id', { ascending: false })
      .limit(15);
    if (!error && data) setPastRuns(data);
  }

  async function checkAndLoadExistingRun(start, end) {
    if (!start || !end) return;
    setLoadingExisting(true);
    const { data: runs, error } = await supabase
      .from('payroll_runs')
      .select('*')
      .eq('run_type', 'regular')
      .or(`period.eq.${start}_to_${end},and(period_start.eq.${start},period_end.eq.${end})`)
      .order('id', { ascending: false })
      .limit(1);

    if (!error && runs && runs.length > 0) {
      await loadRunById(runs[0].id);
    } else {
      setLoadingExisting(false);
    }
  }

  async function loadRunById(runId) {
    setLoadingExisting(true);
    setError('');

    const { data: run, error: runErr } = await supabase
      .from('payroll_runs')
      .select('*')
      .eq('id', runId)
      .single();

    if (runErr || !run) {
      setLoadingExisting(false);
      return;
    }

    if (run.period_start) setPeriodStart(run.period_start);
    if (run.period_end) setPeriodEnd(run.period_end);
    if (run.run_type) setPayrollMode(run.run_type);
    if (run.notes) setAdhocReason(run.notes);
    setActiveRunId(run.id);
    setSavedRun(run);

    const { data: items, error: itemsErr } = await supabase
      .from('payroll_line_items')
      .select('*')
      .eq('payroll_run_id', runId)
      .order('id', { ascending: true });

    if (!itemsErr && items) {
      const { data: emps } = await supabase.from('employees').select('employee_id, name, variable_pay_scheme');
      const empMap = {};
      const empSchemeMap = {};
      (emps || []).forEach(e => {
        empMap[e.employee_id] = e.name;
        empSchemeMap[e.employee_id] = e.variable_pay_scheme;
      });

      const loadedResults = items.map(item => ({
        id: item.id,
        employee_id: item.employee_id,
        name: empMap[item.employee_id] || item.employee_id,
        variable_pay_scheme: empSchemeMap[item.employee_id] || null,
        variable_breakdown: item.variable_breakdown || [],
        daysPresent: item.days_present ?? 0,
        daysAbsent: item.days_absent ?? 0,
        expectedHours: item.expected_hours ?? 0,
        totalHours: item.actual_hours ?? 0,
        effectiveDaysFromHours: item.effective_days ?? 0,
        offsPaid: item.offs_paid ?? 0,
        totalPaidDays: item.total_paid_days ?? item.days_present ?? 0,
        override: item.total_paid_days,
        perDaySalary: item.per_day_salary ?? 0,
        fixedSalary: item.fixed_pay ?? 0,
        fixedPay: item.fixed_pay ?? 0,
        variableTarget: item.variable_target ?? 0,
        variablePercent: item.variable_percent ?? 0,
        variablePay: item.variable_pay ?? 0,
        bonusPay: item.bonus_pay ?? 0,
        bonusDescription: item.bonus_description ?? '',
        deductionAmount: item.deduction_amount ?? 0,
        deductionReason: item.deduction_reason ?? '',
        priorPayoutsDeduction: item.prior_payouts_deduction ?? 0,
        priorPayoutsNotes: item.prior_payouts_notes ?? '',
        payslip_number: item.payslip_number ?? '',
        payment_status: item.payment_status ?? 'pending'
      }));

      setResults(loadedResults);
    }
    setLoadingExisting(false);
  }

  function handleFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    const reader = new FileReader();
    reader.onload = (evt) => {
      const wb = XLSX.read(evt.target.result, { type: 'binary' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      setRawRows(json);
    };
    reader.readAsBinaryString(file);
  }

  async function getNextPayslipSequence() {
    const { data: existingItems } = await supabase
      .from('payroll_line_items')
      .select('payslip_number')
      .not('payslip_number', 'is', null);

    let maxSeq = 0;
    (existingItems || []).forEach(item => {
      const match = String(item.payslip_number || '').match(/ATL-EMP-(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxSeq) maxSeq = num;
      }
    });

    return maxSeq + 1;
  }

  // 1. Regular Monthly Calculation (All active employees with automatic prior payout detection)
  async function runRegularCalculation() {
    setError('');
    setSavedRun(null);
    if (!periodStart || !periodEnd) { setError('Set the period start and end dates first.'); return; }
    if (rawRows.length === 0) { setError('Upload the Petpooja attendance file first.'); return; }

    const totalDays = daysInPeriod(periodStart, periodEnd);

    // Normalize Petpooja rows
    const inPeriod = rawRows.filter(r => {
      const raw = String(r['Date'] || '');
      const [d, m, y] = raw.split('-');
      if (!d || !m || !y) return false;
      const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
      return iso >= periodStart && iso <= periodEnd;
    });

    const byCode = {};
    inPeriod.forEach(r => {
      const code = String(r['Employee ID']);
      byCode[code] = byCode[code] || [];
      byCode[code].push({ status: r['Status'], hours: parseHours(String(r['Total Working Hours'])) });
    });

    const { data: employees } = await supabase.from('employees').select(EMPLOYEE_DIRECTORY_COLUMNS).in('status', EMPLOYED_STATUSES).is('deleted_at', null);
    // The salary is read from the table of its own — a super admin reads
    // every employee's, and nobody else reads another person's.
    await attachSalary(supabase, employees || []);

    // Fetch prior ad-hoc processed payouts for this period range to automatically deduct
    const { data: adhocRuns } = await supabase.from('payroll_runs').select('id, period_start, period_end, notes').eq('run_type', 'adhoc');
    const overlappingAdhocRunIds = (adhocRuns || []).filter(r => {
      const rStart = r.period_start;
      const rEnd = r.period_end;
      return rStart && rEnd && (rStart <= periodEnd && rEnd >= periodStart);
    }).map(r => r.id);

    const priorPayoutsMap = {};
    if (overlappingAdhocRunIds.length > 0) {
      const { data: adhocItems } = await supabase
        .from('payroll_line_items')
        .select('employee_id, total_pay, net_pay, salary_paid_date, bank_reference_number, payslip_number')
        .in('payroll_run_id', overlappingAdhocRunIds)
        .eq('payment_status', 'processed');

      (adhocItems || []).forEach(item => {
        const empId = item.employee_id;
        const amt = Number(item.total_pay || item.net_pay || 0);
        if (!priorPayoutsMap[empId]) priorPayoutsMap[empId] = { total: 0, notes: [] };
        priorPayoutsMap[empId].total += amt;
        priorPayoutsMap[empId].notes.push(`Adhoc paid ₹${amt.toLocaleString('en-IN')} on ${item.salary_paid_date || '—'} (Ref: ${item.bank_reference_number || item.payslip_number || '—'})`);
      });
    }

    let seqCounter = await getNextPayslipSequence();
    const matchedResults = [];
    const unmatched = [];

    for (const code of Object.keys(byCode)) {
      const emp = employees.find(e => e.employee_id === code);
      if (!emp) { unmatched.push(code); continue; }

      const { data: latestSalary } = await supabase.from('salary_history')
        .select('*').eq('employee_id', emp.employee_id).lte('effective_from', periodEnd)
        .order('effective_from', { ascending: false }).limit(1).maybeSingle();
      const fixedSalary = latestSalary?.fixed ?? emp.current_fixed_salary ?? 0;

      const calc = calculateEmployeePayroll({
        fixedSalary,
        standardHoursPerDay: emp.standard_hours_per_day || 10,
        totalDaysInPeriod: totalDays,
        attendanceRows: byCode[code]
      });

      const joinedDuringPeriod = emp.date_of_joining >= periodStart && emp.date_of_joining <= periodEnd;
      const variableTarget = latestSalary?.variable ?? emp.current_variable_salary ?? 0;
      const preassignedPayslipNumber = `ATL-EMP-${String(seqCounter++).padStart(5, '0')}`;

      const prior = priorPayoutsMap[emp.employee_id] || { total: 0, notes: [] };

      matchedResults.push({
        employee_id: emp.employee_id, name: emp.name, fixedSalary,
        ...calc, variablePay: Math.round((variablePercents[code] || 0) / 100 * variableTarget) || 0,
        variableTarget, variablePercent: variablePercents[code] || 0,
        variable_pay_scheme: emp.variable_pay_scheme || null,
        variable_breakdown: [],
        bonusPay: 0, bonusDescription: '',
        deductionAmount: 0, deductionReason: '',
        priorPayoutsDeduction: prior.total,
        priorPayoutsNotes: prior.notes.join('; '),
        payslip_number: preassignedPayslipNumber,
        override: null, joinedDuringPeriod
      });
    }

    setUnmatchedCodes(unmatched);
    setResults(matchedResults);
  }

  // 2. Ad-hoc Mid-term Calculation for a single selected employee
  async function runAdhocCalculation() {
    setError('');
    setSavedRun(null);
    if (!selectedAdhocEmpId) { setError('Select an employee for this ad-hoc payout.'); return; }
    if (!periodStart || !periodEnd) { setError('Set the ad-hoc period start and end dates.'); return; }

    const emp = allEmployeesList.find(e => e.employee_id === selectedAdhocEmpId);
    if (!emp) { setError('Employee not found.'); return; }

    const totalDaysInMonthCycle = 30; // standard base for daily rate or daysInPeriod
    const adhocDays = Number(adhocDaysWorked) > 0 ? Number(adhocDaysWorked) : daysInPeriod(periodStart, periodEnd);

    const { data: latestSalary } = await supabase.from('salary_history')
      .select('*').eq('employee_id', emp.employee_id).lte('effective_from', periodEnd)
      .order('effective_from', { ascending: false }).limit(1).maybeSingle();

    const fixedSalary = latestSalary?.fixed ?? emp.current_fixed_salary ?? 0;
    const perDaySalary = Math.round((fixedSalary / totalDaysInMonthCycle) * 100) / 100;
    const fixedPay = Math.round(perDaySalary * adhocDays);
    const variableTarget = latestSalary?.variable ?? emp.current_variable_salary ?? 0;

    let seqCounter = await getNextPayslipSequence();
    const preassignedPayslipNumber = `ATL-EMP-${String(seqCounter).padStart(5, '0')}`;

    setResults([{
      employee_id: emp.employee_id,
      name: emp.name,
      fixedSalary,
      daysPresent: adhocDays,
      daysAbsent: 0,
      expectedHours: adhocDays * 10,
      totalHours: adhocDays * 10,
      effectiveDaysFromHours: adhocDays,
      offsPaid: 0,
      totalPaidDays: adhocDays,
      override: adhocDays,
      perDaySalary,
      fixedPay,
      variableTarget,
      variablePercent: 0,
      variablePay: 0,
      bonusPay: 0,
      bonusDescription: '',
      deductionAmount: 0,
      deductionReason: '',
      priorPayoutsDeduction: 0,
      priorPayoutsNotes: '',
      payslip_number: preassignedPayslipNumber
    }]);
  }

  function updateVariablePay(employeeId, percentValue) {
    const pct = Number(percentValue) || 0;
    setVariablePercents({ ...variablePercents, [employeeId]: pct });
    setResults(results.map(r => r.employee_id === employeeId ? { ...r, variablePercent: pct, variablePay: Math.round((pct / 100) * (r.variableTarget || 0)) } : r));
  }

  function openMetricModal(r) {
    setSelectedEmpForMetrics(r);
    const assignedScheme = r.variable_pay_scheme || (schemes.length > 0 ? schemes[0].name : '');
    setSelectedSchemeName(assignedScheme);

    const initialInputs = {};
    if (r.variable_breakdown && r.variable_breakdown.length > 0) {
      r.variable_breakdown.forEach(b => {
        initialInputs[b.metric_id] = b.actual;
      });
    }
    setMetricInputValues(initialInputs);
    setShowMetricModal(true);
  }

  function handleMetricInputChange(metricId, value) {
    setMetricInputValues(prev => ({
      ...prev,
      [metricId]: value
    }));
  }

  const activeSchemeObj = schemes.find(s => s.name === selectedSchemeName) || schemes[0];

  const livePayoutCalc = useMemo(() => {
    if (!activeSchemeObj || !selectedEmpForMetrics) return null;
    return computeEmployeeVariablePayout(
      activeSchemeObj,
      metricInputValues,
      selectedEmpForMetrics.variableTarget || 0
    );
  }, [activeSchemeObj, metricInputValues, selectedEmpForMetrics]);

  function applyCalculatedVariable() {
    if (!selectedEmpForMetrics || !livePayoutCalc) return;
    const earnedPct = livePayoutCalc.totalEarnedPct;
    const payoutAmt = livePayoutCalc.totalPayoutAmount;

    setVariablePercents(prev => ({
      ...prev,
      [selectedEmpForMetrics.employee_id]: earnedPct
    }));

    setResults(prev => prev.map(row => {
      if (row.employee_id === selectedEmpForMetrics.employee_id) {
        return {
          ...row,
          variablePercent: earnedPct,
          variablePay: payoutAmt,
          variable_breakdown: livePayoutCalc.breakdown,
          variable_pay_scheme: selectedSchemeName
        };
      }
      return row;
    }));

    setShowMetricModal(false);
  }

  function updateBonusPay(employeeId, value) {
    setResults(results.map(r => r.employee_id === employeeId ? { ...r, bonusPay: Number(value) || 0 } : r));
  }

  function updateBonusDescription(employeeId, value) {
    setResults(results.map(r => r.employee_id === employeeId ? { ...r, bonusDescription: value } : r));
  }

  function updateDeductionAmount(employeeId, value) {
    setResults(results.map(r => r.employee_id === employeeId ? { ...r, deductionAmount: Number(value) || 0 } : r));
  }

  function updateDeductionReason(employeeId, value) {
    setResults(results.map(r => r.employee_id === employeeId ? { ...r, deductionReason: value } : r));
  }

  function updatePriorPayouts(employeeId, value) {
    setResults(results.map(r => r.employee_id === employeeId ? { ...r, priorPayoutsDeduction: Number(value) || 0 } : r));
  }

  function overrideTotalPaidDays(employeeId, value, totalDays) {
    setResults(results.map(r => {
      if (r.employee_id !== employeeId) return r;
      const days = value === '' ? null : Number(value);
      const fixedPay = days === null ? r.fixedPay : Math.round(r.perDaySalary * days);
      return { ...r, override: days, fixedPay };
    }));
  }

  async function savePayrollRun() {
    setError('');
    setSaving(true);
    const period = `${periodStart}_to_${periodEnd}`;

    const grandTotal = results.reduce((sum, r) => {
      const varAmt = Math.round((r.variablePercent || 0) / 100 * (r.variableTarget || 0));
      return sum + (r.fixedPay + varAmt + (r.bonusPay || 0) - (r.deductionAmount || 0) - (r.priorPayoutsDeduction || 0));
    }, 0);

    let runId = activeRunId;

    if (!runId) {
      const { data: newRun, error: runError } = await supabase.from('payroll_runs').insert([{
        period,
        period_start: periodStart,
        period_end: periodEnd,
        run_type: payrollMode,
        notes: payrollMode === 'adhoc' ? (adhocReason || 'Mid-term ad-hoc payout') : null,
        status: 'finalized',
        total_amount: grandTotal,
        imported_attendance: rawRows.length > 0 ? rawRows : null,
        calculation_logic_version: 'v1-confirmed-formula'
      }]).select().single();

      if (runError) { setError(runError.message); setSaving(false); return; }
      runId = newRun.id;
      setActiveRunId(runId);
      setSavedRun(newRun);
    } else {
      const { data: updatedRun, error: runError } = await supabase.from('payroll_runs').update({
        period,
        period_start: periodStart,
        period_end: periodEnd,
        run_type: payrollMode,
        notes: payrollMode === 'adhoc' ? adhocReason : null,
        total_amount: grandTotal,
        status: 'finalized'
      }).eq('id', runId).select().single();

      if (runError) { setError(runError.message); setSaving(false); return; }
      setSavedRun(updatedRun);
    }

    for (const r of results) {
      const varAmt = Math.round((r.variablePercent || 0) / 100 * (r.variableTarget || 0));
      const totalPay = r.fixedPay + varAmt + (r.bonusPay || 0) - (r.deductionAmount || 0) - (r.priorPayoutsDeduction || 0);

      const rowData = {
        payroll_run_id: runId,
        employee_id: r.employee_id,
        days_present: r.daysPresent,
        days_absent: r.daysAbsent,
        expected_hours: r.expectedHours,
        actual_hours: r.totalHours,
        effective_days: r.effectiveDaysFromHours,
        offs_paid: r.offsPaid,
        total_paid_days: r.override ?? r.totalPaidDays,
        per_day_salary: r.perDaySalary,
        fixed_pay: r.fixedPay,
        variable_target: r.variableTarget,
        variable_percent: r.variablePercent || 0,
        variable_pay: varAmt,
        variable_breakdown: r.variable_breakdown || [],
        bonus_pay: r.bonusPay || 0,
        bonus_description: r.bonusDescription || null,
        deduction_amount: r.deductionAmount || 0,
        deduction_reason: r.deductionReason || null,
        prior_payouts_deduction: r.priorPayoutsDeduction || 0,
        prior_payouts_notes: r.priorPayoutsNotes || null,
        gross_pay: totalPay,
        deductions: (r.fixedSalary - r.fixedPay) + (r.deductionAmount || 0) + (r.priorPayoutsDeduction || 0),
        net_pay: totalPay,
        total_pay: totalPay,
        payslip_number: r.payslip_number
      };

      if (r.id) {
        await supabase.from('payroll_line_items').update(rowData).eq('id', r.id);
      } else {
        // Prevent duplicate insertion by checking if a line item already exists for this employee in this run
        const { data: existing } = await supabase
          .from('payroll_line_items')
          .select('id, payment_status, salary_paid_date, bank_reference_number, payslip_number')
          .eq('payroll_run_id', runId)
          .eq('employee_id', r.employee_id)
          .maybeSingle();

        if (existing) {
          r.id = existing.id;
          await supabase.from('payroll_line_items').update({
            ...rowData,
            payment_status: existing.payment_status || 'pending',
            salary_paid_date: existing.salary_paid_date || null,
            bank_reference_number: existing.bank_reference_number || null,
            payslip_number: existing.payslip_number || r.payslip_number
          }).eq('id', existing.id);
        } else {
          const { data: inserted } = await supabase.from('payroll_line_items').insert([{ ...rowData, payment_status: 'pending' }]).select().single();
          if (inserted) r.id = inserted.id;
        }
      }
    }

    setSaving(false);
    loadPastRuns();
  }

  async function deletePayrollRun(run) {
    const isAdhoc = run.run_type === 'adhoc';
    const periodLabel = run.period_start && run.period_end ? `${run.period_start} to ${run.period_end}` : run.period;
    const confirmMsg = `Are you sure you want to delete ${isAdhoc ? 'Ad-hoc Payout' : 'Payroll Run'} #${run.id} (${periodLabel})?\n\nThis will permanently delete this run and all employee line items for this run.`;
    if (!window.confirm(confirmMsg)) return;

    setError('');
    const { error: delErr } = await supabase.from('payroll_runs').delete().eq('id', run.id);
    if (delErr) {
      setError(`Failed to delete payroll run: ${delErr.message}`);
      return;
    }

    const user = (await supabase.auth.getUser()).data.user?.email || 'admin';
    await supabase.from('audit_log').insert([{
      actor: user,
      action: 'deleted payroll run',
      record_affected: `Payroll Run #${run.id} (${periodLabel}, ${run.run_type || 'regular'}, ₹${run.total_amount || 0})`
    }]);

    if (activeRunId === run.id) {
      setActiveRunId(null);
      setSavedRun(null);
      setResults([]);
    }

    loadPastRuns();
  }

  const grandTotal = results.reduce((sum, r) => {
    const varAmt = Math.round((r.variablePercent || 0) / 100 * (r.variableTarget || 0));
    return sum + (r.fixedPay + varAmt + (r.bonusPay || 0) - (r.deductionAmount || 0) - (r.priorPayoutsDeduction || 0));
  }, 0);

  /* The working of the total, so the figure above it can be read without
     opening the sheet. Same arithmetic as the total, kept in one place. */
  const totalParts = results.reduce((acc, r) => {
    const varAmt = Math.round((r.variablePercent || 0) / 100 * (r.variableTarget || 0));
    acc.fixed += r.fixedPay;
    acc.variable += varAmt;
    acc.bonus += r.bonusPay || 0;
    acc.deduction += r.deductionAmount || 0;
    acc.prior += r.priorPayoutsDeduction || 0;
    return acc;
  }, { fixed: 0, variable: 0, bonus: 0, deduction: 0, prior: 0 });

  return (
    <div>
      <div className="page-head">
        <div className="min-w-0 flex-1">
          <h1 className="page-title">Payroll Calculation &amp; Adjustments</h1>
          <p className="page-purpose">Process standard monthly payroll or ad-hoc mid-term payouts (with automatic prior payout deductions)</p>
        </div>
        <a href="/payroll/processing" className="btn-primary shrink-0">
          Go to Salary Processing →
        </a>
      </div>

      {error && (
        <div className="panel rounded-card border-bad bg-bad-wash px-4 py-3 mb-4 text-sm text-bad">
          {error}
        </div>
      )}

      {/* Mode Tabs */}
      <div className="flex flex-wrap gap-2 mb-4">
        <button
          onClick={() => { setPayrollMode('regular'); setResults([]); setActiveRunId(null); setSavedRun(null); checkAndLoadExistingRun(defaultCycle.start, defaultCycle.end); }}
          className={`btn ${payrollMode === 'regular' ? 'btn-primary' : 'btn-secondary'}`}
        >
          Standard Monthly Payroll (Full Team)
        </button>
        <button
          onClick={() => { setPayrollMode('adhoc'); setResults([]); setActiveRunId(null); setSavedRun(null); }}
          className={`btn ${payrollMode === 'adhoc' ? 'btn-primary' : 'btn-secondary'}`}
        >
          Ad-hoc / Mid-term Payout (Single Employee)
        </button>
      </div>

      {/* Control Box */}
      <div className="panel panel-body mb-6">
        {payrollMode === 'regular' ? (
          /* Regular Mode Controls */
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
            <label className="block">
              <span className="field-label">Period start (Auto-prefilled: 20th)</span>
              <input
                type="date"
                value={periodStart}
                onChange={e => { setPeriodStart(e.target.value); checkAndLoadExistingRun(e.target.value, periodEnd); }}
                className="field"
              />
            </label>
            <label className="block">
              <span className="field-label">Period end (Auto-prefilled: 19th)</span>
              <input
                type="date"
                value={periodEnd}
                onChange={e => { setPeriodEnd(e.target.value); checkAndLoadExistingRun(periodStart, e.target.value); }}
                className="field"
              />
            </label>
            <label className="block">
              <span className="field-label">Petpooja attendance file</span>
              <input type="file" accept=".csv,.xlsx,.xls" onChange={handleFile} className="field" />
            </label>
            <div className="flex items-end">
              <button
                onClick={runRegularCalculation}
                className="btn-primary"
              >
                {results.length > 0 ? 'Re-Calculate' : 'Calculate from File'}
              </button>
            </div>
          </div>
        ) : (
          /* Ad-hoc Mode Controls */
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-end">
            <label className="block">
              <span className="field-label">Select Employee for Mid-term Payout</span>
              <select
                value={selectedAdhocEmpId}
                onChange={e => setSelectedAdhocEmpId(e.target.value)}
                className="field"
              >
                <option value="">-- Choose Employee --</option>
                {allEmployeesList.map(e => (
                  <option key={e.employee_id} value={e.employee_id}>
                    {e.name} (ID: {e.employee_id} • {salaryText(e.current_fixed_salary)})
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="field-label">From Date</span>
              <input
                type="date"
                value={periodStart}
                onChange={e => setPeriodStart(e.target.value)}
                className="field"
              />
            </label>

            <label className="block">
              <span className="field-label">To Date</span>
              <input
                type="date"
                value={periodEnd}
                onChange={e => setPeriodEnd(e.target.value)}
                className="field"
              />
            </label>

            <label className="block">
              <span className="field-label">Days to Pay</span>
              <input
                type="number"
                placeholder="Auto-calculated"
                value={adhocDaysWorked}
                onChange={e => setAdhocDaysWorked(e.target.value)}
                className="field"
              />
            </label>

            <label className="block lg:col-span-2">
              <span className="field-label">Ad-hoc Payout Reason / Note</span>
              <input
                type="text"
                placeholder="e.g. Emergency medical advance / mid-term travel"
                value={adhocReason}
                onChange={e => setAdhocReason(e.target.value)}
                className="field"
              />
            </label>

            <div className="flex items-end">
              <button
                onClick={runAdhocCalculation}
                className="btn-primary"
              >
                Calculate Ad-hoc Pay
              </button>
            </div>
          </div>
        )}

        {activeRunId && (
          <div className="mt-4 pt-4 border-t border-rule-soft flex flex-wrap items-center justify-between gap-3">
            <span className="pill pill-good">
              Loaded {payrollMode === 'adhoc' ? 'Ad-hoc' : 'Monthly'} Payroll Run #{activeRunId}
            </span>
            <span className="text-xs text-ink-muted">
              You can adjust numbers below and save anytime before payment processing.
            </span>
            <button
              onClick={() => { setActiveRunId(null); setResults([]); }}
              className="btn-quiet text-xs"
            >
              Clear &amp; Start Fresh
            </button>
          </div>
        )}
      </div>

      {unmatchedCodes.length > 0 && (
        <div className="panel rounded-card border-warn bg-warn-wash px-4 py-3 mb-4 text-sm text-warn">
          <strong>Unmatched Petpooja employee codes:</strong> {unmatchedCodes.join(', ')}
        </div>
      )}

      {/* Summary Table */}
      {loadingExisting ? (
        <div className="panel rounded-card p-12 text-center text-sm text-ink-muted">
          Checking for saved payroll data...
        </div>
      ) : results.length > 0 ? (
        <div className="panel rounded-card p-6 mb-6">
          <div className="flex flex-wrap items-end justify-between gap-4 mb-4">
            <h2 className="panel-title">
              {payrollMode === 'adhoc' ? 'Ad-hoc Payout Breakdown' : `Monthly Payroll Summary (${results.length} Employees)`}
            </h2>
            <div className="figure-tile w-64 shrink-0 text-right">
              <div className="figure">₹{grandTotal.toLocaleString('en-IN')}</div>
              <div className="figure-label">Final Net Payout</div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[96rem] text-sm">
              <thead>
                <tr className="bg-page">
                  <th className="table-head sticky left-0 bg-page z-20 min-w-[10rem]">Name</th>
                  <th className="table-head text-right">Pres</th>
                  <th className="table-head text-right">Abs</th>
                  <th className="table-head text-right">Exp. hrs</th>
                  <th className="table-head text-right">Act. hrs</th>
                  <th className="table-head text-right">Eff. days</th>
                  <th className="table-head text-right">Offs</th>
                  <th className="table-head text-right">Paid days</th>
                  <th className="table-head text-right">Per-day ₹</th>
                  <th className="table-head text-right">Fixed ₹</th>
                  <th className="table-head text-right">Var %</th>
                  <th className="table-head text-right">Var ₹</th>
                  <th className="table-head text-right">Bonus ₹</th>
                  <th className="table-head">Bonus desc</th>
                  <th className="table-head text-right">Deduction ₹</th>
                  <th className="table-head">Deduction reason</th>
                  {payrollMode === 'regular' && <th className="table-head text-right">Less: Prior Ad-hoc Payouts ₹</th>}
                  <th className="table-head text-right sticky right-0 bg-page z-20 min-w-[8rem]">Final Net Pay</th>
                </tr>
              </thead>
              <tbody>
                {results.map(r => {
                  const varAmount = Math.round((r.variablePercent || 0) / 100 * (r.variableTarget || 0));
                  const rowTotal = r.fixedPay + varAmount + (r.bonusPay || 0) - (r.deductionAmount || 0) - (r.priorPayoutsDeduction || 0);

                  return (
                    <tr key={r.employee_id} className={r.joinedDuringPeriod ? 'bg-warn-wash' : ''}>
                      <td className={`table-cell sticky left-0 z-10 min-w-[10rem] ${r.joinedDuringPeriod ? 'bg-warn-wash' : 'bg-surface'}`}>
                        <span className="font-medium">{r.name}</span>
                        {r.joinedDuringPeriod && <span className="block text-2xs text-warn mt-0.5">Mid-period joinee</span>}
                        {r.priorPayoutsDeduction > 0 && (
                          <span className="block text-2xs text-bad mt-0.5">
                            Deducted ₹{r.priorPayoutsDeduction.toLocaleString('en-IN')} prior payout
                          </span>
                        )}
                      </td>
                      <td className="table-cell text-right">{r.daysPresent}</td>
                      <td className="table-cell text-right">{r.daysAbsent}</td>
                      <td className="table-cell text-right">{r.expectedHours}</td>
                      <td className="table-cell text-right">{r.totalHours}</td>
                      <td className="table-cell text-right">{r.effectiveDaysFromHours}</td>
                      <td className="table-cell text-right">{r.offsPaid}</td>
                      <td className="table-cell text-right">
                        <input type="number" className="field w-14 px-2 py-1 text-xs text-right" value={r.override ?? r.totalPaidDays}
                          onChange={e => overrideTotalPaidDays(r.employee_id, e.target.value)} />
                      </td>
                      <td className="table-cell text-right">₹{r.perDaySalary}</td>
                      <td className="table-cell text-right">₹{r.fixedPay}</td>
                      <td className="table-cell text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <input type="number" className="field w-14 px-2 py-1 text-xs text-right" value={r.variablePercent || 0}
                            onChange={e => updateVariablePay(r.employee_id, Number(e.target.value))} />
                          <span className="text-xs text-ink-muted">%</span>
                          <button
                            type="button"
                            onClick={() => openMetricModal(r)}
                            title="Calculate Variable Pay using Role Metrics"
                            className="btn-secondary px-2 py-1 text-xs"
                          >
                            Calculate
                          </button>
                        </div>
                      </td>
                      <td className="table-cell text-right">
                        <span className="font-medium">₹{varAmount.toLocaleString('en-IN')}</span>
                        {r.variable_breakdown && r.variable_breakdown.length > 0 && (
                          <span
                            className="block text-2xs text-good underline cursor-pointer"
                            onClick={() => openMetricModal(r)}
                          >
                            ({r.variable_breakdown.length} criteria applied)
                          </span>
                        )}
                      </td>
                      <td className="table-cell text-right">
                        <input type="number" className="field w-20 px-2 py-1 text-xs text-right" value={r.bonusPay || 0}
                          onChange={e => updateBonusPay(r.employee_id, e.target.value)} />
                      </td>
                      <td className="table-cell">
                        <input type="text" className="field w-32 px-2 py-1 text-xs" value={r.bonusDescription || ''}
                          onChange={e => updateBonusDescription(r.employee_id, e.target.value)} placeholder="e.g. Festival" />
                      </td>
                      <td className="table-cell text-right">
                        <input type="number" className="field w-20 px-2 py-1 text-xs text-right" value={r.deductionAmount || 0}
                          onChange={e => updateDeductionAmount(r.employee_id, e.target.value)} />
                      </td>
                      <td className="table-cell">
                        <input type="text" className="field w-32 px-2 py-1 text-xs" value={r.deductionReason || ''}
                          onChange={e => updateDeductionReason(r.employee_id, e.target.value)} placeholder="e.g. Breakage" />
                      </td>

                      {/* Prior Ad-hoc Payouts Deduction column */}
                      {payrollMode === 'regular' && (
                        <td className="table-cell text-right">
                          <input
                            type="number"
                            className="field w-20 px-2 py-1 text-xs text-right text-bad font-medium"
                            value={r.priorPayoutsDeduction || 0}
                            onChange={e => updatePriorPayouts(r.employee_id, e.target.value)}
                            title={r.priorPayoutsNotes || 'Prior ad-hoc payouts auto-deducted'}
                          />
                        </td>
                      )}

                      <td className={`table-cell text-right font-medium text-good sticky right-0 z-10 min-w-[8rem] ${r.joinedDuringPeriod ? 'bg-warn-wash' : 'bg-surface'}`}>
                        ₹{rowTotal.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-page border-t border-rule">
                  <td className="table-cell font-medium border-b-0 sticky left-0 bg-page z-20 whitespace-nowrap">
                    SUM TOTAL PAYABLE
                  </td>
                  <td className="table-cell border-b-0" colSpan={payrollMode === 'regular' ? 16 : 15} />
                  <td className="table-cell text-right font-medium text-good border-b-0 sticky right-0 bg-page z-20 whitespace-nowrap">
                    ₹{grandTotal.toLocaleString('en-IN')}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* The total, and where it came from. A figure on this page is never
              shown without its working — otherwise the owner has to open the
              sheet to find out what the number is made of. */}
          <div className="mt-4 pt-4 border-t border-rule-soft text-xs text-ink-muted space-y-1.5">
            <p>
              <span className="text-ink">Fixed ₹{totalParts.fixed.toLocaleString('en-IN')}</span>
              {' + '}<span className="text-ink">Variable ₹{totalParts.variable.toLocaleString('en-IN')}</span>
              {totalParts.bonus > 0 && <> {' + '}<span className="text-ink">Bonus ₹{totalParts.bonus.toLocaleString('en-IN')}</span></>}
              {totalParts.deduction > 0 && <> {' − '}<span className="text-ink">Deductions ₹{totalParts.deduction.toLocaleString('en-IN')}</span></>}
              {totalParts.prior > 0 && <> {' − '}<span className="text-ink">Prior payouts ₹{totalParts.prior.toLocaleString('en-IN')}</span></>}
              {' = '}<span className="font-medium text-ink">₹{grandTotal.toLocaleString('en-IN')}</span>
              {' across '}{results.length} {results.length === 1 ? 'employee' : 'employees'}
            </p>
            <p>
              The sheet scrolls sideways for hours, days, bonus and deductions. Name and Final Net Pay stay in view.
            </p>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              onClick={savePayrollRun}
              disabled={saving}
              className="btn-primary"
            >
              {saving ? 'Saving...' : activeRunId ? 'Save Updates to Payroll Run' : `Save & Finalize ${payrollMode === 'adhoc' ? 'Ad-hoc' : 'Monthly'} Payroll`}
            </button>
            <span className="text-xs text-ink-muted">
              {payrollMode === 'adhoc' ? 'Finalizes this mid-term payment and generates a dedicated payslip number.' : 'Saves calculations and locks prior payout deductions.'}
            </span>
          </div>

          {savedRun && (
            <div className="mt-4 rounded-card border border-good bg-good-wash px-4 py-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-good">
                  {savedRun.run_type === 'adhoc' ? 'Ad-hoc Payout' : 'Payroll Run'} #{savedRun.id} Saved Successfully
                </p>
                <p className="mt-1 text-xs text-good">
                  Period: {savedRun.period} • Total: ₹{(savedRun.total_amount || grandTotal).toLocaleString('en-IN')} • Ready for bank transfer.
                </p>
              </div>
              <a
                href={`/payroll/processing?runId=${savedRun.id}`}
                className="btn-secondary"
              >
                Proceed to Payment Processing →
              </a>
            </div>
          )}
        </div>
      ) : null}

      {/* Past Runs Table */}
      {pastRuns.length > 0 && (
        <div className="panel rounded-card p-6 mt-8">
          <h2 className="panel-title mb-4">Past Payroll &amp; Ad-hoc Runs</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-sm">
              <thead>
                <tr className="bg-page">
                  <th className="table-head">Run ID</th>
                  <th className="table-head">Type</th>
                  <th className="table-head">Period</th>
                  <th className="table-head">Notes / Reason</th>
                  <th className="table-head">Saved Date</th>
                  <th className="table-head text-right">Total Amount</th>
                  <th className="table-head">Status</th>
                  <th className="table-head text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pastRuns.map(run => (
                  <tr key={run.id}>
                    <td className="table-cell font-medium">#{run.id}</td>
                    <td className="table-cell">
                      <span className="pill pill-quiet">
                        {run.run_type === 'adhoc' ? 'Ad-hoc' : 'Monthly'}
                      </span>
                    </td>
                    <td className="table-cell whitespace-nowrap">
                      {run.period_start && run.period_end ? `${run.period_start} to ${run.period_end}` : run.period}
                    </td>
                    <td className="table-cell text-xs text-ink-muted">{run.notes || '—'}</td>
                    <td className="table-cell whitespace-nowrap">
                      {run.generated_on ? new Date(run.generated_on).toLocaleDateString() : '—'}
                    </td>
                    <td className="table-cell text-right font-medium text-good">₹{(run.total_amount || 0).toLocaleString('en-IN')}</td>
                    <td className="table-cell">
                      <span className="pill pill-quiet">{run.status || 'finalized'}</span>
                    </td>
                    <td className="table-cell">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => loadRunById(run.id)}
                          className="btn-quiet px-2 py-1 text-xs"
                        >
                          Edit
                        </button>
                        <a
                          href={`/payroll/processing?runId=${run.id}`}
                          className="btn-quiet px-2 py-1 text-xs"
                        >
                          Pay →
                        </a>
                        <button
                          onClick={() => deletePayrollRun(run)}
                          className="btn-quiet px-2 py-1 text-xs text-bad"
                          title="Delete this payroll run"
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Variable Pay Attainment Calculator Modal */}
      {showMetricModal && selectedEmpForMetrics && activeSchemeObj && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="panel rounded-card shadow-float p-6 max-w-3xl w-full max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-start mb-4 border-b border-rule-soft pb-4">
              <div>
                <h2 className="panel-title mb-1">
                  Variable Pay Calculator — {selectedEmpForMetrics.name}
                </h2>
                <div className="text-xs text-ink-muted">
                  Monthly Target Pool: <span className="text-good font-medium">₹{Number(selectedEmpForMetrics.variableTarget || 0).toLocaleString('en-IN')}</span> • Employee ID: <code>{selectedEmpForMetrics.employee_id}</code>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMetricModal(false)}
                className="btn-quiet text-lg px-2 py-1"
              >
                ✕
              </button>
            </div>

            {/* Scheme Selector */}
            <div className="rounded-card border border-rule bg-page px-4 py-3 mb-4 flex items-center justify-between flex-wrap gap-3">
              <span className="text-xs font-medium text-ink-muted">
                Applied Variable Scheme:
              </span>
              <select
                value={selectedSchemeName}
                onChange={e => setSelectedSchemeName(e.target.value)}
                className="field w-auto"
              >
                {schemes.map(s => (
                  <option key={s.name} value={s.name}>{s.display_name} ({s.department || 'All'})</option>
                ))}
              </select>
            </div>

            {/* Metrics Form Table */}
            <div className="flex flex-col gap-3 mb-6">
              {(activeSchemeObj.metrics || []).map((metric) => {
                const inputVal = metricInputValues[metric.id] ?? '';
                const breakdownItem = (livePayoutCalc?.breakdown || []).find(b => b.metric_id === metric.id);
                const isProportional = metric.type === 'proportional';

                return (
                  <div
                    key={metric.id}
                    className={`grid grid-cols-1 md:grid-cols-4 gap-4 items-center rounded-card border border-rule px-4 py-3 ${breakdownItem?.earnedWeightFraction > 0 ? 'bg-good-wash' : 'bg-surface'}`}
                  >
                    <div>
                      <div className="text-sm font-medium text-ink">
                        {metric.name}
                      </div>
                      <div className="text-2xs text-ink-muted mt-1">
                        Weight: <span className="font-medium">{Math.round(Number(metric.weight || 0) * 100)}%</span> • Target: {metric.target}{metric.unit || ''}
                        {isProportional && metric.floor !== null && ` • Floor: ${metric.floor}`}
                        {isProportional && metric.ceiling !== null && ` • Ceiling: ${metric.ceiling}`}
                      </div>
                      {metric.comments && (
                        <div className="text-2xs text-ink-muted italic mt-1">
                          {metric.comments}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-2xs uppercase tracking-wide text-ink-muted mb-1.5">
                        Actual Achieved ({metric.unit || 'units'})
                      </label>
                      <input
                        type="number"
                        step="any"
                        placeholder={`Target: ${metric.target}`}
                        value={inputVal}
                        onChange={e => handleMetricInputChange(metric.id, e.target.value === '' ? '' : Number(e.target.value))}
                        className="field text-sm"
                      />
                    </div>

                    <div className="text-center">
                      <div className="text-2xs uppercase tracking-wide text-ink-muted">Attainment</div>
                      <div className={`text-sm font-medium mt-1 ${(breakdownItem?.attainmentRate || 0) >= 1 ? 'text-good' : (breakdownItem?.attainmentRate || 0) > 0 ? 'text-warn' : 'text-bad'}`}>
                        {breakdownItem?.attainmentPct || 0}%
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-2xs uppercase tracking-wide text-ink-muted">Earned Payout</div>
                      <div className={`text-sm font-medium mt-1 ${(breakdownItem?.payoutAmount || 0) > 0 ? 'text-good' : 'text-ink-muted'}`}>
                        ₹{Number(breakdownItem?.payoutAmount || 0).toLocaleString('en-IN')}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Live Totals Card */}
            {livePayoutCalc && (
              <div className="rounded-card border border-good bg-good-wash px-4 py-3 flex justify-between items-center mb-6">
                <div>
                  <div className="text-2xs font-medium uppercase tracking-wide text-good">
                    Calculated Attainment &amp; Payout
                  </div>
                  <div className="text-xs text-good mt-1">
                    Overall Attainment: <span className="font-medium">{livePayoutCalc.totalEarnedPct}%</span> of ₹{Number(selectedEmpForMetrics.variableTarget || 0).toLocaleString('en-IN')} pool
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xl font-medium text-good">
                    ₹{livePayoutCalc.totalPayoutAmount.toLocaleString('en-IN')}
                  </div>
                </div>
              </div>
            )}

            {/* Modal Actions */}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowMetricModal(false)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={applyCalculatedVariable}
                className="btn-primary"
              >
                Apply {livePayoutCalc?.totalEarnedPct || 0}% (₹{livePayoutCalc?.totalPayoutAmount.toLocaleString('en-IN') || 0}) to Payroll
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
