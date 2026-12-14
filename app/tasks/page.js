'use client';
import { useState, useEffect, useMemo, Suspense } from 'react';
import { createClient } from '../../lib/supabaseClient';
import { EMPLOYED_STATUSES } from '../../lib/employmentStatus';
import { syncChecklistRuns, formatDelayString } from '../../lib/checklistScheduler';

function TasksAndChecklistsContent() {
  const supabase = createClient();

  // Hub Main View: 'tasks' | 'checklists'
  const [hubSection, setHubSection] = useState('tasks');

  // Tasks Specific State
  const [tasks, setTasks] = useState([]);
  const [taskFilter, setTaskFilter] = useState('all'); // 'all' | 'my' | 'overdue' | 'completed'
  const [taskPriorityFilter, setTaskPriorityFilter] = useState('all');
  const [taskSearch, setTaskSearch] = useState('');
  const [expandedTaskId, setExpandedTaskId] = useState(null);

  // Active Task Actions state
  const [selectedTaskComments, setSelectedTaskComments] = useState([]);
  const [selectedTaskAudit, setSelectedTaskAudit] = useState([]);
  const [newCommentText, setNewCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [uploadingProofKey, setUploadingProofKey] = useState(null);
  const [editingDeadlineTask, setEditingDeadlineTask] = useState(null);
  const [newDeadlineDate, setNewDeadlineDate] = useState('');
  const [newDeadlineTime, setNewDeadlineTime] = useState('18:00');
  const [reopenReason, setReopenReason] = useState('');

  // Task Creation Modal state
  const [showTaskModal, setShowTaskModal] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [taskForm, setTaskForm] = useState({
    title: '',
    description: '',
    priority: 'normal',
    cadence: 'adhoc',
    due_date: new Date().toISOString().slice(0, 10),
    due_time: '18:00',
    assigned_type: 'individual',
    assigned_employee_id: '',
    assigned_employee_ids: [],
    assigned_department: '',
    subtasks: [{ id: 'sub_1', title: '', completed: false }],
    mandatory_proofs: []
  });

  // Checklists State
  const [runs, setRuns] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [selectedRun, setSelectedRun] = useState(null);
  const [runResponses, setRunResponses] = useState({});
  const [uploadingChecklistPhoto, setUploadingChecklistPhoto] = useState(null);
  const [reviewingRun, setReviewingRun] = useState(null);
  const [recheckNote, setRecheckNote] = useState('');

  // Common Context
  const [departments, setDepartments] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [currentUserProfile, setCurrentUserProfile] = useState(null);
  const [currentEmployee, setCurrentEmployee] = useState(null);
  const [isManager, setIsManager] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    loadAllData();
  }, []);

  async function loadAllData() {
    setLoading(true);
    setError('');

    // 1. User profile
    const { data: { user } } = await supabase.auth.getUser();
    setCurrentUser(user);

    if (user) {
      const { data: profile } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
      setCurrentUserProfile(profile);

      const privileged = profile?.is_super_admin || profile?.role === 'admin' || profile?.role === 'super_admin' || profile?.role === 'department_head' || profile?.role === 'hr_manager' || profile?.permissions?.manage_users || profile?.permissions?.view_employees;
      setIsManager(!!privileged);

      const { data: emp } = await supabase.from('employees').select('*').ilike('email', user.email).maybeSingle();
      setCurrentEmployee(emp);
    }

    // 2. Fetch departments & employees
    const { data: depts } = await supabase.from('departments').select('name').order('name');
    setDepartments((depts || []).map(d => d.name));

    const { data: emps } = await supabase.from('employees').select('employee_id, name, department, designation').in('status', EMPLOYED_STATUSES);
    setEmployees(emps || []);

    // 3. Sync & load checklists
    await syncChecklistRuns(supabase);

    const { data: runList } = await supabase
      .from('checklist_runs')
      .select('*, checklist_templates(*)')
      .order('due_at', { ascending: false });
    setRuns(runList || []);

    const { data: tmpls } = await supabase.from('checklist_templates').select('*').order('id', { ascending: false });
    setTemplates(tmpls || []);

    // 4. Load tasks & evaluate overdue status
    await evaluateAndLoadTasks();

    setLoading(false);
  }

  async function evaluateAndLoadTasks() {
    const { data: taskList, error: tErr } = await supabase
      .from('tasks')
      .select('*')
      .order('due_date', { ascending: true })
      .order('due_time', { ascending: true });

    if (tErr) {
      setError(tErr.message);
      return;
    }

    const now = new Date();
    const updatedTasks = [];

    for (const t of taskList || []) {
      const dueDateTime = new Date(`${t.due_date}T${t.due_time || '23:59:00'}`);
      const isPast = now.getTime() > dueDateTime.getTime();

      if (isPast && t.status !== 'completed' && t.status !== 'overdue') {
        await supabase.from('tasks').update({ status: 'overdue', is_overdue: true }).eq('id', t.id);
        t.status = 'overdue';
        t.is_overdue = true;
      }
      updatedTasks.push(t);
    }

    setTasks(updatedTasks);
  }

  // Load task comments & audit log on expand
  async function handleExpandTask(taskId) {
    if (expandedTaskId === taskId) {
      setExpandedTaskId(null);
      return;
    }

    setExpandedTaskId(taskId);
    setError('');

    const { data: comments } = await supabase
      .from('task_comments')
      .select('*')
      .eq('task_id', taskId)
      .order('created_at', { ascending: true });
    setSelectedTaskComments(comments || []);

    const { data: audit } = await supabase
      .from('task_audit_logs')
      .select('*')
      .eq('task_id', taskId)
      .order('created_at', { ascending: false });
    setSelectedTaskAudit(audit || []);
  }

  // Send a comment in task thread
  async function handleSendComment(taskId) {
    if (!newCommentText.trim()) return;

    setSendingComment(true);
    const author = currentEmployee?.name || currentUserProfile?.display_name || currentUser?.email?.split('@')[0] || 'User';
    const role = isManager ? 'Management' : 'Staff';

    const { data: newComm, error: cErr } = await supabase
      .from('task_comments')
      .insert([{
        task_id: taskId,
        user_id: currentUser?.id,
        author_name: author,
        author_role: role,
        message: newCommentText.trim()
      }])
      .select()
      .single();

    setSendingComment(false);
    if (!cErr && newComm) {
      setSelectedTaskComments(prev => [...prev, newComm]);
      setNewCommentText('');
    }
  }

  // Check off or uncheck subtask
  async function handleToggleSubtask(task, subtaskId) {
    if (task.status === 'completed' && !isManager) return;

    const actor = currentEmployee?.name || currentUserProfile?.display_name || currentUser?.email?.split('@')[0] || 'User';
    const now = new Date().toISOString();

    const updatedSubtasks = (task.subtasks || []).map(st => {
      if (st.id === subtaskId) {
        const nextState = !st.completed;
        return {
          ...st,
          completed: nextState,
          completed_by_id: nextState ? (currentEmployee?.employee_id || currentUser?.id) : null,
          completed_by_name: nextState ? actor : null,
          completed_at: nextState ? now : null
        };
      }
      return st;
    });

    const { error: upErr } = await supabase
      .from('tasks')
      .update({ subtasks: updatedSubtasks, updated_at: now })
      .eq('id', task.id);

    if (!upErr) {
      setTasks(prev => prev.map(t => t.id === task.id ? { ...t, subtasks: updatedSubtasks } : t));

      // Log subtask action
      const changedSt = updatedSubtasks.find(s => s.id === subtaskId);
      await supabase.from('task_audit_logs').insert([{
        task_id: task.id,
        actor_name: actor,
        action: changedSt?.completed ? 'Checked subtask' : 'Unchecked subtask',
        details: `"${changedSt?.title}" marked ${changedSt?.completed ? 'Done' : 'Incomplete'}`
      }]);

      const { data: audit } = await supabase.from('task_audit_logs').select('*').eq('task_id', task.id).order('created_at', { ascending: false });
      setSelectedTaskAudit(audit || []);
    }
  }

  // Upload mandatory deliverable / proof (PDF scan or Camera photo)
  async function handleUploadTaskProof(task, proofId, file) {
    if (!file) return;
    setUploadingProofKey(proofId);

    const ext = file.name.split('.').pop() || 'file';
    const path = `task_deliverables/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

    const { data: uploadData, error: uploadErr } = await supabase.storage
      .from('documents')
      .upload(path, file, { cacheControl: '3600', upsert: true });

    setUploadingProofKey(null);

    if (uploadErr) {
      setError(`Failed to upload deliverable: ${uploadErr.message}`);
      return;
    }

    const { data: signed } = await supabase.storage.from('documents').createSignedUrl(uploadData.path, 31536000);
    const actor = currentEmployee?.name || currentUserProfile?.display_name || currentUser?.email?.split('@')[0] || 'User';
    const now = new Date().toISOString();

    const updatedProofs = (task.mandatory_proofs || []).map(p => {
      if (p.id === proofId) {
        return {
          ...p,
          file_url: signed?.signedUrl || uploadData.path,
          file_name: file.name,
          submitted_by_name: actor,
          submitted_at: now
        };
      }
      return p;
    });

    const { error: upErr } = await supabase
      .from('tasks')
      .update({ mandatory_proofs: updatedProofs, updated_at: now })
      .eq('id', task.id);

    if (!upErr) {
      setTasks(prev => prev.map(t => t.id === task.id ? { ...t, mandatory_proofs: updatedProofs } : t));

      await supabase.from('task_audit_logs').insert([{
        task_id: task.id,
        actor_name: actor,
        action: 'Uploaded deliverable',
        details: `Attached file "${file.name}" for deliverable item`
      }]);

      const { data: audit } = await supabase.from('task_audit_logs').select('*').eq('task_id', task.id).order('created_at', { ascending: false });
      setSelectedTaskAudit(audit || []);
    }
  }

  // Start Task (Move to in_progress)
  async function handleStartTask(task) {
    const actor = currentEmployee?.name || currentUserProfile?.display_name || currentUser?.email?.split('@')[0] || 'User';
    const now = new Date().toISOString();

    const { error: upErr } = await supabase
      .from('tasks')
      .update({ status: 'in_progress', updated_at: now })
      .eq('id', task.id);

    if (!upErr) {
      setTasks(prev => prev.map(t => t.id === task.id ? { ...t, status: 'in_progress' } : t));
      await supabase.from('task_audit_logs').insert([{
        task_id: task.id,
        actor_name: actor,
        action: 'Started task',
        details: 'Moved status to In Progress'
      }]);
    }
  }

  // Complete Task
  async function handleCompleteTask(task) {
    // Verify mandatory proofs
    const missingProofs = (task.mandatory_proofs || []).filter(p => p.required && !p.file_url);
    if (missingProofs.length > 0) {
      setError(`Cannot complete task: Please attach required mandatory deliverable(s): ${missingProofs.map(p => p.title).join(', ')}`);
      return;
    }

    const actor = currentEmployee?.name || currentUserProfile?.display_name || currentUser?.email?.split('@')[0] || 'User';
    const now = new Date();
    const dueDateTime = new Date(`${task.due_date}T${task.due_time || '23:59:00'}`);
    const delaySec = Math.max(0, Math.round((now.getTime() - dueDateTime.getTime()) / 1000));
    const isDelayed = delaySec > 0;

    const { error: upErr } = await supabase
      .from('tasks')
      .update({
        status: 'completed',
        completed_at: now.toISOString(),
        completed_by: currentUser?.id,
        completed_by_name: actor,
        delay_seconds: delaySec,
        is_overdue: isDelayed,
        updated_at: now.toISOString()
      })
      .eq('id', task.id);

    if (!upErr) {
      setMessage(`✓ Task marked completed ${isDelayed ? `(Completed with delay of ${formatDelayString(delaySec)})` : '(Completed on time)'}`);
      setTasks(prev => prev.map(t => t.id === task.id ? {
        ...t,
        status: 'completed',
        completed_at: now.toISOString(),
        completed_by_name: actor,
        delay_seconds: delaySec,
        is_overdue: isDelayed
      } : t));

      await supabase.from('task_audit_logs').insert([{
        task_id: task.id,
        actor_name: actor,
        action: 'Completed task',
        details: isDelayed ? `Completed with delay of ${formatDelayString(delaySec)}` : 'Completed on schedule'
      }]);
    }
  }

  // Admin: Reopen Task
  async function handleReopenTask(task) {
    const reason = prompt('Enter reason / feedback for reopening this task:', 'Revisions needed');
    if (reason === null) return;

    const actor = currentEmployee?.name || currentUserProfile?.display_name || currentUser?.email?.split('@')[0] || 'Admin';
    const now = new Date().toISOString();

    const { error: upErr } = await supabase
      .from('tasks')
      .update({
        status: 'in_progress',
        completed_at: null,
        completed_by: null,
        completed_by_name: null,
        updated_at: now
      })
      .eq('id', task.id);

    if (!upErr) {
      setMessage(`Task reopened for revisions`);
      setTasks(prev => prev.map(t => t.id === task.id ? { ...t, status: 'in_progress', completed_at: null } : t));

      await supabase.from('task_audit_logs').insert([{
        task_id: task.id,
        actor_name: actor,
        action: 'Reopened task',
        details: `Reason: ${reason}`
      }]);
    }
  }

  // Admin: Edit Deadline
  async function handleSaveDeadline(e) {
    e.preventDefault();
    if (!editingDeadlineTask) return;

    const actor = currentEmployee?.name || currentUserProfile?.display_name || currentUser?.email?.split('@')[0] || 'Admin';
    const now = new Date().toISOString();

    const { error: upErr } = await supabase
      .from('tasks')
      .update({
        due_date: newDeadlineDate,
        due_time: newDeadlineTime || '23:59:00',
        status: 'in_progress',
        is_overdue: false,
        updated_at: now
      })
      .eq('id', editingDeadlineTask.id);

    if (!upErr) {
      setMessage(`✓ Deadline updated to ${newDeadlineDate} ${newDeadlineTime}`);
      setTasks(prev => prev.map(t => t.id === editingDeadlineTask.id ? { ...t, due_date: newDeadlineDate, due_time: newDeadlineTime, is_overdue: false } : t));

      await supabase.from('task_audit_logs').insert([{
        task_id: editingDeadlineTask.id,
        actor_name: actor,
        action: 'Extended deadline',
        details: `New deadline set to ${newDeadlineDate} ${newDeadlineTime}`
      }]);

      setEditingDeadlineTask(null);
    }
  }

  // Create / Save Delegated Task
  async function handleSaveNewTask(e) {
    e.preventDefault();
    if (!taskForm.title.trim()) {
      setError('Task title is required.');
      return;
    }

    setLoading(true);
    setError('');

    const payload = {
      title: taskForm.title.trim(),
      description: taskForm.description.trim(),
      priority: taskForm.priority,
      cadence: taskForm.cadence,
      due_date: taskForm.due_date,
      due_time: taskForm.due_time || '18:00:00',
      assigned_type: taskForm.assigned_type,
      assigned_department: taskForm.assigned_type === 'department' ? (taskForm.assigned_department || null) : null,
      assigned_employee_id: taskForm.assigned_type === 'individual' ? (taskForm.assigned_employee_id || null) : null,
      assigned_employee_ids: taskForm.assigned_type === 'group' ? (taskForm.assigned_employee_ids || []) : [],
      subtasks: taskForm.subtasks.filter(s => s.title.trim()),
      mandatory_proofs: taskForm.mandatory_proofs.filter(p => p.title.trim()),
      created_by: currentUser?.email || 'admin',
      updated_at: new Date().toISOString()
    };

    const { data: created, error: insErr } = await supabase
      .from('tasks')
      .insert([payload])
      .select()
      .single();

    setLoading(false);
    if (insErr) {
      setError(insErr.message);
    } else {
      setMessage('✓ Delegated task assigned successfully');
      setShowTaskModal(false);

      await supabase.from('task_audit_logs').insert([{
        task_id: created.id,
        actor_name: currentUserProfile?.display_name || currentUser?.email || 'Admin',
        action: 'Created task',
        details: `Assigned task with deadline ${created.due_date}`
      }]);

      loadAllData();
    }
  }

  // Chronologically Sorted Tasks
  const sortedAndFilteredTasks = useMemo(() => {
    let list = tasks.filter(t => {
      // User assignment filter for non-managers
      if (!isManager && currentEmployee) {
        if (t.assigned_type === 'individual' && t.assigned_employee_id !== currentEmployee.employee_id) return false;
        if (t.assigned_type === 'group' && Array.isArray(t.assigned_employee_ids) && !t.assigned_employee_ids.includes(currentEmployee.employee_id)) return false;
        if (t.assigned_type === 'department' && t.assigned_department && t.assigned_department !== currentEmployee.department) return false;
      }

      // Tab filter
      if (taskFilter === 'my' && currentEmployee) {
        const isAssigned = (t.assigned_type === 'individual' && t.assigned_employee_id === currentEmployee.employee_id) ||
          (t.assigned_type === 'group' && (t.assigned_employee_ids || []).includes(currentEmployee.employee_id));
        if (!isAssigned) return false;
      }
      if (taskFilter === 'overdue' && t.status !== 'overdue') return false;
      if (taskFilter === 'completed' && t.status !== 'completed') return false;
      if (taskFilter === 'all' && t.status === 'completed') return true;

      // Priority filter
      if (taskPriorityFilter !== 'all' && t.priority !== taskPriorityFilter) return false;

      // Search query
      if (!taskSearch.trim()) return true;
      const q = taskSearch.toLowerCase();
      return t.title.toLowerCase().includes(q) || (t.description || '').toLowerCase().includes(q) || (t.assigned_department || '').toLowerCase().includes(q);
    });

    // Chronological Sort:
    // 1. Overdue on top
    // 2. Assigned / In Progress / Reopened sorted by earliest due date
    // 3. Completed at the bottom
    list.sort((a, b) => {
      if (a.status === 'overdue' && b.status !== 'overdue') return -1;
      if (b.status === 'overdue' && a.status !== 'overdue') return 1;

      if (a.status === 'completed' && b.status !== 'completed') return 1;
      if (b.status === 'completed' && a.status !== 'completed') return -1;

      const dateA = new Date(`${a.due_date}T${a.due_time || '23:59:00'}`).getTime();
      const dateB = new Date(`${b.due_date}T${b.due_time || '23:59:00'}`).getTime();
      return dateA - dateB;
    });

    return list;
  }, [tasks, taskFilter, taskPriorityFilter, taskSearch, isManager, currentEmployee]);

  // Overall Today's Action Summary (Requirement #12)
  const todayStr = new Date().toISOString().slice(0, 10);
  const tasksDueToday = tasks.filter(t => t.due_date === todayStr && t.status !== 'completed').length;
  const checklistsDueToday = runs.filter(r => ['pending', 'recheck_requested'].includes(r.status)).length;
  const totalOverdueItems = tasks.filter(t => t.status === 'overdue').length + runs.filter(r => r.status === 'overdue').length;

  return (
    <div className="max-w-3xl mx-auto pb-10">
      {/* **The way back to the toolbox**, where every tool an employee uses is
          listed. The tool still lives in Operations; this is the front door. */}
      <a href="/tools" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5 mb-3">
        ← Tools
      </a>

      {/* Top Main Navigation / Bifurcation Header */}
      <div className="page-head">
        <div>
          <h1 className="page-title">Operations & Accountability Hub</h1>
          <p className="page-purpose">
            Manage delegated tasks, compliance licenses, and daily shift operational checklists.
          </p>
        </div>

        {isManager && (
          <div className="flex gap-2">
            <button
              onClick={() => setShowTaskModal(true)}
              className="btn-primary px-4 py-2 text-sm"
            >
              Delegate New Task
            </button>
          </div>
        )}
      </div>

      {/* Requirement #12: Top Quick Action Summary Banner */}
      <div className="panel px-4 py-3.5 mb-5 flex justify-between items-center flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <div>
            <div className="text-sm font-medium text-ink">
              Today's Action Summary
            </div>
            <div className="text-sm text-ink-soft mt-0.5">
              <strong>{tasksDueToday}</strong> Delegated Task{tasksDueToday !== 1 ? 's' : ''} & <strong>{checklistsDueToday}</strong> Shift Checklist{checklistsDueToday !== 1 ? 's' : ''} Due Today
            </div>
          </div>
        </div>

        <div>
          {totalOverdueItems > 0 ? (
            <span className="pill-bad text-sm">
              {totalOverdueItems} Past Due / Overdue
            </span>
          ) : (
            <span className="pill-good text-sm">
              ✓ All Schedules on Track
            </span>
          )}
        </div>
      </div>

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

      {/* Main Section Switcher: Delegated Tasks vs Shift Checklists */}
      <div className="flex gap-2.5 border-b border-rule mb-5">
        <button
          onClick={() => setHubSection('tasks')}
          className={`px-1 pb-2.5 pt-1 text-sm font-medium border-b-2 -mb-px transition-colors ${
            hubSection === 'tasks'
              ? 'border-accent text-ink'
              : 'border-transparent text-ink-muted hover:text-ink-soft'
          }`}
        >
          Delegated Action Tasks ({tasks.filter(t => t.status !== 'completed').length})
        </button>

        <button
          onClick={() => setHubSection('checklists')}
          className={`px-1 pb-2.5 pt-1 text-sm font-medium border-b-2 -mb-px transition-colors ${
            hubSection === 'checklists'
              ? 'border-accent text-ink'
              : 'border-transparent text-ink-muted hover:text-ink-soft'
          }`}
        >
          Shift Checklists ({runs.filter(r => ['pending', 'overdue', 'recheck_requested'].includes(r.status)).length})
        </button>
      </div>

      {/* ========================================================================= */}
      {/* SECTION 1: DELEGATED TASKS & ACCOUNTABILITY                               */}
      {/* ========================================================================= */}
      {hubSection === 'tasks' && (
        <div>
          {/* Task Filters & Search */}
          <div className="panel p-3.5 mb-4 flex gap-2.5 flex-wrap items-center justify-between">
            <div className="flex gap-1.5 flex-wrap">
              <button
                onClick={() => setTaskFilter('all')}
                className={taskFilter === 'all'
                  ? 'pill bg-ink text-surface'
                  : 'pill pill-quiet'}
              >
                All Tasks
              </button>
              <button
                onClick={() => setTaskFilter('my')}
                className={taskFilter === 'my'
                  ? 'pill bg-ink text-surface'
                  : 'pill pill-quiet'}
              >
                Assigned to Me
              </button>
              <button
                onClick={() => setTaskFilter('overdue')}
                className={taskFilter === 'overdue'
                  ? 'pill bg-ink text-surface'
                  : 'pill pill-quiet'}
              >
                Overdue
              </button>
              <button
                onClick={() => setTaskFilter('completed')}
                className={taskFilter === 'completed'
                  ? 'pill bg-ink text-surface'
                  : 'pill pill-quiet'}
              >
                Completed
              </button>
            </div>

            <div className="flex gap-2 items-center flex-1 max-w-[400px] min-w-[240px]">
              <input
                type="text"
                placeholder="Search tasks, subtasks..."
                value={taskSearch}
                onChange={e => setTaskSearch(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-control border border-rule text-sm"
              />
              <select
                value={taskPriorityFilter}
                onChange={e => setTaskPriorityFilter(e.target.value)}
                className="btn-secondary text-xs"
              >
                <option value="all">All Priorities</option>
                <option value="urgent">Urgent</option>
                <option value="high">High</option>
                <option value="normal">Normal</option>
              </select>
            </div>
          </div>

          {/* Chronological Tasks List */}
          {loading ? (
            <div className="bg-surface p-10 text-center rounded-card text-ink-muted">
              Loading delegated tasks...
            </div>
          ) : sortedAndFilteredTasks.length === 0 ? (
            <div className="bg-surface p-12 text-center rounded-card border border-rule text-ink-muted">
              <div className="font-medium text-ink text-base">No pending delegated tasks</div>
              <div className="text-sm mt-1">All action items are up to date.</div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {sortedAndFilteredTasks.map(task => {
                const isOverdue = task.status === 'overdue';
                const isCompleted = task.status === 'completed';
                const isExpanded = expandedTaskId === task.id;

                const subtasksList = task.subtasks || [];
                const completedSubtasksCount = subtasksList.filter(s => s.completed).length;
                const progressPct = subtasksList.length > 0 ? Math.round((completedSubtasksCount / subtasksList.length) * 100) : isCompleted ? 100 : 0;

                // Priority — a status, so it carries the house status colours.
                // Normal is not a status, so it stays quiet.
                const priorityBadge =
                  task.priority === 'urgent' ? { cls: 'pill-bad text-[10px]', label: 'URGENT' } :
                  task.priority === 'high' ? { cls: 'pill-warn text-[10px]', label: 'HIGH' } :
                  { cls: 'pill-quiet text-[10px]', label: 'NORMAL' };

                // Assignment Label
                const assigneeText =
                  task.assigned_type === 'individual' && task.assigned_employee_id ? `${employees.find(e => e.employee_id === task.assigned_employee_id)?.name || task.assigned_employee_id}` :
                  task.assigned_type === 'group' ? `Group (${(task.assigned_employee_ids || []).length} Staff)` :
                  task.assigned_type === 'department' ? `${task.assigned_department || 'Department'}` :
                  'All Staff';

                return (
                  <div
                    key={task.id}
                    className={`rounded-card overflow-hidden transition-colors ${
                      isOverdue
                        ? 'border border-bad/40 bg-bad-wash'
                        : isCompleted
                          ? 'border border-rule bg-page'
                          : 'border border-rule bg-surface'
                    }`}
                  >
                    {/* Task Card Header (Click to Expand) */}
                    <div
                      onClick={() => handleExpandTask(task.id)}
                      className="px-4 py-3.5 cursor-pointer flex justify-between items-center flex-wrap gap-3 select-none"
                    >
                      <div className="flex items-start gap-3 flex-1 min-w-[260px]">
                        <div className="mt-0.5">
                          <span className={priorityBadge.cls}>
                            {priorityBadge.label}
                          </span>
                        </div>

                        <div>
                          <div className={`font-semibold text-[15px] ${isCompleted ? 'text-ink-muted line-through' : 'text-ink'}`}>
                            {task.title}
                          </div>
                          <div className="text-xs text-ink-muted mt-0.5 flex gap-2.5 items-center">
                            <span>{assigneeText}</span>
                            <span>•</span>
                            <span className={isOverdue ? 'text-bad font-semibold' : isCompleted ? 'text-good font-semibold' : 'text-ink-soft font-semibold'}>
                              {isOverdue ? `Overdue (Due ${task.due_date})` : isCompleted ? `✓ Done on ${task.completed_at ? new Date(task.completed_at).toLocaleDateString() : '—'}` : `Due by ${task.due_date} ${task.due_time || ''}`}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Progress Bar & Subtasks summary */}
                      <div className="flex items-center gap-3.5">
                        {subtasksList.length > 0 && (
                          <div className="min-w-[120px] text-right">
                            <div className="text-2xs font-medium text-ink-soft mb-1">
                              {completedSubtasksCount} / {subtasksList.length} subtasks ({progressPct}%)
                            </div>
                            <div className="meter w-[120px]">
                              <div
                                className={progressPct === 100 ? 'meter-fill bg-good' : 'meter-fill bg-accent'}
                                style={{ width: `${progressPct}%` }}
                              />
                            </div>
                          </div>
                        )}

                        <span
                          className={`text-xs text-ink-muted transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`}
                        >
                          ▼
                        </span>
                      </div>
                    </div>

                    {/* Task Expanded Body */}
                    {isExpanded && (
                      <div className="px-4 pb-4 pt-0 border-t border-rule-soft">
                        {/* Description */}
                        {task.description && (
                          <div className="bg-page p-3 rounded-control text-sm text-ink-soft mt-3 leading-relaxed">
                            {task.description}
                          </div>
                        )}

                        {/* Subtasks Interactive Checklist */}
                        {subtasksList.length > 0 && (
                          <div className="mt-3.5">
                            <div className="text-sm font-medium text-ink mb-2">
                              Subtasks & Milestones:
                            </div>
                            <div className="flex flex-col gap-1.5">
                              {subtasksList.map(st => (
                                <label
                                  key={st.id}
                                  className={`flex items-center gap-2.5 px-2.5 py-2 rounded-control ${
                                    st.completed
                                      ? 'bg-good-wash border border-good/30'
                                      : 'bg-surface border border-rule-soft'
                                  } ${isCompleted && !isManager ? 'cursor-default' : 'cursor-pointer'}`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={!!st.completed}
                                    disabled={isCompleted && !isManager}
                                    onChange={() => handleToggleSubtask(task, st.id)}
                                    className="w-4 h-4 cursor-pointer accent-accent"
                                  />
                                  <div className="flex-1">
                                    <span className={`text-[13px] font-medium ${st.completed ? 'text-good line-through' : 'text-ink'}`}>
                                      {st.title}
                                    </span>
                                    {st.completed_by_name && (
                                      <span className="text-2xs text-good ml-2">
                                        (✓ Completed by {st.completed_by_name} at {new Date(st.completed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})
                                      </span>
                                    )}
                                  </div>
                                </label>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Mandatory Deliverables & Proofs */}
                        {(task.mandatory_proofs || []).length > 0 && (
                          <div className="mt-3.5 bg-page border border-rule-soft p-3 rounded-card">
                            <div className="text-sm font-medium text-ink mb-2">
                              Mandatory Deliverables / Proof Attachments:
                            </div>
                            <div className="flex flex-col gap-2">
                              {(task.mandatory_proofs || []).map(proof => (
                                <div key={proof.id} className="flex justify-between items-center bg-surface px-3 py-2 rounded-control border border-rule">
                                  <div>
                                    <span className="text-sm font-medium text-ink">
                                      {proof.title} {proof.required && <span className="text-bad">*</span>}
                                    </span>
                                    {proof.file_name && (
                                      <div className="text-2xs text-good mt-0.5">
                                        ✓ Attached: <strong>{proof.file_name}</strong> (by {proof.submitted_by_name})
                                      </div>
                                    )}
                                  </div>

                                  <div>
                                    {proof.file_url ? (
                                      <a
                                        href={proof.file_url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="bg-page border border-rule px-2.5 py-1 rounded-control no-underline text-xs font-medium text-accent"
                                      >
                                        View File →
                                      </a>
                                    ) : (
                                      <label className="btn-primary px-3 py-1 text-xs">
                                        {uploadingProofKey === proof.id ? 'Uploading...' : proof.proof_type === 'photo' ? 'Capture Photo' : 'Upload PDF / File'}
                                        <input
                                          type="file"
                                          accept={proof.proof_type === 'pdf' ? '.pdf' : 'image/*'}
                                          capture={proof.proof_type === 'photo' ? 'environment' : undefined}
                                          disabled={uploadingProofKey === proof.id}
                                          onChange={e => handleUploadTaskProof(task, proof.id, e.target.files?.[0])}
                                          className="hidden"
                                        />
                                      </label>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Comments & Discussion Thread */}
                        <div className="mt-4 border-t border-rule pt-3.5">
                          <div className="text-sm font-medium text-ink mb-2">
                            Discussion & Updates:
                          </div>

                          <div className="max-h-[180px] overflow-y-auto flex flex-col gap-1.5 mb-2.5">
                            {selectedTaskComments.length === 0 ? (
                              <div className="text-xs text-ink-muted italic">No comments yet. Type a message below.</div>
                            ) : (
                              selectedTaskComments.map(c => (
                                <div key={c.id} className="bg-page px-2.5 py-1.5 rounded-control text-xs">
                                  <span className={`font-semibold ${c.author_role === 'Management' ? 'text-accent' : 'text-ink-soft'}`}>
                                    {c.author_name} ({c.author_role}):
                                  </span>{' '}
                                  <span className="text-ink">{c.message}</span>
                                  <span className="text-2xs text-ink-muted ml-2">
                                    {new Date(c.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                  </span>
                                </div>
                              ))
                            )}
                          </div>

                          <div className="flex gap-2">
                            <input
                              type="text"
                              placeholder="Write a comment or status note..."
                              value={newCommentText}
                              onChange={e => setNewCommentText(e.target.value)}
                              onKeyDown={e => { if (e.key === 'Enter') handleSendComment(task.id); }}
                              className="flex-1 px-2.5 py-1.5 rounded-control border border-rule text-sm"
                            />
                            <button
                              type="button"
                              onClick={() => handleSendComment(task.id)}
                              disabled={sendingComment || !newCommentText.trim()}
                              className="btn-primary px-4 py-1.5 text-sm"
                            >
                              Send
                            </button>
                          </div>
                        </div>

                        {/* Activity Audit Log */}
                        {selectedTaskAudit.length > 0 && (
                          <div className="mt-3.5 pt-2.5 border-t border-dashed border-rule-soft">
                            <div className="text-2xs font-medium text-ink-muted uppercase mb-1">
                              Activity Audit Trail
                            </div>
                            <div className="text-[11px] text-ink-muted flex flex-col gap-0.5">
                              {selectedTaskAudit.slice(0, 4).map(a => (
                                <div key={a.id}>
                                  • {new Date(a.created_at).toLocaleDateString()} {new Date(a.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} — <strong>{a.actor_name}</strong>: {a.action} {a.details ? `(${a.details})` : ''}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Bottom Action Buttons */}
                        <div className="mt-4 pt-3 border-t border-rule flex justify-between items-center flex-wrap gap-2.5">
                          <div>
                            {isManager && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDeadlineTask(task);
                                  setNewDeadlineDate(task.due_date);
                                  setNewDeadlineTime(task.due_time?.slice(0, 5) || '18:00');
                                }}
                                className="border border-rule px-3 py-1.5 rounded-control text-xs text-ink-soft cursor-pointer font-medium"
                              >
                                Edit Deadline
                              </button>
                            )}
                          </div>

                          <div className="flex gap-2">
                            {task.status === 'assigned' && (
                              <button
                                type="button"
                                onClick={() => handleStartTask(task)}
                                className="btn-primary px-4 py-2 text-sm"
                              >
                                ▶ Start Task (In Progress)
                              </button>
                            )}

                            {(task.status === 'in_progress' || task.status === 'assigned' || task.status === 'overdue' || task.status === 'reopened') && (
                              <button
                                type="button"
                                onClick={() => handleCompleteTask(task)}
                                className="btn-primary px-5 py-2 text-sm"
                              >
                                ✓ Mark as Completed
                              </button>
                            )}

                            {isCompleted && isManager && (
                              <button
                                type="button"
                                onClick={() => handleReopenTask(task)}
                                className="btn-primary px-4 py-2 text-sm"
                              >
                                Reopen Task for Revisions
                              </button>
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
      )}

      {/* ========================================================================= */}
      {/* SECTION 2: SHIFT CHECKLISTS (INTEGRATED)                                  */}
      {/* ========================================================================= */}
      {hubSection === 'checklists' && (
        <div>
          <div className="flex justify-between items-center mb-3.5">
            <div className="text-sm font-medium text-ink">
              Active Station & Shift Checklists
            </div>
            <a
              href="/checklists"
              className="text-accent text-sm font-medium no-underline"
            >
              Open Dedicated Checklists View →
            </a>
          </div>

          <div className="grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-3">
            {runs.filter(r => ['pending', 'overdue', 'recheck_requested'].includes(r.status)).map(run => (
              <div
                key={run.id}
                className={`rounded-card p-4 flex flex-col justify-between gap-3 ${
                  run.status === 'overdue'
                    ? 'border border-bad/40 bg-bad-wash'
                    : 'border border-rule bg-surface'
                }`}
              >
                <div>
                  <span className={run.status === 'overdue' ? 'pill-bad text-[11px]' : 'pill-good text-[11px]'}>
                    {run.status === 'overdue' ? 'Overdue' : 'Current Shift'}
                  </span>
                  <h3 className="mt-1.5 mb-0.5 text-sm font-medium text-ink">
                    {run.title}
                  </h3>
                  <div className="text-xs text-ink-muted">
                    {run.department || 'All Staff'} • Due {new Date(run.due_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>

                <a
                  href="/checklists"
                  className="btn-primary w-full justify-center text-sm"
                >
                  Start Checklist →
                </a>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MODAL: CREATE DELEGATED TASK */}
      {showTaskModal && (
        <div className="fixed inset-0 bg-black/60 z-[1100] flex items-center justify-center p-3">
          <div className="bg-surface rounded-card max-w-xl w-full max-h-[92vh] overflow-y-auto p-6">
            <div className="flex justify-between items-center mb-4">
              <h2 className="m-0 text-lg font-medium text-ink">
                Delegate New Task
              </h2>
              <button
                onClick={() => setShowTaskModal(false)}
                className="text-xl cursor-pointer text-ink-muted"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveNewTask} className="flex flex-col gap-3.5">
              <div>
                <label className="block text-sm font-medium text-ink-soft mb-1">
                  Task Title *
                </label>
                <input
                  type="text"
                  placeholder="e.g. Renew FSSAI License & Display Board"
                  value={taskForm.title}
                  onChange={e => setTaskForm({ ...taskForm, title: e.target.value })}
                  required
                  className="w-full px-3 py-2 rounded-control border border-rule text-sm"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-ink-soft mb-1">
                  Detailed Description & Instructions
                </label>
                <textarea
                  rows={3}
                  placeholder="Provide any instructions, requirements, or reference details..."
                  value={taskForm.description}
                  onChange={e => setTaskForm({ ...taskForm, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-control border border-rule text-sm"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-sm font-medium text-ink-soft mb-1">
                    Priority
                  </label>
                  <select
                    value={taskForm.priority}
                    onChange={e => setTaskForm({ ...taskForm, priority: e.target.value })}
                    className="btn-secondary text-sm"
                  >
                    <option value="urgent">Urgent</option>
                    <option value="high">High</option>
                    <option value="normal">Normal</option>
                    <option value="low">Low</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-ink-soft mb-1">
                    Due Date *
                  </label>
                  <input
                    type="date"
                    value={taskForm.due_date}
                    onChange={e => setTaskForm({ ...taskForm, due_date: e.target.value })}
                    required
                    className="w-full px-2.5 py-2 rounded-control border border-rule text-sm"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-ink-soft mb-1">
                    Due Time
                  </label>
                  <input
                    type="time"
                    value={taskForm.due_time}
                    onChange={e => setTaskForm({ ...taskForm, due_time: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-control border border-rule text-sm"
                  />
                </div>
              </div>

              {/* Assignment Controls */}
              <div className="bg-page p-3 rounded-card border border-rule-soft">
                <label className="block text-sm font-medium text-ink mb-1.5">
                  Assign Task To
                </label>

                <div className="flex gap-3 mb-2.5 flex-wrap">
                  <label className="flex items-center gap-1.5 text-sm cursor-pointer">
                    <input
                      className="accent-accent" type="radio"
                      name="task_assigned_type"
                      value="individual"
                      checked={taskForm.assigned_type === 'individual'}
                      onChange={() => setTaskForm({ ...taskForm, assigned_type: 'individual' })}
                    />
                    <span>Single Employee</span>
                  </label>

                  <label className="flex items-center gap-1.5 text-sm cursor-pointer">
                    <input
                      className="accent-accent" type="radio"
                      name="task_assigned_type"
                      value="group"
                      checked={taskForm.assigned_type === 'group'}
                      onChange={() => setTaskForm({ ...taskForm, assigned_type: 'group' })}
                    />
                    <span>Group of Staff</span>
                  </label>

                  <label className="flex items-center gap-1.5 text-sm cursor-pointer">
                    <input
                      className="accent-accent" type="radio"
                      name="task_assigned_type"
                      value="department"
                      checked={taskForm.assigned_type === 'department'}
                      onChange={() => setTaskForm({ ...taskForm, assigned_type: 'department' })}
                    />
                    <span>Department</span>
                  </label>
                </div>

                {taskForm.assigned_type === 'individual' && (
                  <select
                    value={taskForm.assigned_employee_id}
                    onChange={e => setTaskForm({ ...taskForm, assigned_employee_id: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-control border border-rule text-sm bg-surface"
                  >
                    <option value="">-- Choose Employee --</option>
                    {employees.map(e => (
                      <option key={e.employee_id} value={e.employee_id}>{e.name} ({e.department} • {e.designation})</option>
                    ))}
                  </select>
                )}

                {taskForm.assigned_type === 'department' && (
                  <select
                    value={taskForm.assigned_department}
                    onChange={e => setTaskForm({ ...taskForm, assigned_department: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-control border border-rule text-sm bg-surface"
                  >
                    <option value="">-- Choose Department --</option>
                    {departments.map(d => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                )}

                {taskForm.assigned_type === 'group' && (
                  <div className="max-h-[130px] overflow-y-auto border border-rule rounded-control p-2 bg-surface grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-1.5">
                    {employees.map(emp => {
                      const isChecked = (taskForm.assigned_employee_ids || []).includes(emp.employee_id);
                      return (
                        <label key={emp.employee_id} className="flex items-center gap-1.5 text-xs cursor-pointer">
                          <input
                            className="accent-accent" type="checkbox"
                            checked={isChecked}
                            onChange={e => {
                              const current = new Set(taskForm.assigned_employee_ids || []);
                              if (e.target.checked) current.add(emp.employee_id);
                              else current.delete(emp.employee_id);
                              setTaskForm({ ...taskForm, assigned_employee_ids: Array.from(current) });
                            }}
                          />
                          <span>{emp.name}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Subtasks Builder */}
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label className="text-sm font-medium text-ink-soft">
                    Subtasks / Milestone Steps
                  </label>
                  <button
                    type="button"
                    onClick={() => setTaskForm({
                      ...taskForm,
                      subtasks: [...taskForm.subtasks, { id: `sub_${Date.now()}`, title: '', completed: false }]
                    })}
                    className="btn-quiet px-2 py-0.5 rounded-control text-2xs font-medium cursor-pointer"
                  >
                    + Add Step
                  </button>
                </div>

                <div className="flex flex-col gap-1.5">
                  {taskForm.subtasks.map((st, i) => (
                    <div key={st.id || i} className="flex gap-2 items-center">
                      <input
                        type="text"
                        placeholder={`Step ${i + 1} (e.g. FSSAI state license scan)`}
                        value={st.title}
                        onChange={e => {
                          const updated = [...taskForm.subtasks];
                          updated[i].title = e.target.value;
                          setTaskForm({ ...taskForm, subtasks: updated });
                        }}
                        className="flex-1 px-2.5 py-1.5 rounded-control border border-rule text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const updated = [...taskForm.subtasks];
                          updated.splice(i, 1);
                          setTaskForm({ ...taskForm, subtasks: updated });
                        }}
                        className="text-bad cursor-pointer text-xs"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Mandatory Deliverables Builder */}
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label className="text-sm font-medium text-ink-soft">
                    Mandatory Proofs / Deliverables (PDFs / Photos)
                  </label>
                  <button
                    type="button"
                    onClick={() => setTaskForm({
                      ...taskForm,
                      mandatory_proofs: [...taskForm.mandatory_proofs, { id: `proof_${Date.now()}`, title: '', proof_type: 'pdf', required: true }]
                    })}
                    className="btn-quiet px-2 py-0.5 rounded-control text-2xs font-medium cursor-pointer"
                  >
                    + Add Required File
                  </button>
                </div>

                <div className="flex flex-col gap-1.5">
                  {taskForm.mandatory_proofs.map((pr, i) => (
                    <div key={pr.id || i} className="flex gap-2 items-center">
                      <input
                        type="text"
                        placeholder="Deliverable Name (e.g. FSSAI Certificate Scan)"
                        value={pr.title}
                        onChange={e => {
                          const updated = [...taskForm.mandatory_proofs];
                          updated[i].title = e.target.value;
                          setTaskForm({ ...taskForm, mandatory_proofs: updated });
                        }}
                        className="flex-1 px-2.5 py-1.5 rounded-control border border-rule text-xs"
                      />
                      <select
                        value={pr.proof_type}
                        onChange={e => {
                          const updated = [...taskForm.mandatory_proofs];
                          updated[i].proof_type = e.target.value;
                          setTaskForm({ ...taskForm, mandatory_proofs: updated });
                        }}
                        className="btn-secondary text-xs"
                      >
                        <option value="pdf">PDF Document</option>
                        <option value="photo">Camera Photo</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          const updated = [...taskForm.mandatory_proofs];
                          updated.splice(i, 1);
                          setTaskForm({ ...taskForm, mandatory_proofs: updated });
                        }}
                        className="text-bad cursor-pointer text-xs"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2.5 mt-3">
                <button
                  type="button"
                  onClick={() => setShowTaskModal(false)}
                  className="btn-secondary px-4 py-2 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary px-5 py-2 text-sm"
                >
                  Delegate Task →
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT DEADLINE */}
      {editingDeadlineTask && (
        <div className="fixed inset-0 bg-black/60 z-[1100] flex items-center justify-center p-3">
          <div className="bg-surface rounded-card max-w-[400px] w-full p-6">
            <h2 className="mb-2.5 text-base font-medium text-ink">
              Edit Task Deadline
            </h2>
            <p className="mb-3.5 text-sm text-ink-muted">
              {editingDeadlineTask.title}
            </p>

            <form onSubmit={handleSaveDeadline} className="flex flex-col gap-3">
              <div>
                <label className="block text-xs font-medium text-ink-soft mb-1">
                  New Due Date
                </label>
                <input
                  type="date"
                  value={newDeadlineDate}
                  onChange={e => setNewDeadlineDate(e.target.value)}
                  required
                  className="w-full px-2.5 py-2 rounded-control border border-rule text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-ink-soft mb-1">
                  New Due Time
                </label>
                <input
                  type="time"
                  value={newDeadlineTime}
                  onChange={e => setNewDeadlineTime(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-control border border-rule text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 mt-2.5">
                <button
                  type="button"
                  onClick={() => setEditingDeadlineTask(null)}
                  className="btn-secondary px-3.5 py-2 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary px-4 py-2 text-xs"
                >
                  Save New Deadline
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function TasksAndChecklistsHubPage() {
  return (
    <Suspense fallback={<div className="p-10 text-center text-ink-muted">Loading tasks and checklists...</div>}>
      <TasksAndChecklistsContent />
    </Suspense>
  );
}
