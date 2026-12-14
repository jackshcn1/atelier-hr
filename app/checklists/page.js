'use client';
import { useState, useEffect, useMemo, Suspense } from 'react';
import { createClient } from '../../lib/supabaseClient';
import { EMPLOYED_STATUSES } from '../../lib/employmentStatus';
import { EMPLOYEE_DIRECTORY_COLUMNS } from '../../lib/employeeSalary';
import { syncChecklistRuns, formatDelayString } from '../../lib/checklistScheduler';

function ChecklistsHubContent() {
  const supabase = createClient();

  const [activeTab, setActiveTab] = useState('active'); // 'active' | 'approvals' | 'history' | 'templates'
  const [templates, setTemplates] = useState([]);
  const [runs, setRuns] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [currentUserProfile, setCurrentUserProfile] = useState(null);
  const [currentEmployee, setCurrentEmployee] = useState(null);
  const [isManager, setIsManager] = useState(false);

  // Active execution state
  const [selectedRun, setSelectedRun] = useState(null);
  const [runResponses, setRunResponses] = useState({});
  const [uploadingPhotoKey, setUploadingPhotoKey] = useState(null);
  const [submittingRunId, setSubmittingRunId] = useState(null);

  // Approval state
  const [reviewingRun, setReviewingRun] = useState(null);
  const [recheckNote, setRecheckNote] = useState('');
  const [approvingId, setApprovingId] = useState(null);

  // Template Builder state
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState(null);
  const [templateForm, setTemplateForm] = useState({
    title: '',
    description: '',
    department: '',
    cadence: 'daily_once',
    scheduleTimesText: '23:00',
    rollover_if_missed: true,
    assigned_type: 'department', // 'all_staff' | 'department' | 'individual' | 'group'
    assigned_department: '',
    assigned_employee_id: '',
    assigned_employee_ids: [],
    requires_approval: true,
    approver_role: 'manager',
    items: []
  });

  // UI state
  const [dismissedBanners, setDismissedBanners] = useState(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDeptFilter, setSelectedDeptFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    loadAllData();
  }, []);

  async function loadAllData() {
    setLoading(true);
    setError('');

    // 1. Current user
    const { data: { user } } = await supabase.auth.getUser();
    setCurrentUser(user);

    if (user) {
      const { data: profile } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
      setCurrentUserProfile(profile);

      const privileged = profile?.is_super_admin || profile?.role === 'admin' || profile?.role === 'super_admin' || profile?.role === 'department_head' || profile?.role === 'hr_manager' || profile?.permissions?.manage_track_record || profile?.permissions?.manage_documents;
      setIsManager(!!privileged);

      const { data: emp } = await supabase.from('employees').select(EMPLOYEE_DIRECTORY_COLUMNS).ilike('email', user.email).maybeSingle();
      setCurrentEmployee(emp);
    }

    // 2. Fetch departments & employees
    const { data: depts } = await supabase.from('departments').select('name').order('name');
    setDepartments((depts || []).map(d => d.name));

    const { data: emps } = await supabase.from('employees').select('employee_id, name, department, designation').in('status', EMPLOYED_STATUSES);
    setEmployees(emps || []);

    // 3. Sync & generate runs
    await syncChecklistRuns(supabase);

    // 4. Fetch templates & runs
    const { data: tmpls } = await supabase.from('checklist_templates').select('*').order('id', { ascending: false });
    setTemplates(tmpls || []);

    const { data: runList } = await supabase
      .from('checklist_runs')
      .select('*, checklist_templates(*)')
      .order('due_at', { ascending: false });
    setRuns(runList || []);

    setLoading(false);
  }

  // Active runs matching current user / department
  const activeRuns = useMemo(() => {
    return runs.filter(r => {
      if (!['pending', 'overdue', 'recheck_requested'].includes(r.status)) return false;

      // If user is regular employee, filter strictly to what is assigned to them
      if (!isManager && currentEmployee) {
        const tmpl = r.checklist_templates;
        if (tmpl) {
          if (tmpl.assigned_type === 'individual' && tmpl.assigned_employee_id !== currentEmployee.employee_id) return false;
          if (tmpl.assigned_type === 'group' && Array.isArray(tmpl.assigned_employee_ids) && !tmpl.assigned_employee_ids.includes(currentEmployee.employee_id)) return false;
          if (tmpl.assigned_type === 'department' && tmpl.assigned_department && tmpl.assigned_department !== currentEmployee.department) return false;
        }
      }

      // Department filter dropdown
      if (selectedDeptFilter !== 'all') {
        if (selectedDeptFilter === 'company_wide' && r.department !== null) return false;
        if (selectedDeptFilter !== 'company_wide' && r.department !== selectedDeptFilter) return false;
      }

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return r.title.toLowerCase().includes(q) || (r.department || '').toLowerCase().includes(q);
    });
  }, [runs, selectedDeptFilter, isManager, currentEmployee, searchQuery]);

  // Runs pending manager approval
  const pendingApprovalRuns = useMemo(() => {
    return runs.filter(r => r.status === 'pending_approval');
  }, [runs]);

  // Historical completed/missed runs
  const historyRuns = useMemo(() => {
    return runs.filter(r => {
      if (!['completed', 'missed'].includes(r.status)) return false;

      // If user is regular employee, filter to their assigned scope or department
      if (!isManager && currentEmployee) {
        const tmpl = r.checklist_templates;
        if (tmpl) {
          if (tmpl.assigned_type === 'individual' && tmpl.assigned_employee_id !== currentEmployee.employee_id) return false;
          if (tmpl.assigned_type === 'group' && Array.isArray(tmpl.assigned_employee_ids) && !tmpl.assigned_employee_ids.includes(currentEmployee.employee_id)) return false;
          if (tmpl.assigned_type === 'department' && tmpl.assigned_department && tmpl.assigned_department !== currentEmployee.department) return false;
        }
      }
      return true;
    });
  }, [runs, isManager, currentEmployee]);

  // Overdue count for alert banner
  const overdueRuns = useMemo(() => {
    return runs.filter(r => r.status === 'overdue' && !dismissedBanners.has(r.id));
  }, [runs, dismissedBanners]);

  // Open checklist execution sheet
  function handleOpenRun(run) {
    setSelectedRun(run);
    setRunResponses(run.responses || {});
    setError('');
    setMessage('');
  }

  // Update a single task/subtask response
  function handleResponseChange(key, value) {
    setRunResponses(prev => ({
      ...prev,
      [key]: value
    }));
  }

  // Direct Mobile Camera capture and upload for Photo Proof
  async function handlePhotoCapture(taskKey, file) {
    if (!file) return;
    setUploadingPhotoKey(taskKey);

    const ext = file.name.split('.').pop() || 'jpg';
    const path = `checklist_photos/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

    const { data: uploadData, error: uploadErr } = await supabase.storage
      .from('documents')
      .upload(path, file, { cacheControl: '3600', upsert: true });

    setUploadingPhotoKey(null);

    if (uploadErr) {
      setError(`Photo upload failed: ${uploadErr.message}`);
    } else {
      const { data: signed } = await supabase.storage.from('documents').createSignedUrl(uploadData.path, 31536000); // 1 yr
      handleResponseChange(taskKey, {
        photo_url: signed?.signedUrl || uploadData.path,
        captured_at: new Date().toISOString()
      });
    }
  }

  // Submit Completed Checklist
  async function handleSubmitRun(run) {
    const tmpl = run.checklist_templates;
    const items = tmpl?.items || [];

    // Verify required items
    let missingRequired = false;
    items.forEach(section => {
      (section.subtasks || []).forEach(st => {
        if (st.required) {
          const resp = runResponses[st.id];
          if (!resp) missingRequired = true;
          else if (st.type === 'checkbox' && !resp) missingRequired = true;
          else if (st.type === 'photo' && !resp?.photo_url) missingRequired = true;
          else if (st.type === 'temperature' && (resp === '' || resp === undefined)) missingRequired = true;
        }
      });
    });

    if (missingRequired) {
      if (!window.confirm('Some required tasks or photos have not been completed. Do you still want to submit this checklist?')) {
        return;
      }
    }

    setSubmittingRunId(run.id);
    setError('');

    const now = new Date();
    const dueTime = new Date(run.due_at).getTime();
    const delaySec = Math.max(0, Math.round((now.getTime() - dueTime) / 1000));
    const isDelayed = delaySec > 0;

    const submitterName = currentEmployee?.name || currentUserProfile?.display_name || currentUser?.email?.split('@')[0] || 'Staff';

    const requiresApproval = tmpl?.requires_approval ?? true;
    const newStatus = requiresApproval ? 'pending_approval' : 'completed';

    const updates = {
      responses: runResponses,
      status: newStatus,
      submitted_by: currentUser?.id,
      submitted_by_name: submitterName,
      submitted_at: now.toISOString(),
      delay_seconds: delaySec,
      is_overdue: isDelayed,
      updated_at: now.toISOString()
    };

    const { error: updateErr } = await supabase
      .from('checklist_runs')
      .update(updates)
      .eq('id', run.id);

    setSubmittingRunId(null);

    if (updateErr) {
      setError(`Failed to submit checklist: ${updateErr.message}`);
    } else {
      setMessage(requiresApproval
        ? `✓ Checklist submitted for Manager Approval (${isDelayed ? `Delayed by ${formatDelayString(delaySec)}` : 'On time'})`
        : `✓ Checklist marked Completed (${isDelayed ? `Delayed by ${formatDelayString(delaySec)}` : 'On time'})`);
      setSelectedRun(null);
      loadAllData();
    }
  }

  // Manager Approval Actions
  async function handleApprove(run) {
    setApprovingId(run.id);
    const now = new Date();
    const approverName = currentEmployee?.name || currentUserProfile?.display_name || currentUser?.email?.split('@')[0] || 'Manager';

    const { error: appErr } = await supabase
      .from('checklist_runs')
      .update({
        status: 'completed',
        approved_by: currentUser?.id,
        approved_by_name: approverName,
        approved_at: now.toISOString(),
        updated_at: now.toISOString()
      })
      .eq('id', run.id);

    setApprovingId(null);
    if (appErr) setError(appErr.message);
    else {
      setMessage(`✓ Checklist approved & signed off by ${approverName}.`);
      setReviewingRun(null);
      loadAllData();
    }
  }

  async function handleRequestRecheck(run) {
    if (!recheckNote.trim()) {
      setError('Please enter a note explaining what needs to be re-checked or cleaned.');
      return;
    }

    setApprovingId(run.id);
    const { error: rErr } = await supabase
      .from('checklist_runs')
      .update({
        status: 'recheck_requested',
        recheck_notes: recheckNote.trim(),
        updated_at: new Date().toISOString()
      })
      .eq('id', run.id);

    setApprovingId(null);
    if (rErr) setError(rErr.message);
    else {
      setMessage(`Re-check requested with note: "${recheckNote.trim()}"`);
      setReviewingRun(null);
      setRecheckNote('');
      loadAllData();
    }
  }

  // Template Builder Save
  async function handleSaveTemplate(e) {
    e.preventDefault();
    if (!templateForm.title.trim()) {
      setError('Checklist title is required.');
      return;
    }

    setLoading(true);
    setError('');

    const timesArray = templateForm.scheduleTimesText
      .split(',')
      .map(t => t.trim())
      .filter(t => /^\d{1,2}:\d{2}$/.test(t));

    const payload = {
      title: templateForm.title.trim(),
      description: templateForm.description.trim(),
      department: templateForm.department || templateForm.assigned_department || null,
      cadence: templateForm.cadence,
      schedule_times: timesArray.length > 0 ? timesArray : ['23:00'],
      rollover_if_missed: templateForm.rollover_if_missed,
      assigned_type: templateForm.assigned_type,
      assigned_department: templateForm.assigned_type === 'department' ? (templateForm.assigned_department || null) : null,
      assigned_employee_id: templateForm.assigned_type === 'individual' ? (templateForm.assigned_employee_id || null) : null,
      assigned_employee_ids: templateForm.assigned_type === 'group' ? (templateForm.assigned_employee_ids || []) : [],
      requires_approval: templateForm.requires_approval,
      items: templateForm.items,
      updated_at: new Date().toISOString()
    };

    if (editingTemplateId) {
      const { error: upErr } = await supabase.from('checklist_templates').update(payload).eq('id', editingTemplateId);
      if (upErr) setError(upErr.message);
      else {
        setMessage('✓ Checklist template updated.');
        setShowTemplateModal(false);
        loadAllData();
      }
    } else {
      payload.created_by = currentUser?.email || 'admin';
      const { error: insErr } = await supabase.from('checklist_templates').insert([payload]);
      if (insErr) setError(insErr.message);
      else {
        setMessage('✓ New checklist template created.');
        setShowTemplateModal(false);
        loadAllData();
      }
    }
    setLoading(false);
  }

  function handleOpenTemplateBuilder(tmpl = null) {
    if (tmpl) {
      setEditingTemplateId(tmpl.id);
      setTemplateForm({
        title: tmpl.title,
        description: tmpl.description || '',
        department: tmpl.department || '',
        cadence: tmpl.cadence || 'daily_once',
        scheduleTimesText: (tmpl.schedule_times || ['23:00']).join(', '),
        rollover_if_missed: tmpl.rollover_if_missed ?? true,
        assigned_type: tmpl.assigned_type || 'department',
        assigned_department: tmpl.assigned_department || tmpl.department || '',
        assigned_employee_id: tmpl.assigned_employee_id || '',
        assigned_employee_ids: Array.isArray(tmpl.assigned_employee_ids) ? tmpl.assigned_employee_ids : [],
        requires_approval: tmpl.requires_approval ?? true,
        approver_role: tmpl.approver_role || 'manager',
        items: tmpl.items || []
      });
    } else {
      setEditingTemplateId(null);
      setTemplateForm({
        title: '',
        description: '',
        department: '',
        cadence: 'daily_once',
        scheduleTimesText: '23:00',
        rollover_if_missed: true,
        assigned_type: 'department',
        assigned_department: '',
        assigned_employee_id: '',
        assigned_employee_ids: [],
        requires_approval: true,
        approver_role: 'manager',
        items: [
          {
            id: `sec_${Date.now()}`,
            title: 'Station Cleanliness & Setup',
            type: 'heading',
            subtasks: [
              { id: `st_${Date.now()}_1`, title: 'Verify station is thoroughly cleaned and sanitized', type: 'checkbox', required: true },
              { id: `st_${Date.now()}_2`, title: 'Photo: Station Overview Proof', type: 'photo', required: true }
            ]
          }
        ]
      });
    }
    setShowTemplateModal(true);
    setError('');
  }

  // Template task tree helpers
  function addSection() {
    setTemplateForm(prev => ({
      ...prev,
      items: [
        ...prev.items,
        {
          id: `sec_${Date.now()}`,
          title: 'New Section',
          type: 'heading',
          subtasks: [
            { id: `st_${Date.now()}`, title: 'New Task', type: 'checkbox', required: true }
          ]
        }
      ]
    }));
  }

  function addSubtask(secIndex) {
    setTemplateForm(prev => {
      const updated = [...prev.items];
      updated[secIndex].subtasks.push({
        id: `st_${Date.now()}`,
        title: 'New Check / Subtask',
        type: 'checkbox',
        required: true
      });
      return { ...prev, items: updated };
    });
  }

  function removeSubtask(secIndex, subIndex) {
    setTemplateForm(prev => {
      const updated = [...prev.items];
      updated[secIndex].subtasks.splice(subIndex, 1);
      return { ...prev, items: updated };
    });
  }

  // CSV Export for Compliance
  function exportChecklistHistoryCSV() {
    if (historyRuns.length === 0) return;

    const headers = ['Run ID', 'Checklist Title', 'Department', 'Scheduled Due Date', 'Status', 'Submitted By', 'Submitted At', 'Delay', 'Approved By', 'Approved At'];
    const rows = historyRuns.map(r => [
      r.id,
      `"${r.title.replace(/"/g, '""')}"`,
      r.department || 'All Departments',
      r.due_at ? new Date(r.due_at).toLocaleString('en-IN') : '—',
      r.status.toUpperCase(),
      `"${(r.submitted_by_name || '—').replace(/"/g, '""')}"`,
      r.submitted_at ? new Date(r.submitted_at).toLocaleString('en-IN') : '—',
      r.delay_seconds > 0 ? formatDelayString(r.delay_seconds) : 'On Time',
      `"${(r.approved_by_name || '—').replace(/"/g, '""')}"`,
      r.approved_at ? new Date(r.approved_at).toLocaleString('en-IN') : '—'
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Atelier_Checklist_Report_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  return (
    <div className="max-w-3xl mx-auto pb-10">
      {/* **The way back to the toolbox**, where every tool an employee uses is
          listed. The tool still lives in Operations; this is the front door. */}
      <a href="/tools" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5 mb-3">
        ← Tools
      </a>

      {/* Top Header */}
      <div className="page-head">
        <div>
          <h1 className="page-title">Daily & Shift Checklists</h1>
          <p className="page-purpose">
            Digital mobile checklists, photo proof verification, temperature logs, and manager sign-offs.
          </p>
        </div>

        {isManager && (
          <button
            onClick={() => handleOpenTemplateBuilder()}
            className="btn-primary px-4 py-2 text-sm"
          >
            Configure Checklist Template
          </button>
        )}
      </div>

      {/* Dismissible Overdue Alert Banner for Managers */}
      {isManager && overdueRuns.length > 0 && (
        <div className="bg-bad-wash border border-bad/30 rounded-card px-4 py-3 mb-4 flex justify-between items-center flex-wrap gap-2.5">
          <div className="flex items-center gap-2.5">
            <div>
              <strong className="text-bad text-sm">
                {overdueRuns.length} Operational Checklist{overdueRuns.length > 1 ? 's' : ''} Currently Overdue
              </strong>
              <div className="text-xs text-ink-soft mt-0.5">
                {overdueRuns.map(r => `${r.title} (${r.department || 'All Staff'})`).join(' • ')}
              </div>
            </div>
          </div>

          <button
            onClick={() => {
              const newDismissed = new Set(dismissedBanners);
              overdueRuns.forEach(r => newDismissed.add(r.id));
              setDismissedBanners(newDismissed);
            }}
            className="border border-bad/30 text-bad px-2.5 py-1 rounded-control text-xs cursor-pointer"
          >
            ✕ Dismiss Alert
          </button>
        </div>
      )}

      {/* Notifications */}
      {message && (
        <div className="bg-good-wash border border-good/30 text-good px-4 py-2.5 rounded-control mb-4 font-medium">
          {message}
        </div>
      )}
      {error && (
        <div className="bg-bad-wash border border-bad/30 text-bad px-4 py-2.5 rounded-control mb-4 font-medium">
          {error}
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-2 border-b border-rule mb-6 overflow-x-auto">
        <button
          onClick={() => setActiveTab('active')}
          className={`px-3 py-2 text-sm border-b-2 -mb-px whitespace-nowrap transition-colors ${
            activeTab === 'active'
              ? 'border-accent text-ink font-medium'
              : 'border-transparent text-ink-muted hover:text-ink'
          }`}
        >
          Active Shift Tasks ({activeRuns.length})
        </button>

        {isManager && (
          <button
            onClick={() => setActiveTab('approvals')}
            className={`px-3 py-2 text-sm border-b-2 -mb-px whitespace-nowrap transition-colors ${
              activeTab === 'approvals'
                ? 'border-accent text-ink font-medium'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            Pending Approvals ({pendingApprovalRuns.length})
          </button>
        )}

        <button
          onClick={() => setActiveTab('history')}
          className={`px-3 py-2 text-sm border-b-2 -mb-px whitespace-nowrap transition-colors ${
            activeTab === 'history'
              ? 'border-accent text-ink font-medium'
              : 'border-transparent text-ink-muted hover:text-ink'
          }`}
        >
          History & Compliance ({historyRuns.length})
        </button>

        {isManager && (
          <button
            onClick={() => setActiveTab('templates')}
            className={`px-3 py-2 text-sm border-b-2 -mb-px whitespace-nowrap transition-colors ${
              activeTab === 'templates'
                ? 'border-accent text-ink font-medium'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            Templates ({templates.length})
          </button>
        )}
      </div>

      {/* TAB 1: ACTIVE SHIFT TASKS */}
      {activeTab === 'active' && (
        <div>
          {/* Department Filter */}
          <div className="flex justify-between items-center mb-3.5 flex-wrap gap-2.5">
            <div className="text-sm text-ink-muted">
              Showing scheduled checklists for current shift
            </div>

            <select
              value={selectedDeptFilter}
              onChange={e => setSelectedDeptFilter(e.target.value)}
              className="btn-secondary px-3 py-1.5 text-sm"
            >
              <option value="all">All Departments</option>
              <option value="company_wide">Company-Wide Checks</option>
              {departments.map(d => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>

          {activeRuns.length === 0 ? (
            <div className="bg-surface p-12 text-center rounded-card border border-rule text-ink-muted">
              <div className="font-medium text-ink text-base">All shift checklists up to date</div>
              <div className="text-sm mt-1">
                Upcoming shift checklists will appear here automatically when due.
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3 max-w-full overflow-x-hidden">
              {activeRuns.map(run => {
                const isOverdue = run.status === 'overdue';
                const isRecheck = run.status === 'recheck_requested';
                const dueTimeStr = new Date(run.due_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

                const tmpl = run.checklist_templates;
                const assignmentLabel =
                  tmpl?.assigned_type === 'individual' ? `Assigned to Specific Staff` :
                  tmpl?.assigned_type === 'group' ? `Assigned to Group (${(tmpl.assigned_employee_ids || []).length} Staff)` :
                  tmpl?.assigned_type === 'department' ? `${tmpl.assigned_department || run.department || 'Department'}` :
                  'All Staff (Company-Wide)';

                return (
                  <div
                    key={run.id}
                    className={`flex flex-col justify-between gap-3 rounded-card border p-4 ${
                      isOverdue
                        ? 'border-bad/40 bg-bad-wash'
                        : isRecheck
                          ? 'border-warn/40 bg-warn-wash'
                          : 'border-rule bg-surface'
                    }`}
                  >
                    <div>
                      {/* Top Badges */}
                      <div className="flex justify-between items-center mb-2 flex-wrap gap-1.5">
                        <span
                          className={`pill text-2xs ${
                            isOverdue ? 'pill-bad' : isRecheck ? 'pill-warn' : 'pill-good'
                          }`}
                        >
                          {isOverdue ? 'Overdue' : isRecheck ? 'Re-check Needed' : 'Due for Current Shift'}
                        </span>

                        <span className="text-2xs text-ink-muted font-medium">
                          Due by {dueTimeStr}
                        </span>
                      </div>

                      {/* Title & Assignment */}
                      <h3 className="mb-1 text-base font-medium text-ink">
                        {run.title}
                      </h3>
                      <div className="text-xs text-accent font-medium">
                        {assignmentLabel}
                      </div>

                      {isRecheck && run.recheck_notes && (
                        <div className="mt-2 bg-warn-wash border border-warn/30 p-2 rounded-control text-xs text-warn">
                          <strong>Manager Note:</strong> {run.recheck_notes}
                        </div>
                      )}
                    </div>

                    {/* Action Button */}
                    <button
                      onClick={() => handleOpenRun(run)}
                      className="btn-primary w-full justify-center"
                    >
                      <span>Start / Complete Checklist →</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PENDING APPROVALS (MANAGER ONLY) */}
      {activeTab === 'approvals' && (
        <div>
          {pendingApprovalRuns.length === 0 ? (
            <div className="bg-surface p-12 text-center rounded-card border border-rule text-ink-muted">
              <div className="font-medium text-ink text-base">No pending manager approvals</div>
              <div className="text-sm mt-1">
                Submitted checklists from kitchen and service staff will appear here for your sign-off.
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {pendingApprovalRuns.map(run => (
                <div
                  key={run.id}
                  className="bg-surface rounded-card border border-rule p-4 flex justify-between items-center flex-wrap gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="pill pill-warn text-2xs">
                        Awaiting Approval
                      </span>
                      <span className="text-xs text-ink-muted">
                        Submitted by <strong>{run.submitted_by_name || 'Staff'}</strong> at {new Date(run.submitted_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>

                    <h3 className="mb-0.5 text-base font-medium text-ink">
                      {run.title}
                    </h3>
                    <div className="text-xs text-ink-muted">
                      {run.department || 'All Staff'} • {run.is_overdue ? <span className="text-bad">Completed {formatDelayString(run.delay_seconds)} late</span> : <span className="text-good">Submitted On Time</span>}
                    </div>
                  </div>

                  <button
                    onClick={() => setReviewingRun(run)}
                    className="btn-primary px-4 py-2 text-sm"
                  >
                    Inspect & Sign Off →
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: HISTORY & COMPLIANCE */}
      {activeTab === 'history' && (
        <div>
          <div className="flex justify-between items-center mb-3.5 flex-wrap gap-2.5">
            <div className="text-sm text-ink-muted">
              Historical audit log of all completed & missed shift checklists
            </div>

            <button
              onClick={exportChecklistHistoryCSV}
              className="btn-primary text-xs"
            >
              Export Report (CSV)
            </button>
          </div>

          <div className="bg-surface rounded-card border border-rule overflow-x-auto overflow-y-auto max-h-[70vh]">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="text-left border-b-2 border-rule bg-page">
                  <th className="px-3 py-2.5">Checklist</th>
                  <th>Department</th>
                  <th>Scheduled Date</th>
                  <th>Submitted By</th>
                  <th>Timing</th>
                  <th>Approver</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {historyRuns.map(run => {
                  const isCompleted = run.status === 'completed';
                  return (
                    <tr key={run.id} className="border-b border-rule-soft">
                      <td className="px-3 py-2.5 font-medium text-ink">
                        {run.title}
                      </td>
                      <td className="text-ink-soft">{run.department || 'All Staff'}</td>
                      <td className="text-ink-soft">{new Date(run.due_at).toLocaleDateString()}</td>
                      <td className="text-ink">{run.submitted_by_name || '—'}</td>
                      <td>
                        {run.is_overdue ? (
                          <span className="text-bad text-xs">+{formatDelayString(run.delay_seconds)} late</span>
                        ) : (
                          <span className="text-good text-xs">On time</span>
                        )}
                      </td>
                      <td className="text-ink-soft">{run.approved_by_name || '—'}</td>
                      <td>
                        <span className={isCompleted ? 'pill-good text-[11px]' : 'pill-bad text-[11px]'}>
                          {isCompleted ? '✓ Completed' : '✕ Missed'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: TEMPLATES CONFIGURATION (ADMIN / MANAGER) */}
      {activeTab === 'templates' && isManager && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
          {templates.map(tmpl => {
            const assignmentLabel =
              tmpl.assigned_type === 'individual' && tmpl.assigned_employee_id ? `Individual (${employees.find(e => e.employee_id === tmpl.assigned_employee_id)?.name || tmpl.assigned_employee_id})` :
              tmpl.assigned_type === 'group' ? `Group of ${(tmpl.assigned_employee_ids || []).length} Staff Members` :
              tmpl.assigned_type === 'department' ? `${tmpl.assigned_department || tmpl.department || 'Department'}` :
              'All Staff (Company-Wide)';

            return (
              <div
                key={tmpl.id}
                className="bg-surface rounded-card border border-rule p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex justify-between items-center mb-1.5">
                    <span className="text-2xs font-medium text-accent bg-accent-wash px-2 py-0.5 rounded-control">
                      {tmpl.cadence.replace('_', ' ').toUpperCase()}
                    </span>
                    <span className="text-2xs text-ink-muted">
                      {(tmpl.schedule_times || []).join(', ')}
                    </span>
                  </div>

                  <h3 className="mb-1 text-base font-medium text-ink">
                    {tmpl.title}
                  </h3>
                  <p className="mb-2 text-xs text-ink-muted leading-snug">
                    {tmpl.description || 'No description provided.'}
                  </p>

                  <div className="text-xs text-accent font-medium mt-1">
                    {assignmentLabel}
                  </div>
                  <div className="text-2xs text-ink-muted mt-0.5">
                    Rollover: <strong>{tmpl.rollover_if_missed ? 'Yes (Overdue)' : 'No (Expires)'}</strong> • Approval: <strong>{tmpl.requires_approval ? 'Required' : 'No'}</strong>
                  </div>
                </div>

                <button
                  onClick={() => handleOpenTemplateBuilder(tmpl)}
                  className="w-full p-2 rounded-control border border-rule bg-page text-ink font-medium text-xs cursor-pointer"
                >
                  Edit Structure, Assignees & Tasks
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* FULLSCREEN / MODAL: ACTIVE CHECKLIST EXECUTION */}
      {selectedRun && (
        <div className="fixed inset-0 bg-black/60 z-[1100] flex items-center justify-center p-3">
          <div className="bg-surface rounded-card max-w-[680px] w-full max-h-[92vh] overflow-y-auto px-5 py-6">
            {/* Modal Header */}
            <div className="flex justify-between items-start border-b border-rule pb-3.5 mb-4">
              <div>
                <span className="text-2xs font-medium text-good uppercase">
                  Active Operational Routine
                </span>
                <h2 className="my-0.5 text-xl font-medium text-ink">
                  {selectedRun.title}
                </h2>
                <div className="text-xs text-ink-muted">
                  {selectedRun.department || 'All Staff'} • Due by {new Date(selectedRun.due_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </div>
              </div>

              <button
                onClick={() => setSelectedRun(null)}
                className="text-2xl cursor-pointer text-ink-muted p-0"
              >
                ✕
              </button>
            </div>

            {/* Checklist Tree Items */}
            <div className="flex flex-col gap-5">
              {(selectedRun.checklist_templates?.items || []).map((section, secIdx) => (
                <div key={section.id || secIdx} className="bg-page border border-rule-soft rounded-card p-3.5">
                  <div className="text-sm font-medium text-ink mb-2.5 border-b border-rule-soft pb-1">
                    {section.title}
                  </div>

                  <div className="flex flex-col gap-2.5">
                    {(section.subtasks || []).map(st => {
                      const resp = runResponses[st.id];

                      return (
                        <div
                          key={st.id}
                          className="bg-surface border border-rule rounded-control px-3 py-2.5 flex flex-col gap-2"
                        >
                          <div className="flex justify-between items-center">
                            <span className="text-sm font-medium text-ink">
                              {st.title} {st.required && <span className="text-bad">*</span>}
                            </span>

                            {st.type === 'temperature' && (
                              <span className="text-2xs text-accent bg-accent-wash px-1.5 py-0.5 rounded-control">
                                Target: {st.min_val}°C to {st.max_val}°C
                              </span>
                            )}
                          </div>

                          {/* Input Type: Checkbox */}
                          {st.type === 'checkbox' && (
                            <label className="flex items-center gap-2 cursor-pointer text-sm text-ink-soft">
                              <input
                                type="checkbox"
                                checked={!!resp}
                                onChange={e => handleResponseChange(st.id, e.target.checked)}
                                className="w-[18px] h-[18px] cursor-pointer accent-accent"
                              />
                              <span>{resp ? '✓ Marked as Completed' : 'Tap to mark done'}</span>
                            </label>
                          )}

                          {/* Input Type: Temperature / Numeric Reading */}
                          {st.type === 'temperature' && (
                            <div className="flex items-center gap-2.5">
                              <input
                                type="number"
                                placeholder="Enter reading in °C"
                                value={resp || ''}
                                onChange={e => handleResponseChange(st.id, e.target.value)}
                                className="w-[140px] px-2.5 py-1.5 rounded-control border border-rule text-sm"
                              />
                              {resp !== '' && resp !== undefined && (
                                (Number(resp) >= (st.min_val ?? -999) && Number(resp) <= (st.max_val ?? 999)) ? (
                                  <span className="text-xs font-semibold text-good">
                                    ✓ Safe Temperature Range
                                  </span>
                                ) : (
                                  <span className="text-xs font-semibold text-bad">
                                    OUT OF SAFE RANGE
                                  </span>
                                )
                              )}
                            </div>
                          )}

                          {/* Input Type: Mobile Direct Camera / Photo Proof */}
                          {st.type === 'photo' && (
                            <div>
                              {resp?.photo_url ? (
                                <div className="flex items-center gap-3">
                                  <img src={resp.photo_url} alt="Proof" className="w-16 h-16 object-cover rounded-control border border-rule" />
                                  <div>
                                    <div className="text-xs text-good font-medium">✓ Photo Proof Uploaded</div>
                                    <label className="text-2xs text-accent cursor-pointer underline">
                                      Retake Photo
                                      <input
                                        type="file"
                                        accept="image/*"
                                        capture="environment"
                                        onChange={e => handlePhotoCapture(st.id, e.target.files?.[0])}
                                        className="hidden"
                                      />
                                    </label>
                                  </div>
                                </div>
                              ) : (
                                <label className="inline-flex items-center gap-1.5 bg-page border border-rule px-3 py-1.5 rounded-control cursor-pointer text-xs font-medium">
                                  <span>{uploadingPhotoKey === st.id ? 'Uploading Photo...' : 'Capture Photo with Camera'}</span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    capture="environment"
                                    disabled={uploadingPhotoKey === st.id}
                                    onChange={e => handlePhotoCapture(st.id, e.target.files?.[0])}
                                    className="hidden"
                                  />
                                </label>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* Bottom Actions */}
            <div className="mt-5 border-t border-rule pt-3.5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setSelectedRun(null)}
                className="btn-secondary px-4 py-2 text-sm"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={() => handleSubmitRun(selectedRun)}
                disabled={submittingRunId === selectedRun.id}
                className="btn-primary px-6 py-2 text-sm"
              >
                {submittingRunId === selectedRun.id ? 'Submitting...' : '✓ Submit Completed Checklist'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: MANAGER INSPECTION & SIGN-OFF */}
      {reviewingRun && (
        <div className="fixed inset-0 bg-black/60 z-[1100] flex items-center justify-center p-3">
          <div className="bg-surface rounded-card max-w-xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex justify-between items-start mb-4">
              <div>
                <span className="text-2xs font-medium text-accent uppercase">
                  Manager Quality Verification
                </span>
                <h2 className="my-0.5 text-lg font-medium text-ink">
                  {reviewingRun.title}
                </h2>
                <div className="text-xs text-ink-muted">
                  Submitted by <strong>{reviewingRun.submitted_by_name}</strong> • {new Date(reviewingRun.submitted_at).toLocaleString('en-IN')}
                </div>
              </div>

              <button
                onClick={() => setReviewingRun(null)}
                className="text-2xl cursor-pointer text-ink-muted"
              >
                ✕
              </button>
            </div>

            {/* Inspect Answers & Photos */}
            <div className="flex flex-col gap-3.5 mb-5">
              {(reviewingRun.checklist_templates?.items || []).map((section, sIdx) => (
                <div key={sIdx} className="bg-page p-3 rounded-card border border-rule-soft">
                  <div className="text-sm font-medium text-ink mb-2">{section.title}</div>
                  <div className="flex flex-col gap-2">
                    {(section.subtasks || []).map(st => {
                      const val = reviewingRun.responses?.[st.id];

                      return (
                        <div key={st.id} className="bg-surface px-3 py-2 rounded-control border border-rule text-sm">
                          <div className="font-medium text-ink-soft">{st.title}</div>
                          <div className="mt-1">
                            {st.type === 'checkbox' && (
                              <span className={val ? 'text-good font-semibold' : 'text-bad font-semibold'}>
                                {val ? '✓ Done' : '✕ Not done'}
                              </span>
                            )}
                            {st.type === 'temperature' && (
                              <span className="font-medium text-accent">
                                Reading: {val}°C (Safe: {st.min_val}°C - {st.max_val}°C)
                              </span>
                            )}
                            {st.type === 'photo' && val?.photo_url && (
                              <div className="mt-1">
                                <img src={val.photo_url} alt="Proof" className="w-[120px] h-[120px] object-cover rounded-control border border-rule" />
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* Recheck Feedback Note */}
            <div className="mb-4">
              <label className="block text-xs font-medium text-ink-soft mb-1">
                Feedback Note (if requesting re-clean/re-check):
              </label>
              <input
                type="text"
                placeholder="e.g. Fryer section needs further degreasing before signoff"
                value={recheckNote}
                onChange={e => setRecheckNote(e.target.value)}
                className="w-full px-2.5 py-2 rounded-control border border-rule text-sm"
              />
            </div>

            {/* Manager Actions */}
            <div className="flex justify-between items-center">
              <button
                type="button"
                onClick={() => handleRequestRecheck(reviewingRun)}
                disabled={approvingId === reviewingRun.id}
                className="btn-primary px-4 py-2 text-sm"
              >
                Request Re-check
              </button>

              <button
                type="button"
                onClick={() => handleApprove(reviewingRun)}
                disabled={approvingId === reviewingRun.id}
                className="btn-primary px-6 py-2 text-sm"
              >
                {approvingId === reviewingRun.id ? 'Signing off...' : '✓ Approve & Sign Off'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TEMPLATE BUILDER MODAL */}
      {showTemplateModal && (
        <div className="fixed inset-0 bg-black/60 z-[1100] flex items-center justify-center p-3">
          <div className="bg-surface rounded-card max-w-[680px] w-full max-h-[92vh] overflow-y-auto p-6">
            <div className="flex justify-between items-center mb-4">
              <h2 className="m-0 text-lg font-medium text-ink">
                {editingTemplateId ? 'Edit Checklist Template' : 'Create Checklist Template'}
              </h2>
              <button
                onClick={() => setShowTemplateModal(false)}
                className="text-xl cursor-pointer text-ink-muted"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveTemplate} className="flex flex-col gap-3.5">
              <div>
                <label className="block text-sm font-medium text-ink-soft mb-1">
                  Checklist Title *
                </label>
                <input
                  type="text"
                  placeholder="e.g. Kitchen Night Closing Protocol"
                  value={templateForm.title}
                  onChange={e => setTemplateForm({ ...templateForm, title: e.target.value })}
                  required
                  className="w-full px-3 py-2 rounded-control border border-rule text-sm"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-ink-soft mb-1">
                  Brief Description
                </label>
                <input
                  type="text"
                  placeholder="e.g. Daily station cleaning, temperature logs, and closing checks."
                  value={templateForm.description}
                  onChange={e => setTemplateForm({ ...templateForm, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-control border border-rule text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-ink-soft mb-1">
                    Cadence / Frequency
                  </label>
                  <select
                    value={templateForm.cadence}
                    onChange={e => setTemplateForm({ ...templateForm, cadence: e.target.value })}
                    className="btn-secondary text-sm"
                  >
                    <option value="daily_once">Daily Once</option>
                    <option value="daily_multiple">Daily Multiple Shifts</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-ink-soft mb-1">
                    Schedule Due Times (comma separated)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 15:30, 23:00"
                    value={templateForm.scheduleTimesText}
                    onChange={e => setTemplateForm({ ...templateForm, scheduleTimesText: e.target.value })}
                    className="w-full px-3 py-2 rounded-control border border-rule text-sm"
                  />
                </div>
              </div>

              {/* Assignment Controls */}
              <div className="bg-page p-3.5 rounded-card border border-rule-soft">
                <label className="block text-sm font-medium text-ink mb-2">
                  Who is Assigned to Complete this Checklist?
                </label>

                <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-2.5 mb-3">
                  <label className="flex items-center gap-1.5 text-sm cursor-pointer">
                    <input
                      className="accent-accent" type="radio"
                      name="assigned_type"
                      value="department"
                      checked={templateForm.assigned_type === 'department'}
                      onChange={() => setTemplateForm({ ...templateForm, assigned_type: 'department' })}
                    />
                    <span>By Department</span>
                  </label>

                  <label className="flex items-center gap-1.5 text-sm cursor-pointer">
                    <input
                      className="accent-accent" type="radio"
                      name="assigned_type"
                      value="group"
                      checked={templateForm.assigned_type === 'group'}
                      onChange={() => setTemplateForm({ ...templateForm, assigned_type: 'group' })}
                    />
                    <span>Group of Staff</span>
                  </label>

                  <label className="flex items-center gap-1.5 text-sm cursor-pointer">
                    <input
                      className="accent-accent" type="radio"
                      name="assigned_type"
                      value="individual"
                      checked={templateForm.assigned_type === 'individual'}
                      onChange={() => setTemplateForm({ ...templateForm, assigned_type: 'individual' })}
                    />
                    <span>Single Employee</span>
                  </label>

                  <label className="flex items-center gap-1.5 text-sm cursor-pointer">
                    <input
                      className="accent-accent" type="radio"
                      name="assigned_type"
                      value="all_staff"
                      checked={templateForm.assigned_type === 'all_staff'}
                      onChange={() => setTemplateForm({ ...templateForm, assigned_type: 'all_staff' })}
                    />
                    <span>All Staff</span>
                  </label>
                </div>

                {/* Sub-selector based on assignment type */}
                {templateForm.assigned_type === 'department' && (
                  <div>
                    <label className="block text-xs font-medium text-ink-soft mb-1">
                      Select Department (Any on-duty staff member in this department can complete)
                    </label>
                    <select
                      value={templateForm.assigned_department}
                      onChange={e => setTemplateForm({ ...templateForm, assigned_department: e.target.value, department: e.target.value })}
                      className="w-full px-3 py-2 rounded-control border border-rule text-sm bg-surface"
                    >
                      <option value="">-- Choose Department --</option>
                      {departments.map(d => (
                        <option key={d} value={d}>{d} Department</option>
                      ))}
                    </select>
                  </div>
                )}

                {templateForm.assigned_type === 'individual' && (
                  <div>
                    <label className="block text-xs font-medium text-ink-soft mb-1">
                      Select Designated Employee
                    </label>
                    <select
                      value={templateForm.assigned_employee_id}
                      onChange={e => setTemplateForm({ ...templateForm, assigned_employee_id: e.target.value })}
                      className="w-full px-3 py-2 rounded-control border border-rule text-sm bg-surface"
                    >
                      <option value="">-- Choose Employee --</option>
                      {employees.map(emp => (
                        <option key={emp.employee_id} value={emp.employee_id}>
                          {emp.name} (ID: {emp.employee_id} • {emp.department} • {emp.designation})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {templateForm.assigned_type === 'group' && (
                  <div>
                    <label className="block text-xs font-medium text-ink-soft mb-1.5">
                      Select Group Members (Any of the checked staff can complete this checklist):
                    </label>
                    <div className="max-h-[150px] overflow-y-auto border border-rule rounded-control p-2 bg-surface grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-1.5">
                      {employees.map(emp => {
                        const isChecked = (templateForm.assigned_employee_ids || []).includes(emp.employee_id);
                        return (
                          <label key={emp.employee_id} className="flex items-center gap-1.5 text-xs text-ink-soft cursor-pointer px-1 py-0.5">
                            <input
                              className="accent-accent" type="checkbox"
                              checked={isChecked}
                              onChange={e => {
                                const current = new Set(templateForm.assigned_employee_ids || []);
                                if (e.target.checked) current.add(emp.employee_id);
                                else current.delete(emp.employee_id);
                                setTemplateForm({ ...templateForm, assigned_employee_ids: Array.from(current) });
                              }}
                            />
                            <span>{emp.name} <small className="text-ink-muted">({emp.department})</small></span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Rollover & Approval Toggles */}
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-page p-3 rounded-control border border-rule-soft">
                  <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-ink">
                    <input
                      className="accent-accent" type="checkbox"
                      checked={templateForm.rollover_if_missed}
                      onChange={e => setTemplateForm({ ...templateForm, rollover_if_missed: e.target.checked })}
                    />
                    <span>Carry forward if missed (Overdue)</span>
                  </label>
                  <div className="text-2xs text-ink-muted mt-1">
                    Uncheck for grooming/daily point-in-time checks so missed instances expire.
                  </div>
                </div>

                <div className="bg-page p-3 rounded-control border border-rule-soft">
                  <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-ink">
                    <input
                      className="accent-accent" type="checkbox"
                      checked={templateForm.requires_approval}
                      onChange={e => setTemplateForm({ ...templateForm, requires_approval: e.target.checked })}
                    />
                    <span>Requires Manager Approval</span>
                  </label>
                  <div className="text-2xs text-ink-muted mt-1">
                    Queues completed runs in the Approvals tab for manager sign-off.
                  </div>
                </div>
              </div>

              {/* Task Tree Builder */}
              <div>
                <div className="flex justify-between items-center mb-2">
                  <label className="text-sm font-medium text-ink-soft">
                    Tasks & Photographic Checks
                  </label>
                  <button
                    type="button"
                    onClick={addSection}
                    className="bg-accent-wash text-accent px-2.5 py-1 rounded-control text-xs font-medium cursor-pointer"
                  >
                    + Add Section
                  </button>
                </div>

                <div className="flex flex-col gap-3">
                  {templateForm.items.map((sec, sIdx) => (
                    <div key={sec.id || sIdx} className="bg-page p-3 rounded-card">
                      <div className="flex gap-2 mb-2">
                        <input
                          type="text"
                          value={sec.title}
                          onChange={e => {
                            const updated = [...templateForm.items];
                            updated[sIdx].title = e.target.value;
                            setTemplateForm({ ...templateForm, items: updated });
                          }}
                          placeholder="Section Title (e.g. Prep Station Cleanliness)"
                          className="flex-1 px-2.5 py-1.5 rounded-control border border-rule text-sm font-medium"
                        />
                        <button
                          type="button"
                          onClick={() => addSubtask(sIdx)}
                          className="btn-primary text-xs"
                        >
                          + Add Check
                        </button>
                      </div>

                      <div className="flex flex-col gap-1.5">
                        {(sec.subtasks || []).map((st, subIdx) => (
                          <div key={st.id || subIdx} className="flex gap-2 items-center bg-surface px-2.5 py-1.5 rounded-control border border-rule">
                            <input
                              type="text"
                              value={st.title}
                              onChange={e => {
                                const updated = [...templateForm.items];
                                updated[sIdx].subtasks[subIdx].title = e.target.value;
                                setTemplateForm({ ...templateForm, items: updated });
                              }}
                              placeholder="Task or Photo requirement"
                              className="flex-1 text-xs"
                            />
                            <select
                              value={st.type}
                              onChange={e => {
                                const updated = [...templateForm.items];
                                updated[sIdx].subtasks[subIdx].type = e.target.value;
                                setTemplateForm({ ...templateForm, items: updated });
                              }}
                              className="text-2xs px-1.5 py-0.5 border border-rule rounded-control"
                            >
                              <option value="checkbox">Checkbox</option>
                              <option value="photo">Photo Proof</option>
                              <option value="temperature">Temp (°C)</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => removeSubtask(sIdx, subIdx)}
                              className="text-bad cursor-pointer text-xs"
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-between items-center mt-3">
                <button
                  type="button"
                  onClick={() => setShowTemplateModal(false)}
                  className="btn-secondary px-4 py-2 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary px-5 py-2 text-sm"
                >
                  Save Template
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ChecklistsHubPage() {
  return (
    <Suspense fallback={<div className="p-10 text-center text-ink-muted">Loading checklists...</div>}>
      <ChecklistsHubContent />
    </Suspense>
  );
}
