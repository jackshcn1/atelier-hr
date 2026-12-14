'use client';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { createClient } from '../../../../lib/supabaseClient';
import { computeSalarySplit } from '../../../../lib/salarySplit';
import { attachSalary, salaryText, saveSalary, EMPLOYEE_DIRECTORY_COLUMNS } from '../../../../lib/employeeSalary';

const RATING_LABELS = {
  5: 'Outstanding',
  4: 'Exceeds expectations',
  3: 'Meets expectations',
  2: 'Needs improvement',
  1: 'Unsatisfactory',
};

/** The tone each rating wears on the screen. */
const RATING_COLOURS = {
  5: 'pill-good',
  4: 'pill-good',
  3: 'pill-warn',
  2: 'pill-warn',
  1: 'pill-bad',
};

const EMPTY_FORM = {
  appraisal_date: new Date().toISOString().slice(0, 10),
  period_covered: '',
  rating: 3,
  new_designation: '',
  remarks: '',
  next_review_date: '',
  apply_salary_change: false,
  new_fixed: '',
  new_variable: '',
  salary_reason: 'Performance appraisal',
};

export default function EmployeeAppraisalPage() {
  const { id } = useParams();
  const router = useRouter();
  const supabase = createClient();

  const [employee, setEmployee] = useState(null);
  const [appraisals, setAppraisals] = useState([]);
  const [designations, setDesignations] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load() {
    setLoading(true);
    const [{ data: emp }, { data: list }, { data: desig }] = await Promise.all([
      supabase.from('employees').select(EMPLOYEE_DIRECTORY_COLUMNS).eq('employee_id', id).maybeSingle(),
      supabase.from('employee_appraisals').select('*').eq('employee_id', id).order('appraisal_date', { ascending: false }),
      supabase.from('designations').select('name').order('name'),
    ]);
    // The salary is put on afterwards, and only where the reader may see it.
    if (emp) await attachSalary(supabase, [emp]);
    setEmployee(emp || null);
    setAppraisals(list || []);
    setDesignations((desig || []).map(d => d.name));
    setLoading(false);
  }

  useEffect(() => { load(); }, [id]);

  async function saveAppraisal(e) {
    e.preventDefault();
    setError(''); setMessage('');
    setSaving(true);

    try {
      const { data: { user } } = await supabase.auth.getUser();

      // An appraisal may carry a salary change with it. Write the salary row
      // first so the appraisal can reference it, reusing the same split logic
      // as the manual salary-change form.
      let salaryChangeId = null;
      if (form.apply_salary_change && form.new_fixed) {
        const { data: settings } = await supabase.from('payroll_settings').select('*').eq('id', 1).single();
        const split = computeSalarySplit(Number(form.new_fixed), settings);

        const { data: salRow, error: salErr } = await supabase.from('salary_history').insert([{
          employee_id: id,
          fixed: Number(form.new_fixed),
          variable: Number(form.new_variable || 0),
          ...split,
          effective_from: form.appraisal_date,
          changed_by: user?.email || 'unknown',
          reason: form.salary_reason || 'Performance appraisal',
        }]).select().single();

        if (salErr) throw salErr;
        salaryChangeId = salRow.id;

        const prevFixed = Number(employee?.current_fixed_salary || 0);
        const prevVariable = Number(employee?.current_variable_salary || 0);

        // **The salary is written to its own table**, which is where it is
        // read from now on too.
        await saveSalary(supabase, id, {
          fixed: Number(form.new_fixed),
          variable: Number(form.new_variable || 0),
        });

        await supabase.from('audit_log').insert([{
          actor: user?.email || 'unknown',
          action: 'changed salary (appraisal)',
          record_affected: `${id} (${employee?.name || ''}) — fixed ₹${prevFixed.toLocaleString('en-IN')} → ₹${Number(form.new_fixed).toLocaleString('en-IN')}, ` +
            `variable ₹${prevVariable.toLocaleString('en-IN')} → ₹${Number(form.new_variable || 0).toLocaleString('en-IN')} — effective ${form.appraisal_date}`,
        }]);
      }

      const { error: appErr } = await supabase.from('employee_appraisals').insert([{
        employee_id: id,
        appraisal_date: form.appraisal_date,
        period_covered: form.period_covered || null,
        rating: Number(form.rating),
        rating_label: RATING_LABELS[form.rating] || null,
        previous_designation: employee?.designation || null,
        new_designation: form.new_designation || null,
        salary_change_id: salaryChangeId,
        salary_change_applied: !!salaryChangeId,
        reviewer: user?.email || 'unknown',
        remarks: form.remarks || null,
        next_review_date: form.next_review_date || null,
      }]);

      if (appErr) throw appErr;

      // A designation change is part of the same event.
      if (form.new_designation && form.new_designation !== employee?.designation) {
        await supabase.from('employees').update({ designation: form.new_designation }).eq('employee_id', id);
      }

      setMessage('Appraisal recorded.');
      setForm({ ...EMPTY_FORM, appraisal_date: new Date().toISOString().slice(0, 10) });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function deleteAppraisal(appraisalId) {
    if (!window.confirm('Delete this appraisal? Any salary change it made will stay in salary history.')) return;
    const { error: delErr } = await supabase.from('employee_appraisals').delete().eq('id', appraisalId);
    if (delErr) { setError(delErr.message); return; }
    await load();
  }

  if (loading) return <div className="py-12 text-center text-sm text-ink-muted">Loading appraisals…</div>;
  if (!employee) return <div className="py-12 text-center text-sm text-ink-muted">Employee not found.</div>;

  const rated = appraisals.filter(a => a.rating);
  const avgRating = rated.length > 0
    ? Math.round((rated.reduce((s, a) => s + Number(a.rating), 0) / rated.length) * 10) / 10
    : null;
  const latest = appraisals[0] || null;

  return (
    <div className="pb-16">
      <div className="page-head">
        <div>
          <h1 className="page-title">Performance Appraisals</h1>
          <p className="page-purpose">
            {employee.name} · {employee.designation || 'Staff'} · {employee.department || 'All'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a href={`/employees/${id}`} className="btn-secondary">← Back to employee</a>
        </div>
      </div>

      {error && (
        <div className="panel bg-bad-wash border-bad rounded-card p-4 mb-6 text-sm text-bad">{error}</div>
      )}
      {message && (
        <div className="panel bg-good-wash border-good rounded-card p-4 mb-6 text-sm text-good">{message}</div>
      )}

      {/* Summary */}
      <div className="flex gap-3 flex-wrap mb-8">
        {[
          { label: 'Appraisals recorded', value: appraisals.length },
          { label: 'Average rating', value: avgRating !== null ? `${avgRating} / 5` : '—' },
          { label: 'Latest rating', value: latest ? `${latest.rating} / 5` : '—' },
          { label: 'Next review due', value: latest?.next_review_date || '—' },
        ].map(s => (
          <div key={s.label} className="panel flex-1 basis-[170px] px-4 py-3">
            <div className="text-2xs uppercase tracking-wide text-ink-muted">{s.label}</div>
            <div className="font-serif text-xl text-ink mt-1">{s.value}</div>
          </div>
        ))}
      </div>

      {/* Record a new appraisal */}
      <form onSubmit={saveAppraisal} className="panel panel-body mb-8">
        <h2 className="panel-title mb-4">Record an appraisal</h2>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-3 mb-3">
          <label className="field-label">
            Appraisal date
            <input type="date" required value={form.appraisal_date}
              onChange={e => setForm({ ...form, appraisal_date: e.target.value })}
              className="field" />
          </label>

          <label className="field-label">
            Period covered
            <input type="text" placeholder="e.g. Aug 20 – Sep 19" value={form.period_covered}
              onChange={e => setForm({ ...form, period_covered: e.target.value })}
              className="field" />
          </label>

          <label className="field-label">
            Rating
            <select value={form.rating} onChange={e => setForm({ ...form, rating: Number(e.target.value) })}
              className="field">
              {[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{n} — {RATING_LABELS[n]}</option>)}
            </select>
          </label>

          <label className="field-label">
            Change designation
            <select value={form.new_designation} onChange={e => setForm({ ...form, new_designation: e.target.value })}
              className="field">
              <option value="">No change</option>
              {designations.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
        </div>

        {/* Optional salary change */}
        <label className="flex items-center gap-2 text-sm text-ink mb-3 cursor-pointer">
          <input type="checkbox" className="accent-ink" checked={form.apply_salary_change}
            onChange={e => setForm({ ...form, apply_salary_change: e.target.checked })} />
          Increase salary as part of this appraisal
        </label>

        {form.apply_salary_change && (
          <div className="bg-page border border-rule-soft rounded-card p-4 mb-3">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-3">
              <label className="field-label">
                New fixed salary
                <input type="number" required value={form.new_fixed} placeholder={salaryText(employee.current_fixed_salary).replace('₹', '')}
                  onChange={e => setForm({ ...form, new_fixed: e.target.value })}
                  className="field" />
              </label>
              <label className="field-label">
                New variable salary
                <input type="number" value={form.new_variable} placeholder={salaryText(employee.current_variable_salary).replace('₹', '')}
                  onChange={e => setForm({ ...form, new_variable: e.target.value })}
                  className="field" />
              </label>
              <label className="field-label">
                Reason
                <input type="text" value={form.salary_reason}
                  onChange={e => setForm({ ...form, salary_reason: e.target.value })}
                  className="field" />
              </label>
            </div>
            <p className="text-2xs text-ink-muted mt-2">
              Currently {salaryText(employee.current_fixed_salary)} fixed +
              {salaryText(employee.current_variable_salary)} variable. This writes a dated
              salary history row and is recorded in the audit trail.
            </p>
          </div>
        )}

        <label className="field-label">
          Remarks
          <textarea value={form.remarks} rows={3} onChange={e => setForm({ ...form, remarks: e.target.value })}
            className="field" />
        </label>

        <label className="field-label mt-3">
          Next review date
          <input type="date" value={form.next_review_date}
            onChange={e => setForm({ ...form, next_review_date: e.target.value })}
            className="field block max-w-[190px]" />
        </label>

        <button type="submit" disabled={saving} className="btn-primary mt-4">
          {saving ? 'Saving…' : 'Save appraisal'}
        </button>
      </form>

      {/* History */}
      <h2 className="panel-title mb-3">Appraisal history ({appraisals.length})</h2>

      {appraisals.length === 0 ? (
        <div className="note text-center">
          No appraisals recorded yet.
        </div>
      ) : (
        appraisals.map(a => {
          const tone = RATING_COLOURS[Number(a.rating)] || RATING_COLOURS[3];
          return (
            <div key={a.id} className="panel p-4 mb-3">
              <div className="flex justify-between items-start flex-wrap gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-ink">{a.appraisal_date}</span>
                    <span className={`pill ${tone}`}>
                      {a.rating} / 5 — {a.rating_label}
                    </span>
                    {a.salary_change_applied && (
                      <span className="pill pill-good">Salary updated</span>
                    )}
                  </div>
                  <div className="text-xs text-ink-muted mt-1">
                    Reviewed by {a.reviewer}
                    {a.period_covered && <> · Period: {a.period_covered}</>}
                    {a.next_review_date && <> · Next review {a.next_review_date}</>}
                  </div>
                  {a.new_designation && a.new_designation !== a.previous_designation && (
                    <div className="text-xs text-ink-soft mt-1">
                      Designation: {a.previous_designation || '—'} → <strong className="text-ink">{a.new_designation}</strong>
                    </div>
                  )}
                </div>
                <button onClick={() => deleteAppraisal(a.id)} className="btn-danger text-xs">
                  Delete
                </button>
              </div>
              {a.remarks && (
                <p className="text-sm text-ink-soft mt-3 whitespace-pre-wrap">{a.remarks}</p>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
