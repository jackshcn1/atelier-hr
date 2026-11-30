'use client';
import { useState, useEffect } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '../../../../lib/supabaseClient';

/**
 * The line items of an estimate, or of what the work actually cost — the same
 * widget in both places, so the two cannot drift apart.
 */
function LineItemsEditor({ lines, onChange }) {
  const update = (i, k, v) => {
    const copy = [...lines];
    copy[i][k] = v;
    onChange(copy);
  };
  const total = lines.reduce((s, l) => s + (Number(l.units || 0) * Number(l.cost || 0)), 0);

  return (
    <div>
      <div className="grid grid-cols-[30px_1fr_80px_90px_90px] gap-2 mb-1 text-xs text-[#6b635c] font-medium">
        <span />
        <span>Item</span>
        <span className="text-center">Unit</span>
        <span className="text-center">Cost</span>
        <span className="text-center">Total</span>
      </div>
      {lines.map((line, idx) => (
        <div key={idx} className="grid grid-cols-[30px_1fr_80px_90px_90px] gap-2 mb-2 items-center text-xs">
          <button type="button" onClick={() => onChange(lines.filter((_, i) => i !== idx))} title="Delete item" className="text-gray-400 hover:text-red-600 flex justify-center">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M5 7l1 12a2 2 0 002 2h8a2 2 0 002-2l1-12"/><path d="M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>
          </button>
          <input className="field text-xs" placeholder="Item name" value={line.name} onChange={e => update(idx, 'name', e.target.value)} />
          <input className="field text-xs" placeholder="Units" type="number" value={line.units} onChange={e => update(idx, 'units', e.target.value)} />
          <input className="field text-xs" placeholder="Cost/unit" type="number" value={line.cost} onChange={e => update(idx, 'cost', e.target.value)} />
          <div className="bg-[#f6f4f2] px-2 py-1.5 rounded text-center font-medium text-xs">
            {Number(line.units || 0) * Number(line.cost || 0)}
          </div>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...lines, { name: '', units: 1, cost: 0 }])} className="btn-secondary text-xs px-2 py-1 mb-3">+ Add item</button>
      <div className="text-sm font-medium mb-3">Auto Total: {total}</div>
    </div>
  );
}

export default function MaintenanceJobDetailPage() {
  const params = useParams();
  const jobId = params?.id || 'MNT-103';

  const [isAdmin] = useState(true);
  const [job, setJob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // True when the job could be read but the rest of it could not.
  const [partial, setPartial] = useState(false);
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const canEdit = job && (job.status !== 'Completed' && job.status !== 'Rejected' && job.status !== 'Approved');
  const isAdminCanEdit = isAdmin && canEdit;
  const isSuperAdmin = true; // Placeholder for actual role check
  const allowEdit = isSuperAdmin && canEdit;
  // Combine DB audit rows (persisted) with synthesized lifecycle milestones only if genuinely missing.
  // All real audit events (created, approved, rejected, stage_changed, overview_updated) are stored by /api/maintenance/audit.
  const auditEntries = (job?.maintenance_audit_logs || []).slice();
  if (job?.requested_at && !auditEntries.some(e => String(e.action || '').toLowerCase() === 'created')) {
    auditEntries.unshift({ timestamp: job.requested_at, user_name: job.requested_by || 'System', action: 'created', details: `Job ${job.id} raised for ${job.asset_serial}` });
  }
  if (job?.status === 'Approved' && !auditEntries.some(e => String(e.action || '').toLowerCase() === 'approved')) {
    auditEntries.push({ timestamp: new Date().toISOString(), user_name: '', action: 'approved', details: 'Maintenance request approved' });
  }
  if (job?.status === 'Rejected' && job?.rejection_reason && !auditEntries.some(e => String(e.action || '').toLowerCase() === 'rejected')) {
    auditEntries.push({ timestamp: new Date().toISOString(), user_name: '', action: 'rejected', details: `Rejected — ${job.rejection_reason}` });
  }
  // Sort by timestamp so audit order is preserved regardless of push/unshift
  auditEntries.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  // What the work actually cost, as the line items that made it up.
  const actualItems = Array.isArray(job?.actual_items) ? job.actual_items : [];
  const [rejectionReason, setRejectionReason] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState({ service_type: '', comments: '', priority: 'normal' });
  const [showCompletedPicker, setShowCompletedPicker] = useState(false);
  const [completedStatus, setCompletedStatus] = useState('Available');
  // The final form: who did the work, and what it really cost.
  const [actualLines, setActualLines] = useState([{ name: '', units: 1, cost: 0 }]);
  const [completedPocs, setCompletedPocs] = useState([]);
  const [completionMode, setCompletionMode] = useState('complete');
  const [completionSearch, setCompletionSearch] = useState('');
  // The photograph of the finished work, chosen in the completion box.
  const [jobPhoto, setJobPhoto] = useState(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoBroken, setPhotoBroken] = useState(false);
  const [pendingStageChange, setPendingStageChange] = useState(null);
  const [showEstimateModal, setShowEstimateModal] = useState(false);
  const [estDate, setEstDate] = useState(new Date().toISOString().split('T')[0]);
  const [estPoc, setEstPoc] = useState('');
  const [estLines, setEstLines] = useState([{name:'',units:1,cost:0}]);
  const [editingEstimate, setEditingEstimate] = useState(null);

  const POC_STAGES = ['New','Called','Not answering','Waiting on quote','Working','Completed','Replaced / Rejected'];

  /**
   * Read the whole job back — the job, the POC on it, its estimates and its
   * history — and put it on the screen.
   *
   * Every change ends here. The route answers with the whole job, so this is
   * one place that knows how to read one, and no handler can leave the page
   * showing half a job.
   */
  const refreshJob = async () => {
    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch(`/api/maintenance/jobs/${jobId}`, {
      headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {}
    });
    const d = await res.json().catch(() => ({}));
    if (d.job) setJob(d.job);
    return d.job;
  };

  const SPECIALITY_OPTIONS = [
  'AC Technician', 'Appliance Repair', 'Carpenter', 'Electrician', 'General Contractor', 'Masonry', 'Painter', 'Plumber', 'Other', 'Add New'
];

  const loadPOCs = async (searchTerm = '', specialityFilter = 'All') => {
    setPocLoading(true);
    try {
      const params = new URLSearchParams();
      if (searchTerm) params.set('search', searchTerm);
      if (specialityFilter && specialityFilter !== 'All') params.set('speciality', specialityFilter);
      const res = await fetch(`/api/maintenance/pocs?${params.toString()}`);
      const d = await res.json();
      setPocs(d.pocs || []);
    } catch (_) {
      setPocs([]);
    } finally {
      setPocLoading(false);
    }
  };

  const openPocPicker = () => {
    setShowPocPicker(true);
    setPocSearch('');
    setPocSpeciality('All');
    loadPOCs('', 'All');
  };

  const handleAssignPoc = async (poc) => {
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/maintenance/jobs/${jobId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': session ? `Bearer ${session.access_token}` : ''
        },
        body: JSON.stringify({ assigned_poc_id: poc.id })
      });
      if (!res.ok) throw new Error('Failed to assign POC');
      setShowPocPicker(false);
      await refreshJob();
    } catch (err) {
      alert(err.message);
    }
  };

  const handlePocStageUpdate = async (pocId, stage) => {
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/maintenance/pocs/${pocId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'Authorization': session ? `Bearer ${session.access_token}` : '' },
        body: JSON.stringify({ stage })
      });
      if (!res.ok) throw new Error('Failed to update stage');
      setJob(prev => prev && prev.maintenance_pocs ? { ...prev, maintenance_pocs: { ...prev.maintenance_pocs, stage } } : prev);
    } catch (err) { alert(err.message); }
  };

  const handleDeletePoc = async (poc) => {
    if (!confirm(`Remove ${poc.name} from this job? The POC stays in the directory.`)) return;
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/maintenance/jobs/${jobId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'Authorization': session ? `Bearer ${session.access_token}` : '' },
        body: JSON.stringify({ assigned_poc_id: null })
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to remove POC');
      }
      setJob(prev => prev ? { ...prev, maintenance_pocs: null } : prev);
    } catch (err) { alert(err.message); }
  };

  const handleAddAnotherPoc = () => {
    setShowPocPicker(true);
    setShowPocForm(true);
    setPocForm({ name: '', speciality: 'Electrician', contact: '', alternateContact: '', reference: '', notes: '', rating: 5 });
    setDuplicatePoc(null);
  };

  const handleAddNewPoc = () => {
    setShowPocForm(true);
    setDuplicatePoc(null);
  };

  const checkPocDup = async () => {
    const c = (pocForm.contact || '').trim();
    if (!c) return false;
    const res = await fetch(`/api/maintenance/pocs?contact=${encodeURIComponent(c)}`);
    const d = await res.json();
    const match = (d.pocs || []).find(p => (p.contact_primary || '').replace(/[\s\-()]/g, '') === c.replace(/[\s\-()]/g, '') || (p.contact_alternate || '').replace(/[\s\-()]/g, '') === c.replace(/[\s\-()]/g, ''));
    return match || null;
  };

  const handleSaveNewPoc = async (e) => {
    e.preventDefault();
    setPocSaving(true);
    setDuplicatePoc(null);
    const dup = await checkPocDup();
    if (dup) {
      setDuplicatePoc(dup);
      setPocSaving(false);
      return;
    }
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/maintenance/pocs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: pocForm.name,
          speciality: pocForm.speciality,
          contact_primary: pocForm.contact,
          contact_alternate: pocForm.alternateContact || null,
          reference: pocForm.reference || null,
          notes: pocForm.notes || null,
          star_rating: pocForm.rating,
          attachment_url: null
        })
      });
      const d = await res.json();
      if (d.poc) {
        // Assign the new POC to this job
        const assignRes = await fetch(`/api/maintenance/jobs/${jobId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': session ? `Bearer ${session.access_token}` : '',
          },
          body: JSON.stringify({ assigned_poc_id: d.poc.id })
        });
        if (!assignRes.ok) {
          const assignErr = await assignRes.json().catch(() => ({}));
          throw new Error(assignErr.error || 'The new POC was created but could not be assigned to the job.');
        }
        setShowPocPicker(false);
        setShowPocForm(false);
        setPocForm({ name: '', speciality: 'Electrician', contact: '', alternateContact: '', reference: '', notes: '', rating: 5 });
        // Read the job back to reflect the assigned POC.
        await refreshJob();
      } else if (d.error === 'duplicate_contact') {
        setDuplicatePoc(d.existing_poc);
      } else {
        alert('Failed to create POC: ' + (d.error || 'Unknown'));
      }
    } catch (_) {
      alert('Error creating POC');
    } finally {
      setPocSaving(false);
    }
  };

  // POC picker
  const [showPocPicker, setShowPocPicker] = useState(false);
  const [pocs, setPocs] = useState([]);
  const [pocSearch, setPocSearch] = useState('');
  const [pocSpeciality, setPocSpeciality] = useState('All');
  const [pocLoading, setPocLoading] = useState(false);
  const [showPocForm, setShowPocForm] = useState(false);
  const [pocForm, setPocForm] = useState({ name: '', speciality: 'Electrician', contact: '', alternateContact: '', reference: '', notes: '', rating: 5 });
  const [duplicatePoc, setDuplicatePoc] = useState(null);
  const [pocSaving, setPocSaving] = useState(false);

  const ASSET_STATUS_OPTIONS = ['Available', 'In-use', 'Employee-assigned', 'Returned', 'Discarded', 'Transferred', 'Sold'];
  const statusColors = {
    'pending_approval': 'pill-warn',
    'Approved': 'pill-good',
    'Assigned': 'pill-quiet',
    'Awaiting POC': 'pill-quiet',
    'In Repair': 'pill-warn',
    'Awaiting Quote': 'pill-warn',
    'Completed': 'pill-good',
    'Rejected': 'pill-bad'
  };
  const priorityColors = {
    'Low': 'pill-good',
    'Normal': 'pill-warn',
    'Urgent': 'pill-bad'
  };
  const statusLabel = (s) => (s === 'pending_approval' ? 'Pending approval' : s);

  /**
   * Put a photograph of the finished work into the job.
   *
   * The picture is saved to the restaurant's Google Drive and the job keeps
   * the link, so the photo is found by reading the job. The job's history
   * records who added it.
   */
  const uploadPhoto = async (file) => {
    if (!file) return false;
    setPhotoBusy(true);
    setPhotoBroken(false);
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`/api/maintenance/jobs/${jobId}/photo`, {
        method: 'POST',
        headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {},
        body: form,
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'The photograph was not saved.');
      await refreshJob();
      return true;
    } catch (err) {
      alert(err.message);
      return false;
    } finally {
      setPhotoBusy(false);
    }
  };

  /** The estimate that was approved — the one the actuals are compared with. */
  const approvedQuote = () => (job?.job_quotes || []).find(q => q.status === 'approved' || q.is_approved);

  /**
   * The final form, when a job is being closed — or put right afterwards.
   *
   * It starts from what is already known: the POCs on the job are ticked, and
   * the actuals begin as the approved estimate, so the owner edits the
   * numbers that changed instead of typing the list out again. A job that is
   * already closed opens on what was recorded, not on the estimate.
   */
  const openCompletionForm = (mode = 'complete') => {
    setCompletionMode(mode);

    const ids = [];
    if (job?.maintenance_pocs?.id) ids.push(job.maintenance_pocs.id);
    for (const q of job?.job_quotes || []) {
      if (q.poc_id && !ids.includes(q.poc_id)) ids.push(q.poc_id);
    }
    if (mode === 'edit' && Array.isArray(job?.completed_poc_ids)) {
      for (const id of job.completed_poc_ids) {
        if (id && !ids.includes(id)) ids.push(id);
      }
    }
    setCompletedPocs(ids);

    const recorded = Array.isArray(job?.actual_items) ? job.actual_items : [];
    const fromEstimate = (approvedQuote()?.line_items || []).map(l => ({ name: l.name, units: l.units, cost: l.cost }));
    const lines = mode === 'edit' && recorded.length
      ? recorded.map(l => ({ name: l.name, units: l.units, cost: l.cost }))
      : fromEstimate;
    setActualLines(lines.length ? lines : [{ name: '', units: 1, cost: 0 }]);

    setCompletionSearch('');
    loadPOCs('', 'All');
    setShowCompletedPicker(true);
  };

  const confirmComplete = async () => {
    setShowCompletedPicker(false);
    if (!pendingStageChange && completionMode !== 'edit') return;
    setLoading(true);
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();

      // What the work actually cost — the line items, and their total.
      const hasActuals = actualLines.some(l => String(l.name || '').trim());
      const actualTotal = actualLines.reduce((s, l) => s + (Number(l.units || 0) * Number(l.cost || 0)), 0);

      const payload = {
        completed_poc_ids: completedPocs,
        actual_items: hasActuals ? actualLines : [],
        actual_cost: hasActuals ? actualTotal : null,
      };
      if (completionMode === 'complete') {
        payload.status = pendingStageChange;
        payload.asset_status = completedStatus;
      }

      const res = await fetch(`/api/maintenance/jobs/${jobId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': session ? `Bearer ${session.access_token}` : ''
        },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error('Failed to complete job');
      const d = await res.json();
      if (d.job) setJob(d.job);
      setPendingStageChange(null);
      setJobPhoto(null);

      // The photograph goes in after the job is closed — a completed job can
      // still be given its picture, and a failed picture never undoes the
      // completion.
      if (jobPhoto) await uploadPhoto(jobPhoto);
      await refreshJob();
    } catch (err) {
      alert(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleStageChange = async (newStage) => {
    const oldStatus = job.status;
    if (newStage === 'Completed') {
      // Completing a job opens the final form: the status of the asset, who
      // did the work, what it really cost, and a photograph of it.
      setPendingStageChange(newStage);
      openCompletionForm('complete');
      return;
    }
    setJob(prev => ({ ...prev, status: newStage }));
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/maintenance/jobs/${jobId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': session ? `Bearer ${session.access_token}` : ''
        },
        body: JSON.stringify({ status: newStage })
      });
      if (!res.ok) throw new Error('Failed to update stage');
      // The change history is written by the server, which knows who did it.
      await refreshJob();
    } catch (err) {
      setJob(prev => ({ ...prev, status: oldStatus }));
      alert(err.message);
    }
  };

  const handleApprove = async () => {
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/maintenance/jobs/${jobId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ status: 'Approved' })
      });
      if (!res.ok) throw new Error('Failed to approve');
      // The server writes the history and knows who wrote it, so the answer it
      // gives back is the whole job — the history included.
      const d = await res.json();
      if (d.job) setJob(d.job);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleUpdateOverview = async () => {
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/maintenance/jobs/${jobId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': session ? `Bearer ${session.access_token}` : ''
        },
        body: JSON.stringify(editForm)
      });
      if (!res.ok) throw new Error('Failed to update job');
      // The change history is written by the server, which knows what changed.
      await refreshJob();
      setIsEditing(false);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleReject = async () => {
    const reason = (rejectionReason || '').trim();
    if (!reason) {
      alert('Please enter a rejection reason.');
      return;
    }
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Authentication required.');

      const res = await fetch(`/api/maintenance/jobs/${jobId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ status: 'Rejected', rejection_reason: reason })
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to reject');

      // The rejection is written into the change history by the server, which
      // knows who rejected it and why — so the answer it gives back is the
      // whole job, history included.
      if (d.job) setJob(d.job);
      setShowRejectDialog(false);
      setRejectionReason('');
    } catch (err) {
      alert(err.message);
    }
  };

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      try {
        const res = await fetch(`/api/maintenance/jobs/${jobId}`, {
          headers: session ? { 'Authorization': `Bearer ${session.access_token}` } : {}
        });
        const d = await res.json().catch(() => ({}));
        if (d.job) {
          setJob(d.job);
          setLoading(false);
          return;
        }
        setError(d.error || `Request failed with status ${res.status}`);

        // The route could not be read. The job itself is read straight from the
        // books so the page is not blank — but the POC, the estimates and the
        // history are **not** faked as empty. A page that quietly says "no POC,
        // no estimates, no history" is worse than one that says it could not
        // load them, so the gap is shown instead.
        const { data: direct, error: directErr } = await supabase
          .from('maintenance_jobs')
          .select('*')
          .eq('id', jobId)
          .maybeSingle();
        if (direct) {
          setJob({ ...direct });
          setPartial(true);
        } else if (directErr) {
          setError(`${d.error || 'Request failed'} | Fallback: ${directErr.message}`);
        }
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    });
  }, [jobId]);

  const openNewEstimateModal = () => {
    setEditingEstimate(null);
    setEstDate(new Date().toISOString().split('T')[0]);
    setEstPoc(job?.maintenance_pocs?.id || '');
    setEstLines([{name:'',units:1,cost:0}]);
    setShowEstimateModal(true);
  };

  const openEditEstimateModal = (q) => {
    setEditingEstimate(q);
    setEstDate(q.date ? q.date.split('T')[0] : new Date().toISOString().split('T')[0]);
    setEstPoc(q.poc_id || (job?.maintenance_pocs?.id || ''));
    const parsedLines = q.line_items ? (Array.isArray(q.line_items) ? q.line_items : JSON.parse(q.line_items || '[]')) : [];
    setEstLines(parsedLines.length > 0 ? parsedLines : [{name:'',units:1,cost:0}]);
    setShowEstimateModal(true);
  };

  const saveEstimate = async () => {
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const totalCost = estLines.reduce((s,l)=>s+(Number(l.units||0)*Number(l.cost||0)),0);
      const url = '/api/maintenance/quotes';
      const method = editingEstimate ? 'PATCH' : 'POST';
      const bodyPayload = editingEstimate
        ? { id: editingEstimate.id, line_items: JSON.stringify(estLines), date: estDate, cost: totalCost, poc_id: estPoc || null }
        : { job_id: jobId, vendor_name: job.maintenance_pocs ? job.maintenance_pocs.name : 'POC', quote_type: 'Estimate', cost: totalCost, estimated_delivery: estDate, status: 'pending', line_items: JSON.stringify(estLines), date: estDate, poc_id: estPoc || null };

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', 'Authorization': session ? `Bearer ${session.access_token}` : '' },
        body: JSON.stringify(bodyPayload)
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed to save');
      setShowEstimateModal(false);
      setEditingEstimate(null);
      setEstLines([{name:'',units:1,cost:0}]);
      setEstDate(new Date().toISOString().split('T')[0]);
      setEstPoc('');
      // Read the job back with its estimates.
      await refreshJob();
    } catch (e) { alert(e.message); }
  };

  const approveEstimate = async (id) => {
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/maintenance/quotes', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': session ? `Bearer ${session.access_token}` : ''
        },
        body: JSON.stringify({ id, is_approved: true, status: 'approved' })
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed to approve');
      await refreshJob();
    } catch (e) { alert(e.message); }
  };

  const rejectEstimate = async (id) => {
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/maintenance/quotes', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': session ? `Bearer ${session.access_token}` : ''
        },
        body: JSON.stringify({ id, is_approved: false, status: 'rejected' })
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed to reject');
      await refreshJob();
    } catch (e) { alert(e.message); }
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center">Loading job details...</div>;
  if (!job) return <div className="min-h-screen flex items-center justify-center">Job not found.{error ? ` (${error})` : ''}</div>;


  return (
    <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812]">
      <div className="max-w-4xl mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/operations/maintenance" className="btn-secondary text-xs px-3 py-1.5">← Maintenance</Link>
        </div>

        <div className="page-head mb-8 flex justify-between items-start">
          <div>
            <h1 className="font-serif text-3xl text-[#1e1812]">Maintenance Job {job.id}</h1>
            <div className="flex items-center gap-4 mt-2">
              <span className={`${statusColors[job.status] || 'pill-quiet'} text-xs px-2 py-0.5 rounded-full`}>{statusLabel(job.status)}</span>
              <p className="text-xs text-[#6b635c]">Raised by: {job.requested_by} on {job.requested_at ? new Date(job.requested_at).toLocaleDateString() : ''}</p>
            </div>
          </div>
          {isAdmin && job.status === 'pending_approval' && (
            <div className="flex gap-2">
              <button onClick={handleApprove} className="btn-primary text-sm px-4 py-2">Approve Job</button>
              <button onClick={() => setShowRejectDialog(true)} className="btn-secondary text-sm px-4 py-2">Reject Job</button>
            </div>
          )}
        </div>

        {/* Some of the job could not be loaded — said out loud, not faked as empty. */}
        {partial && (
          <div className="bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded p-3 mb-6">
            Some of this job could not be loaded, so the maintenance POC, the estimates and the history are
            missing from the screen. Refresh the page to try again.
          </div>
        )}

        {/* Rejection Reason Dialog */}
        {showRejectDialog && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
            <div className="bg-white rounded-card shadow-2xl max-w-md mx-4 p-6 border border-[#ebe8e4]">
              <h3 className="font-serif text-xl mb-2">Reject Maintenance Request</h3>
              <p className="text-xs text-[#6b635c] mb-4">Job {job.id} for asset {job.asset_serial} will move to <strong>Rejected</strong>. The asset status stays unchanged.</p>
              <label className="block">
                <span className="text-xs font-medium text-[#6b635c] mb-1 block">Rejection Reason</span>
                <textarea
                  rows={4}
                  className="field text-sm w-full"
                  placeholder="Why is this request being rejected?"
                  value={rejectionReason}
                  onChange={e => setRejectionReason(e.target.value)}
                  autoFocus
                />
              </label>
              <div className="flex gap-3 mt-5">
                <button onClick={handleReject} className="btn-primary text-sm px-4 py-2">Confirm Reject</button>
                <button onClick={() => { setShowRejectDialog(false); setRejectionReason(''); }} className="btn-secondary text-sm px-4 py-2">Cancel</button>
              </div>
            </div>
          </div>
        )}

        {/* The final form — closing a job, or putting the record right afterwards. */}
        {showCompletedPicker && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
            <div className="bg-white rounded-card shadow-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 border border-[#ebe8e4]">
              <h3 className="font-serif text-xl mb-2">
                {completionMode === 'complete' ? 'Complete Maintenance Job' : 'The completion record'}
              </h3>
              <p className="text-xs text-[#6b635c] mb-4">
                {completionMode === 'complete'
                  ? `Job ${job.id} for asset ${job.asset_serial}. Choose the status the asset should carry once the job is completed, say who did the work, and write down what it really cost.`
                  : `Job ${job.id} is closed. Put right who did the work and what it really came to — the change is recorded.`}
              </p>

              {completionMode === 'complete' && (
                <label className="block">
                  <span className="text-xs font-medium text-[#6b635c] mb-1 block">Asset Status After Completion</span>
                  <select
                    className="field text-sm w-full bg-white"
                    value={completedStatus}
                    onChange={e => setCompletedStatus(e.target.value)}
                    autoFocus
                  >
                    {ASSET_STATUS_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
              )}

              {/* Who did the work */}
              <div className="mt-5">
                <div className="text-xs font-medium text-[#6b635c] mb-1">Who did the work?</div>
                <p className="text-[11px] text-[#6b635c] mb-2">
                  Tick everyone who worked on it. The POCs on this job are ticked already — untick the ones who did not.
                </p>
                <input
                  className="field text-xs w-full mb-2"
                  placeholder="Search the directory"
                  value={completionSearch}
                  onChange={e => { setCompletionSearch(e.target.value); loadPOCs(e.target.value, 'All'); }}
                />
                <div className="border border-[#ebe8e4] rounded max-h-40 overflow-y-auto">
                  {pocLoading ? (
                    <div className="text-xs text-[#6b635c] p-3">Loading POCs...</div>
                  ) : pocs.length === 0 ? (
                    <div className="text-xs text-[#6b635c] p-3">No matching POCs.</div>
                  ) : pocs.map(p => (
                    <label key={p.id} className="flex items-center gap-3 px-3 py-2 border-b border-[#ebe8e4] last:border-0 cursor-pointer hover:bg-[#f6f4f2]">
                      <input
                        type="checkbox"
                        checked={completedPocs.includes(p.id)}
                        onChange={e => setCompletedPocs(
                          e.target.checked ? [...completedPocs, p.id] : completedPocs.filter(id => id !== p.id)
                        )}
                      />
                      <span className="text-sm font-medium">{p.name}</span>
                      <span className="text-xs text-[#6b635c]">{p.speciality}</span>
                      <span className="text-xs text-[#6b635c]">{p.contact_primary || ''}</span>
                      <span className="text-amber-500 text-xs ml-auto">
                        {'★'.repeat(p.star_rating ?? 5)}{'☆'.repeat(Math.max(0, 5 - (p.star_rating ?? 5)))}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              {/* What the work actually cost */}
              <div className="mt-5">
                <div className="text-xs font-medium text-[#6b635c] mb-1">What the work actually cost</div>
                {approvedQuote() ? (
                  <p className="text-[11px] text-[#6b635c] mb-2">
                    The approved estimate was ₹{approvedQuote().cost}. The list below starts as that estimate —
                    change what was really spent.
                  </p>
                ) : (
                  <p className="text-[11px] text-[#6b635c] mb-2">
                    No approved estimate on this job — type what the work actually came to.
                  </p>
                )}
                <LineItemsEditor lines={actualLines} onChange={setActualLines} />
              </div>

              <label className="block mt-2">
                <span className="text-xs font-medium text-[#6b635c] mb-1 block">Photograph of the finished work (optional)</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={e => setJobPhoto(e.target.files?.[0] || null)}
                  className="field text-sm w-full"
                />
                <span className="text-[11px] text-[#6b635c]">
                  The picture is saved to the restaurant&rsquo;s Google Drive, in the
                  &ldquo;Atelier - Maintenance job photos&rdquo; folder.
                </span>
              </label>

              <div className="flex gap-3 mt-5">
                <button onClick={confirmComplete} disabled={photoBusy} className="btn-primary text-sm px-4 py-2">
                  {completionMode === 'complete' ? 'Complete Job' : 'Save the record'}
                </button>
                <button onClick={() => { setShowCompletedPicker(false); setPendingStageChange(null); }} className="btn-secondary text-sm px-4 py-2">Cancel</button>
              </div>
            </div>
          </div>
        )}

        {/* Audit + Stage */}
        <div className="panel bg-white border border-[#ebe8e4] rounded-card p-4 mb-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-medium text-[#8b6f4e]">
              <span>Maintenance Job Progress Stage</span>
            </div>
            {isAdmin && job?.status !== 'Rejected' && job?.status !== 'Completed' && (
              <label className="flex items-center gap-2">
                <span className="text-xs font-medium text-[#6b635c]">Stage:</span>
                <select className={`field text-sm w-48 ${statusColors[job.status] || ''}`} value={job.status} onChange={e => handleStageChange(e.target.value)}>
                  {['pending_approval','Approved','Assigned','Awaiting POC','In Repair','Awaiting Quote','Completed'].map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}
                </select>
              </label>
            )}
            {job?.status === 'Completed' && (
              <span className="pill-good text-sm px-4 py-2">Job Locked — Completed</span>
            )}
            {job?.status === 'Rejected' && (
              <span className="pill-bad text-sm px-4 py-2">Job Rejected</span>
            )}
          </div>
        </div>

        {/* POC Picker */}
        {showPocPicker && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
            <div className="bg-white rounded-card shadow-2xl max-w-2xl mx-4 p-6 border border-[#ebe8e4] w-full max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-serif text-xl">Assign Maintenance POC</h3>
                <button onClick={() => setShowPocPicker(false)} className="btn-quiet text-xs px-2 py-1">Close</button>
              </div>

              {/* Filters */}
              <div className="flex items-center gap-2 mb-4 flex-wrap">
                <span className="text-xs font-medium text-[#6b635c]">Speciality:</span>
                {['All', ...SPECIALITY_OPTIONS].map(s => (
                  <button key={s} onClick={() => { setPocSpeciality(s); loadPOCs(pocSearch, s); }} className={`text-xs px-2 py-0.5 rounded-control ${pocSpeciality === s ? 'bg-[#1e1812] text-white' : 'bg-white border border-[#ebe8e4]'}`}>{s}</button>
                ))}
                <input className="field text-xs flex-1 min-w-[140px]" placeholder="Search name / contact" value={pocSearch} onChange={e => { setPocSearch(e.target.value); loadPOCs(e.target.value, pocSpeciality); }} />
              </div>

              {/* List */}
              <div className="space-y-2 max-h-[50vh] overflow-y-auto mb-4">
                {pocLoading ? <div className="text-sm text-[#6b635c]">Loading POCs...</div> : (
                  pocs.length === 0 ? <div className="text-sm text-[#6b635c]">No matching POCs.</div> : pocs.map(p => (
                    <div key={p.id} className="flex items-center justify-between bg-[#f6f4f2] p-3 rounded">
                      <div>
                        <div className="font-medium text-sm flex items-center gap-2">
                          {p.name}
                          {/* The rating, so ten electricians can be compared at a glance */}
                          <span
                            className="text-amber-500 text-xs tracking-tight"
                            title={`${p.star_rating ?? 5} out of 5`}
                          >
                            {'★'.repeat(p.star_rating ?? 5)}{'☆'.repeat(Math.max(0, 5 - (p.star_rating ?? 5)))}
                          </span>
                        </div>
                        <div className="text-xs text-[#6b635c]">{p.speciality} · {p.contact_primary || ''}</div>
                      </div>
                      <button onClick={() => handleAssignPoc(p)} className="btn-primary text-xs px-3 py-1">Select</button>
                    </div>
                  ))
                )}
              </div>

              <div className="flex gap-3 pt-3 border-t border-[#ebe8e4]">
                <button onClick={handleAddNewPoc} className="btn-secondary text-sm px-4 py-2">+ Add New POC</button>
                <button onClick={() => setShowPocPicker(false)} className="btn-quiet text-sm px-4 py-2">Cancel</button>
              </div>

              {/* Add POC Form */}
              {showPocForm && (
                <div className="mt-4 pt-4 border-t border-[#ebe8e4] bg-[#faf8f6] p-4 rounded">
                  <h4 className="font-serif text-lg mb-3">Add New Maintenance POC</h4>
                  <form onSubmit={handleSaveNewPoc} className="space-y-3 text-sm">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <input required className="field text-sm" placeholder="POC Name *" value={pocForm.name} onChange={e => setPocForm({...pocForm, name: e.target.value})} />
                      <select className="field text-sm bg-white" value={pocForm.speciality} onChange={e => setPocForm({...pocForm, speciality: e.target.value})}>
                        {SPECIALITY_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                      <input required className="field text-sm" placeholder="Primary Contact *" value={pocForm.contact} onChange={e => setPocForm({...pocForm, contact: e.target.value})} />
                      <input className="field text-sm" placeholder="Alternate Contact" value={pocForm.alternateContact} onChange={e => setPocForm({...pocForm, alternateContact: e.target.value})} />
                    </div>
                    <input className="field text-sm w-full" placeholder="Reference / Source" value={pocForm.reference} onChange={e => setPocForm({...pocForm, reference: e.target.value})} />
                    <textarea rows={2} className="field text-sm w-full" placeholder="Notes..." value={pocForm.notes} onChange={e => setPocForm({...pocForm, notes: e.target.value})} />

                    {duplicatePoc && (
                      <div className="bg-amber-50 border border-amber-200 rounded p-3 text-xs">
                        <div className="font-medium text-amber-800">Contact already exists:</div>
                        <div className="text-amber-900">{duplicatePoc.name} — {duplicatePoc.speciality} — {duplicatePoc.contact_primary || ''}</div>
                        <div className="text-amber-700 mt-1">Is this the POC you are looking for?</div>
                        <div className="flex gap-2 mt-2">
                          <button type="button" onClick={() => { setShowPocPicker(false); handleAssignPoc(duplicatePoc); }} className="btn-primary text-xs px-2 py-1">Yes — use this POC</button>
                          <button type="button" onClick={() => setDuplicatePoc(null)} className="btn-secondary text-xs px-2 py-1">No — try different contact</button>
                        </div>
                      </div>
                    )}

                    <div className="flex gap-3 pt-2">
                      <button type="submit" disabled={pocSaving} className="btn-primary text-sm px-4 py-2">{pocSaving ? 'Saving...' : 'Save POC & Assign'}</button>
                      <button type="button" onClick={() => { setShowPocForm(false); setDuplicatePoc(null); }} className="btn-secondary text-sm px-4 py-2">Cancel</button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          </div>
        )}

        {/* All Sections Stacked */}
        <div className="space-y-6">
          {/* Overview */}
          <section className="panel bg-white border border-[#ebe8e4] rounded-card shadow-sm p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-serif text-xl">Overview</h2>
              {allowEdit && (
                <button onClick={() => setIsEditing(!isEditing)} className="btn-secondary text-xs px-3 py-1">{isEditing ? 'Cancel' : 'Edit'}</button>
              )}
              {!allowEdit && (
                <span className="pill-quiet text-xs">Locked — {job.status.toLowerCase()}</span>
              )}
            </div>
            {isEditing ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <label><span className="text-xs font-medium text-[#6b635c] mb-1 block">Service Type</span><select className="field text-sm bg-white" value={editForm.service_type} onChange={e=>setEditForm({...editForm,service_type:e.target.value})}><option>Routine Service</option><option>Faulty or defective repair</option></select></label>
                <label><span className="text-xs font-medium text-[#6b635c] mb-1 block">Priority</span><select className="field text-sm bg-white" value={editForm.priority} onChange={e=>setEditForm({...editForm,priority:e.target.value})}><option>Low</option><option>Normal</option><option>Urgent</option></select></label>
                <label className="md:col-span-2"><span className="text-xs font-medium text-[#6b635c] mb-1 block">Comments</span><textarea rows={3} className="field text-sm w-full" value={editForm.comments} onChange={e=>setEditForm({...editForm,comments:e.target.value})}/></label>
                <div className="md:col-span-2 flex gap-3 pt-2"><button onClick={handleUpdateOverview} className="btn-primary text-xs px-3 py-1">Save</button><button onClick={()=>setIsEditing(false)} className="btn-secondary text-xs px-3 py-1">Cancel</button></div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div><strong className="text-[#6b635c]">Asset:</strong> {job.asset_serial}</div>
                <div><strong className="text-[#6b635c]">Service Type:</strong> {job.service_type}</div>
                <div><strong className="text-[#6b635c]">Priority:</strong> <span className={`${priorityColors[job.priority] || 'pill-quiet'} text-sm`}>{job.priority}</span></div>
                <div><strong className="text-[#6b635c]">Requested By:</strong> {job.requested_by}</div>
                <div><strong className="text-[#6b635c]">Issues:</strong> {job.issues ? (typeof job.issues === 'object' && !Array.isArray(job.issues) ? Object.entries(job.issues).filter(([,_v])=>_v===true).map(([k])=>k).join(', ') || 'None' : (Array.isArray(job.issues) ? job.issues.join(', ') : String(job.issues))) : 'None'}</div>
                <div><strong className="text-[#6b635c]">Comments:</strong> {job.comments}</div>
              </div>
            )}
          </section>

          {/* Maintenance POC */}
          <section className="panel bg-white border border-[#ebe8e4] rounded-card shadow-sm p-6">
            <div className="flex items-center justify-between mb-4 gap-3">
              <h2 className="font-serif text-xl">Maintenance POC</h2>
              {job.maintenance_pocs ? (
                <button onClick={() => { setShowPocPicker(true); setShowPocForm(false); loadPOCs('', 'All'); }} className="btn-secondary text-xs px-3 py-1">+ Add another</button>
              ) : (
                <button onClick={openPocPicker} className="btn-secondary text-xs px-3 py-1">Assign / Pick POC</button>
              )}
            </div>
            {job.maintenance_pocs ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm whitespace-nowrap">
                <button onClick={() => handleDeletePoc(job.maintenance_pocs)} title="Remove from job" aria-label={`Remove ${job.maintenance_pocs.name}`}
                  className="text-[#8b6f4e] hover:text-[#b23a3a] text-xs p-1 rounded-control hover:bg-[#fbeaea]">
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M5 7l1 12a2 2 0 002 2h8a2 2 0 002-2l1-12"/><path d="M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>
                </button>
                <span className="font-medium">{job.maintenance_pocs.name}</span>
                <span className="text-xs text-[#6b635c]"><strong>Speciality:</strong> {job.maintenance_pocs.speciality || '—'}</span>
                <span className="text-xs text-[#6b635c]"><strong>Contact:</strong> {job.maintenance_pocs.contact_primary || '—'}</span>
                <span className="text-xs text-[#6b635c]"><strong>Rating:</strong> <span className="text-amber-500">{'★'.repeat(job.maintenance_pocs.star_rating ?? 5)}{'☆'.repeat(5 - (job.maintenance_pocs.star_rating ?? 5))}</span></span>
                <select className="field text-[11px] py-1 px-2 bg-white w-40" value={job.maintenance_pocs.stage || 'New'} onChange={e => handlePocStageUpdate(job.maintenance_pocs.id, e.target.value)}>
                  {POC_STAGES.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            ) : (
              <p className="text-sm text-[#6b635c]">Not yet assigned</p>
            )}
          </section>

          {/* Quotes & Estimates */}
          <section className="panel bg-white border border-[#ebe8e4] rounded-card shadow-sm p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-serif text-xl">Quotes & Estimates</h2>
              <button onClick={openNewEstimateModal} className="btn-primary text-xs px-3 py-1">New Estimate</button>
            </div>
            {job.job_quotes && job.job_quotes.length > 0 ? (
              job.job_quotes.map((q, i) => (
                <div key={q.id || i} className="bg-[#f6f4f2] p-3 rounded mb-3 border border-[#ebe8e4]">
                  <div className="font-medium text-sm flex items-center gap-2">Estimate #{i+1}{(q.is_approved || q.status === 'approved') && <span className="pill-good text-[10px]">Approved</span>}{q.status === 'rejected' && <span className="pill-bad text-[10px]">Rejected</span>}
                    {q.status !== 'approved' && (
                      <button onClick={() => openEditEstimateModal(q)} className="text-[10px] text-[#8b6f4e] underline hover:text-[#1e1812]">Edit</button>
                    )}
                  </div>
                  <div className="text-xs text-[#6b635c] mt-1 flex gap-4">
                    <span className="flex-1">POC: {q.poc_id ? (job.maintenance_pocs && job.maintenance_pocs.id === q.poc_id ? job.maintenance_pocs.name : 'Assigned') : '—'}</span>
                    <span>Date: {q.date ? new Date(q.date).toLocaleDateString() : '—'}</span>
                    <span>Status: {q.status}</span>
                  </div>
                  <div className="text-xs mt-2 space-y-0.5">
                    {(q.line_items ? (Array.isArray(q.line_items) ? q.line_items : JSON.parse(q.line_items||'[]')) : []).map((item, idx) => (
                      <div key={idx} className="flex justify-between items-center py-1 border-b border-[#ebe8e4] last:border-0">
                        <span className="font-medium">{item.name}</span>
                        <div className="flex gap-4">
                          <span>{item.units} <span className="text-gray-400">unit</span></span>
                          <span>{item.cost} <span className="text-gray-400">/unit</span></span>
                          <span className="font-semibold text-right w-16">{Number(item.units||0)*Number(item.cost||0)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="text-xs font-medium mt-1">Total: {q.line_items ? (Array.isArray(q.line_items)?q.line_items:JSON.parse(q.line_items||'[]')).reduce((s,item)=>s+(Number(item.units||0)*Number(item.cost||0)),0) : q.cost}</div>
                  <div className="flex gap-2 mt-2">
                    {q.status !== 'approved' && (<button onClick={() => approveEstimate(q.id)} className="btn-primary text-[10px] px-2 py-0.5">Approve</button>)}
                    {q.status !== 'approved' && q.status !== 'rejected' && (<button onClick={() => rejectEstimate(q.id)} className="btn-danger text-[10px] px-2 py-0.5">Reject</button>)}
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-gray-400 italic">No estimates submitted yet.</p>
            )}
          </section>

          {/* Estimate Modal */}
          {showEstimateModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
              <div className="bg-white rounded-card shadow-2xl max-w-lg mx-4 p-6 border border-[#ebe8e4] w-full max-h-[90vh] overflow-y-auto">
                <h3 className="font-serif text-xl mb-2">New Estimate</h3>
                <label className="block mb-2 text-xs font-medium text-[#6b635c]">Date <input type="date" className="field text-sm w-full mt-0.5" value={estDate} onChange={e=>setEstDate(e.target.value)} /></label>
                <label className="block mb-2 text-xs font-medium text-[#6b635c]">POC <select className="field text-sm w-full mt-0.5 bg-white" value={estPoc} onChange={e=>setEstPoc(e.target.value)}><option value="">Select assigned POC</option>{(job.maintenance_pocs ? [job.maintenance_pocs] : []).map(p=> <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
                <LineItemsEditor lines={estLines} onChange={setEstLines} />
                <div className="flex gap-2">
                  <button onClick={saveEstimate} className="btn-primary text-sm px-4 py-2">Save Estimate</button>
                  <button onClick={()=>setShowEstimateModal(false)} className="btn-secondary text-sm px-4 py-2">Cancel</button>
                </div>
              </div>
            </div>
          )}

          {/* Completion Report */}
          <section className="panel bg-white border border-[#ebe8e4] rounded-card shadow-sm p-6">
            <div className="flex items-center justify-between mb-4 gap-3">
              <h2 className="font-serif text-xl">Completion Report</h2>
              {job.status === 'Completed' && (
                <button onClick={() => openCompletionForm('edit')} className="btn-secondary text-xs px-3 py-1">Put the record right</button>
              )}
            </div>

            {job.status !== 'Completed' ? (
              <p className="text-xs text-[#6b635c]">Not completed yet — editable until status reaches Completed.</p>
            ) : (
              <div className="space-y-4">
                {/* Who did the work */}
                <div className="text-sm">
                  <strong className="text-[#6b635c]">Completed by:</strong>{' '}
                  {(job.completed_pocs || []).length
                    ? job.completed_pocs.map(p => p.name).join(', ')
                    : <span className="text-gray-400 italic">Not recorded</span>}
                </div>

                {/* What it really cost */}
                <div>
                  <div className="text-sm mb-2">
                    <strong className="text-[#6b635c]">Actual cost:</strong>{' '}
                    {job.actual_cost != null
                      ? <span>₹{job.actual_cost}</span>
                      : <span className="text-gray-400 italic">Not recorded</span>}
                    {approvedQuote() && (
                      <span className="text-xs text-[#6b635c]"> · approved estimate ₹{approvedQuote().cost}</span>
                    )}
                  </div>
                  {actualItems.length > 0 ? (
                    <div className="text-xs">
                      {actualItems.map((item, i) => (
                        <div key={i} className="flex justify-between items-center py-1 border-b border-[#ebe8e4] last:border-0">
                          <span className="font-medium">{item.name}</span>
                          <div className="flex gap-4">
                            <span>{item.units} <span className="text-gray-400">unit</span></span>
                            <span>{item.cost} <span className="text-gray-400">/unit</span></span>
                            <span className="font-semibold text-right w-16">{Number(item.units || 0) * Number(item.cost || 0)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-gray-400 italic">No actuals recorded.</p>
                  )}
                </div>

                {/* The photograph of the finished work */}
                {job.completion_image ? (
                  <div>
                    {photoBroken ? (
                      <p className="text-xs text-[#6b635c]">
                        The photograph is on the books, but it could not be shown just now. Open it in Drive below.
                      </p>
                    ) : (
                      <img
                        src={`/api/maintenance/jobs/${job.id}/photo`}
                        alt="The finished work"
                        className="rounded border border-[#ebe8e4] max-h-96 w-auto"
                        onError={() => setPhotoBroken(true)}
                      />
                    )}
                    <div className="flex items-center gap-3 mt-3 flex-wrap">
                      <a href={job.completion_image} target="_blank" rel="noreferrer" className="text-xs text-[#8b6f4e] underline">Open in Google Drive</a>
                      <label className="btn-secondary text-xs px-3 py-1 cursor-pointer">
                        {photoBusy ? 'Saving...' : 'Replace the photograph'}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={e => { const f = e.target.files?.[0]; if (f) uploadPhoto(f); }}
                        />
                      </label>
                    </div>
                  </div>
                ) : (
                  <label className="btn-secondary text-xs px-3 py-1 cursor-pointer inline-block">
                    {photoBusy ? 'Saving...' : 'Add a photograph'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={e => { const f = e.target.files?.[0]; if (f) uploadPhoto(f); }}
                    />
                  </label>
                )}
              </div>
            )}
          </section>

          {/* Audit Log */}
          <section className="panel bg-white border border-[#ebe8e4] rounded-card shadow-sm p-6">
            <h2 className="font-serif text-xl mb-4">Audit Log</h2>
            {job.status === 'Approved' && (
              <div className="pill-good text-xs px-2 py-1 mb-3 inline-block">
                Approved — maintenance request approved{(() => {
                  const entry = auditEntries.find(e => String(e.action || '').toLowerCase() === 'approved');
                  return entry?.user_name ? ` by ${entry.user_name}` : '';
                })()}
              </div>
            )}
            {job.status === 'Rejected' && job.rejection_reason && <div className="pill-bad text-xs px-2 py-1 mb-3 inline-block">Rejected — {job.rejection_reason}</div>}
            <div className="space-y-2 text-xs">
              {auditEntries.length > 0 ? (
                auditEntries.map((entry, idx) => (
                  <div key={idx} className="flex gap-2 border-b border-dashed border-[#ebe8e4] py-1">
                    <span className="text-[#8b6f4e] whitespace-nowrap">{entry.timestamp ? new Date(entry.timestamp).toLocaleString() : ''}</span>
                    <span className="text-[#1e1812]">{entry.user_name || 'System'} — {entry.details || entry.action}</span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-gray-400 italic">No audit records found.</p>
              )}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
