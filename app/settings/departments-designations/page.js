'use client';
import { useState, useEffect, Suspense } from 'react';
import { createClient } from '../../../lib/supabaseClient';

function DeptsAndDesignationsContent() {
  const supabase = createClient();

  const [activeTab, setActiveTab] = useState('departments'); // 'departments' | 'designations'
  const [departments, setDepartments] = useState([]);
  const [designations, setDesignations] = useState([]);
  const [allEmployees, setAllEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Department Modal State
  const [showDeptModal, setShowDeptModal] = useState(false);
  const [editingDept, setEditingDept] = useState(null); // null for new, { name, head_employee_id, description }
  const [deptForm, setDeptForm] = useState({ name: '', head_employee_id: '', description: '' });

  // Designation Modal State
  const [showDesigModal, setShowDesigModal] = useState(false);
  const [editingDesig, setEditingDesig] = useState(null);
  const [desigForm, setDesigForm] = useState({ name: '', department: '', description: '' });

  // Filter for designations tab
  const [selectedDeptFilter, setSelectedDeptFilter] = useState('all');

  useEffect(() => {
    loadAllData();
  }, []);

  async function loadAllData() {
    setLoading(true);
    setError('');

    const [deptRes, desigRes, empRes] = await Promise.all([
      supabase.from('departments').select('*').order('name'),
      supabase.from('designations').select('*').order('name'),
      supabase.from('employees').select('employee_id, name, department, designation, status').is('deleted_at', null)
    ]);

    if (deptRes.error) setError(deptRes.error.message);
    else setDepartments(deptRes.data || []);

    if (desigRes.error) setError(desigRes.error.message);
    else setDesignations(desigRes.data || []);

    setAllEmployees(empRes.data || []);
    setLoading(false);
  }

  // --- DEPARTMENT HANDLERS ---
  function handleOpenAddDept() {
    setEditingDept(null);
    setDeptForm({ name: '', head_employee_id: '', description: '' });
    setShowDeptModal(true);
    setError('');
    setMessage('');
  }

  function handleOpenEditDept(dept) {
    setEditingDept(dept);
    setDeptForm({
      name: dept.name,
      head_employee_id: dept.head_employee_id || '',
      description: dept.description || ''
    });
    setShowDeptModal(true);
    setError('');
    setMessage('');
  }

  async function handleSaveDepartment(e) {
    e.preventDefault();
    const cleanName = deptForm.name.trim();
    if (!cleanName) { setError('Department name cannot be empty.'); return; }

    setSaving(true);
    setError('');
    setMessage('');

    if (editingDept) {
      // If renamed, update name
      const isRenamed = editingDept.name !== cleanName;
      const { error: upErr } = await supabase
        .from('departments')
        .update({
          name: cleanName,
          head_employee_id: deptForm.head_employee_id || null,
          description: deptForm.description.trim() || null
        })
        .eq('name', editingDept.name);

      if (upErr) {
        setError(`Failed to update department: ${upErr.message}`);
        setSaving(false);
        return;
      }

      // If renamed, update employees that were in this department
      if (isRenamed) {
        await supabase.from('employees').update({ department: cleanName }).eq('department', editingDept.name);
        await supabase.from('designations').update({ department: cleanName }).eq('department', editingDept.name);
      }

      setMessage(`Department "${cleanName}" updated successfully.`);
    } else {
      // Check for duplicate
      if (departments.some(d => d.name.toLowerCase() === cleanName.toLowerCase())) {
        setError(`A department named "${cleanName}" already exists.`);
        setSaving(false);
        return;
      }

      const { error: insErr } = await supabase
        .from('departments')
        .insert([{
          name: cleanName,
          head_employee_id: deptForm.head_employee_id || null,
          description: deptForm.description.trim() || null
        }]);

      if (insErr) {
        setError(`Failed to create department: ${insErr.message}`);
        setSaving(false);
        return;
      }

      setMessage(`Department "${cleanName}" created successfully.`);
    }

    setShowDeptModal(false);
    setSaving(false);
    loadAllData();
  }

  async function handleDeleteDepartment(dept) {
    const assignedCount = allEmployees.filter(e => e.department === dept.name).length;
    if (assignedCount > 0) {
      if (!window.confirm(`Warning: There are currently ${assignedCount} employee(s) assigned to the "${dept.name}" department.\n\nDeleting this department will unassign their department field. Are you sure you want to proceed?`)) {
        return;
      }
    } else {
      if (!window.confirm(`Are you sure you want to delete the "${dept.name}" department?`)) {
        return;
      }
    }

    setSaving(true);
    setError('');
    setMessage('');

    const { error: delErr } = await supabase
      .from('departments')
      .delete()
      .eq('name', dept.name);

    setSaving(false);
    if (delErr) {
      setError(`Failed to delete department: ${delErr.message}`);
    } else {
      setMessage(`Department "${dept.name}" removed.`);
      loadAllData();
    }
  }

  // --- DESIGNATION HANDLERS ---
  function handleOpenAddDesig() {
    setEditingDesig(null);
    setDesigForm({
      name: '',
      department: departments.length > 0 ? departments[0].name : '',
      description: ''
    });
    setShowDesigModal(true);
    setError('');
    setMessage('');
  }

  function handleOpenEditDesig(desig) {
    setEditingDesig(desig);
    setDesigForm({
      name: desig.name,
      department: desig.department || '',
      description: desig.description || ''
    });
    setShowDesigModal(true);
    setError('');
    setMessage('');
  }

  async function handleSaveDesignation(e) {
    e.preventDefault();
    const cleanName = desigForm.name.trim();
    if (!cleanName) { setError('Designation title cannot be empty.'); return; }

    setSaving(true);
    setError('');
    setMessage('');

    if (editingDesig) {
      const isRenamed = editingDesig.name !== cleanName;
      const { error: upErr } = await supabase
        .from('designations')
        .update({
          name: cleanName,
          department: desigForm.department || null,
          description: desigForm.description.trim() || null,
          updated_at: new Date().toISOString()
        })
        .eq('id', editingDesig.id);

      if (upErr) {
        setError(`Failed to update designation: ${upErr.message}`);
        setSaving(false);
        return;
      }

      if (isRenamed) {
        await supabase.from('employees').update({ designation: cleanName }).eq('designation', editingDesig.name);
      }

      setMessage(`Designation "${cleanName}" updated successfully.`);
    } else {
      if (designations.some(d => d.name.toLowerCase() === cleanName.toLowerCase())) {
        setError(`A designation named "${cleanName}" already exists.`);
        setSaving(false);
        return;
      }

      const { error: insErr } = await supabase
        .from('designations')
        .insert([{
          name: cleanName,
          department: desigForm.department || null,
          description: desigForm.description.trim() || null
        }]);

      if (insErr) {
        setError(`Failed to create designation: ${insErr.message}`);
        setSaving(false);
        return;
      }

      setMessage(`Designation "${cleanName}" created successfully.`);
    }

    setShowDesigModal(false);
    setSaving(false);
    loadAllData();
  }

  async function handleDeleteDesignation(desig) {
    const assignedCount = allEmployees.filter(e => e.designation === desig.name).length;
    if (assignedCount > 0) {
      if (!window.confirm(`Warning: There are currently ${assignedCount} employee(s) with the "${desig.name}" designation.\n\nDeleting this designation will remove it from future dropdown selections. Existing employees will keep their title. Are you sure you want to proceed?`)) {
        return;
      }
    } else {
      if (!window.confirm(`Are you sure you want to delete the "${desig.name}" designation?`)) {
        return;
      }
    }

    setSaving(true);
    setError('');
    setMessage('');

    const { error: delErr } = await supabase
      .from('designations')
      .delete()
      .eq('id', desig.id);

    setSaving(false);
    if (delErr) {
      setError(`Failed to delete designation: ${delErr.message}`);
    } else {
      setMessage(`Designation "${desig.name}" removed.`);
      loadAllData();
    }
  }

  const filteredDesignations = selectedDeptFilter === 'all'
    ? designations
    : designations.filter(d => d.department === selectedDeptFilter);

  return (
    <div className="pb-20">
      {/* Header */}
      <div className="page-head">
        <div>
          <h1 className="page-title">Departments &amp; Designations</h1>
          <p className="page-purpose">
            Configure organization departments, role designations, and department heads
            for dropdown menus across onboarding and employee profiles
          </p>
        </div>
        <a href="/settings" className="btn-secondary">&larr; Back to Settings</a>
      </div>

      {/* Notifications */}
      {message && (
        <div className="mb-6 rounded-card border border-good/30 bg-good-wash px-4 py-3 text-sm text-good">
          {message}
        </div>
      )}
      {error && (
        <div className="mb-6 rounded-card border border-bad/30 bg-bad-wash px-4 py-3 text-sm text-bad">
          {error}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-rule-soft mb-8 -mx-1 px-1">
        <button
          type="button"
          onClick={() => setActiveTab('departments')}
          className={`px-3 py-2 text-sm border-b-2 -mb-px transition-colors ${
            activeTab === 'departments'
              ? 'border-accent text-ink font-medium'
              : 'border-transparent text-ink-muted hover:text-ink'
          }`}
        >
          Departments ({departments.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('designations')}
          className={`px-3 py-2 text-sm border-b-2 -mb-px transition-colors ${
            activeTab === 'designations'
              ? 'border-accent text-ink font-medium'
              : 'border-transparent text-ink-muted hover:text-ink'
          }`}
        >
          Designations ({designations.length})
        </button>
      </div>

      {/* TAB 1: DEPARTMENTS */}
      {activeTab === 'departments' && (
        <div>
          <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
            <div>
              <h2 className="panel-title">Configured Company Departments</h2>
              <p className="text-sm text-ink-muted mt-1 max-w-prose">
                These appear as primary department choices during onboarding and checklist scheduling.
              </p>
            </div>
            <button onClick={handleOpenAddDept} className="btn-primary">
              + Add New Department
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {departments.map(dept => {
              const staffCount = allEmployees.filter(e => e.department === dept.name).length;
              const headEmp = allEmployees.find(e => e.employee_id === dept.head_employee_id);
              const deptDesigs = designations.filter(d => d.department === dept.name);

              return (
                <div key={dept.name} className="panel flex flex-col justify-between">
                  <div className="panel-body">
                    <div className="flex items-start justify-between gap-3 mb-2">
                      <h3 className="panel-title">{dept.name}</h3>
                      <span className="pill pill-quiet text-xs whitespace-nowrap">
                        {staffCount} Staff Member{staffCount !== 1 ? 's' : ''}
                      </span>
                    </div>

                    <p className="text-sm text-ink-soft mb-4">
                      {dept.description || 'No description provided.'}
                    </p>

                    <div className="hairline-list text-xs text-ink-muted">
                      <div className="pt-2">
                        Department Head:{' '}
                        {headEmp ? (
                          <span className="text-ink font-medium">{headEmp.name} ({headEmp.designation || 'Lead'})</span>
                        ) : (
                          <span className="italic">Unassigned</span>
                        )}
                      </div>
                      <div className="pt-2">
                        Linked Designations: <span className="text-ink font-medium">{deptDesigs.length} configured</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 border-t border-rule-soft px-6 py-3">
                    <button onClick={() => handleOpenEditDept(dept)} className="btn-secondary text-xs">
                      Edit
                    </button>
                    <button onClick={() => handleDeleteDepartment(dept)} className="btn-quiet text-xs text-bad">
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: DESIGNATIONS */}
      {activeTab === 'designations' && (
        <div>
          <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
            <div>
              <h2 className="panel-title">Configured Role Designations</h2>
              <p className="text-sm text-ink-muted mt-1 max-w-prose">
                These appear in the designation dropdown when adding or updating employees.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                value={selectedDeptFilter}
                onChange={e => setSelectedDeptFilter(e.target.value)}
                className="field text-sm w-auto"
              >
                <option value="all">All Departments ({designations.length})</option>
                {departments.map(d => (
                  <option key={d.name} value={d.name}>{d.name}</option>
                ))}
              </select>

              <button onClick={handleOpenAddDesig} className="btn-primary">
                + Add New Designation
              </button>
            </div>
          </div>

          <div className="panel overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="table-head">Designation Title</th>
                    <th className="table-head">Department</th>
                    <th className="table-head">Description / Responsibilities</th>
                    <th className="table-head">Staff Count</th>
                    <th className="table-head text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule-soft">
                  {filteredDesignations.map(desig => {
                    const staffCount = allEmployees.filter(e => e.designation === desig.name).length;

                    return (
                      <tr key={desig.id}>
                        <td className="table-cell align-top font-medium text-ink">
                          {desig.name}
                        </td>
                        <td className="table-cell align-top">
                          <span className="pill pill-quiet text-xs">
                            {desig.department || 'All Departments'}
                          </span>
                        </td>
                        <td className="table-cell align-top text-ink-muted">
                          {desig.description || '—'}
                        </td>
                        <td className="table-cell align-top whitespace-nowrap">
                          <span className={staffCount > 0 ? 'text-good font-medium' : 'text-ink-muted'}>
                            {staffCount} {staffCount === 1 ? 'employee' : 'employees'}
                          </span>
                        </td>
                        <td className="table-cell align-top text-right whitespace-nowrap">
                          <button
                            onClick={() => handleOpenEditDesig(desig)}
                            className="btn-secondary text-xs"
                          >
                            Edit
                          </button>{' '}
                          <button
                            onClick={() => handleDeleteDesignation(desig)}
                            className="btn-quiet text-xs text-bad"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {filteredDesignations.length === 0 && (
              <div className="px-6 py-8 text-center text-sm text-ink-muted">
                No designations configured for this filter.
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: ADD / EDIT DEPARTMENT */}
      {showDeptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4">
          <div className="panel shadow-float max-w-lg w-full">
            <div className="panel-body">
              <div className="flex items-start justify-between gap-4 border-b border-rule-soft pb-3 mb-4">
                <h3 className="panel-title">
                  {editingDept ? `Edit Department: ${editingDept.name}` : '+ Add New Department'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowDeptModal(false)}
                  className="btn-quiet text-xs"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleSaveDepartment} className="space-y-4">
                <label className="block">
                  <span className="field-label">Department Name *</span>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Service, Kitchen, Bar, Admin"
                    value={deptForm.name}
                    onChange={e => setDeptForm({ ...deptForm, name: e.target.value })}
                    className="field"
                  />
                </label>

                <label className="block">
                  <span className="field-label">Department Head (Manager)</span>
                  <select
                    value={deptForm.head_employee_id}
                    onChange={e => setDeptForm({ ...deptForm, head_employee_id: e.target.value })}
                    className="field"
                  >
                    <option value="">None / Unassigned</option>
                    {allEmployees.map(emp => (
                      <option key={emp.employee_id} value={emp.employee_id}>
                        {emp.name} ({emp.designation || 'Staff'} • {emp.department || 'General'})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="field-label">Description / Operational Scope</span>
                  <textarea
                    placeholder="Brief summary of functions managed by this department"
                    value={deptForm.description}
                    onChange={e => setDeptForm({ ...deptForm, description: e.target.value })}
                    rows={3}
                    className="field"
                  />
                </label>

                <div className="flex justify-end gap-3 pt-2 border-t border-rule-soft">
                  <button
                    type="button"
                    onClick={() => setShowDeptModal(false)}
                    className="btn-secondary"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="btn-primary"
                  >
                    {saving ? 'Saving...' : 'Save Department'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ADD / EDIT DESIGNATION */}
      {showDesigModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4">
          <div className="panel shadow-float max-w-lg w-full">
            <div className="panel-body">
              <div className="flex items-start justify-between gap-4 border-b border-rule-soft pb-3 mb-4">
                <h3 className="panel-title">
                  {editingDesig ? `Edit Designation: ${editingDesig.name}` : '+ Add New Designation'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowDesigModal(false)}
                  className="btn-quiet text-xs"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleSaveDesignation} className="space-y-4">
                <label className="block">
                  <span className="field-label">Designation Title *</span>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Captain, Line Cook, Barista"
                    value={desigForm.name}
                    onChange={e => setDesigForm({ ...desigForm, name: e.target.value })}
                    className="field"
                  />
                </label>

                <label className="block">
                  <span className="field-label">Associated Department</span>
                  <select
                    value={desigForm.department}
                    onChange={e => setDesigForm({ ...desigForm, department: e.target.value })}
                    className="field"
                  >
                    <option value="">General / All Departments</option>
                    {departments.map(d => (
                      <option key={d.name} value={d.name}>{d.name}</option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="field-label">Role Description / Notes</span>
                  <textarea
                    placeholder="Responsibilities or level description"
                    value={desigForm.description}
                    onChange={e => setDesigForm({ ...desigForm, description: e.target.value })}
                    rows={3}
                    className="field"
                  />
                </label>

                <div className="flex justify-end gap-3 pt-2 border-t border-rule-soft">
                  <button
                    type="button"
                    onClick={() => setShowDesigModal(false)}
                    className="btn-secondary"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="btn-primary"
                  >
                    {saving ? 'Saving...' : 'Save Designation'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function DepartmentsDesignationsPage() {
  return (
    <Suspense fallback={<div className="py-24 text-center text-sm text-ink-muted">Loading departments &amp; designations…</div>}>
      <DeptsAndDesignationsContent />
    </Suspense>
  );
}
