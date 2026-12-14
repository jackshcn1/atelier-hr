'use client';
import { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { createClient } from '../../lib/supabaseClient';
import { attachSalary, salaryText } from '../../lib/employeeSalary';

const BASE_CATEGORIES = [
  { id: 'all', label: 'All Resources' },
  { id: 'sop', label: 'SOPs & Workflows' },
  { id: 'policy', label: 'Company Policies' },
  { id: 'food_safety', label: 'Food Safety & Hygiene' },
  { id: 'training', label: 'Training Materials' },
  { id: 'targets', label: 'Department Targets' }
];

function DocumentsHubContent() {
  const supabase = createClient();

  const [documents, setDocuments] = useState([]);
  const [clauseTemplates, setClauseTemplates] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [currentUserProfile, setCurrentUserProfile] = useState(null);
  const [employeeRecord, setEmployeeRecord] = useState(null);
  const [canManageDocs, setCanManageDocs] = useState(false);

  const searchParams = useSearchParams();
  const catQuery = searchParams.get('category');

  // Filters
  const [selectedCategory, setSelectedCategory] = useState(catQuery || 'all');
  const [selectedDept, setSelectedDept] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Upload/Create Document Modal state
  const [showModal, setShowModal] = useState(false);
  const [editingDocId, setEditingDocId] = useState(null);
  const [formTitle, setFormTitle] = useState('');
  const [formCategory, setFormCategory] = useState('sop');
  const [formDept, setFormDept] = useState('');
  const [formType, setFormType] = useState('article'); // 'article' | 'pdf'
  const [formDescription, setFormDescription] = useState('');
  const [formContent, setFormContent] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploading, setUploading] = useState(false);

  // Clause Template Modal state
  const [showClauseModal, setShowClauseModal] = useState(false);
  const [editingClauseId, setEditingClauseId] = useState(null);
  const [clauseName, setClauseName] = useState('');
  const [clauseText, setClauseText] = useState('');
  const [clauseApplicable, setClauseApplicable] = useState('department');
  const [clauseCondition, setClauseCondition] = useState('all');
  const [savingClause, setSavingClause] = useState(false);

  useEffect(() => {
    if (catQuery && (BASE_CATEGORIES.some(c => c.id === catQuery) || catQuery === 'all' || catQuery === 'onboarding_documentation')) {
      setSelectedCategory(catQuery);
    }
  }, [catQuery]);

  useEffect(() => {
    loadUserAndDocs();
  }, []);

  async function loadUserAndDocs() {
    setLoading(true);
    setError('');

    // 1. User & permissions
    const { data: { user } } = await supabase.auth.getUser();
    setCurrentUser(user);

    let isPrivileged = false;
    if (user) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();

      setCurrentUserProfile(profile);
      isPrivileged = !!(profile?.is_super_admin || profile?.role === 'admin' || profile?.role === 'hr_manager' || profile?.permissions?.manage_documents);
      setCanManageDocs(isPrivileged);

      // Fetch linked employee record
      if (user.email || profile?.employee_id) {
        const { data: emp } = await supabase
          .from('employees')
          .select('employee_id, name, designation, department, variable_pay_scheme')
          .or(`email.ilike.${user.email || ''},employee_id.eq.${profile?.employee_id || '0'}`)
          .maybeSingle();
        // **The salary is read from the table of its own.** This is the
        // person's own record, so the split shown on the document is their
        // own split and nobody else's.
        if (emp) await attachSalary(supabase, [emp]);
        setEmployeeRecord(emp || null);
      }
    }

    // 2. Fetch departments
    const { data: depts } = await supabase.from('departments').select('name').order('name');
    setDepartments((depts || []).map(d => d.name));

    // 3. Fetch company documents
    const { data: docs, error: docsErr } = await supabase
      .from('company_documents')
      .select('*')
      .order('id', { ascending: false });

    if (docsErr) setError(docsErr.message);
    else setDocuments(docs || []);

    // 4. If admin/HR, fetch onboarding clause templates
    if (isPrivileged) {
      const { data: clauses } = await supabase
        .from('onboarding_doc_templates')
        .select('*')
        .order('id');
      setClauseTemplates(clauses || []);
    }

    setLoading(false);
  }

  const categories = useMemo(() => {
    if (canManageDocs) {
      return [
        ...BASE_CATEGORIES,
        { id: 'onboarding_documentation', label: 'Onboarding Terms & Clauses' }
      ];
    }
    return BASE_CATEGORIES;
  }, [canManageDocs]);

  function handleOpenCreateModal(doc = null) {
    if (doc) {
      setEditingDocId(doc.id);
      setFormTitle(doc.title);
      setFormCategory(doc.category);
      setFormDept(doc.department || '');
      setFormType(doc.doc_type);
      setFormDescription(doc.description || '');
      setFormContent(doc.content_html || '');
      setSelectedFile(null);
    } else {
      setEditingDocId(null);
      setFormTitle('');
      setFormCategory('sop');
      setFormDept('');
      setFormType('article');
      setFormDescription('');
      setFormContent('');
      setSelectedFile(null);
    }
    setShowModal(true);
    setError('');
    setMessage('');
  }

  async function handleSaveDocument(e) {
    e.preventDefault();
    if (!formTitle.trim()) {
      setError('Please enter a document title.');
      return;
    }

    setUploading(true);
    setError('');

    let fileUrl = null;
    let fileName = null;

    if (formType === 'pdf' && selectedFile) {
      const ext = selectedFile.name.split('.').pop();
      const path = `company_docs/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

      const { data: uploadData, error: uploadErr } = await supabase.storage
        .from('documents')
        .upload(path, selectedFile, {
          cacheControl: '3600',
          upsert: true
        });

      if (uploadErr) {
        setError(`Failed to upload PDF: ${uploadErr.message}`);
        setUploading(false);
        return;
      }
      fileUrl = uploadData.path;
      fileName = selectedFile.name;
    }

    const payload = {
      title: formTitle.trim(),
      category: formCategory,
      department: formDept || null,
      doc_type: formType,
      description: formDescription.trim(),
      content_html: formType === 'article' ? formContent : null,
      updated_at: new Date().toISOString()
    };

    if (fileUrl) {
      payload.file_url = fileUrl;
      payload.file_name = fileName;
    }

    if (editingDocId) {
      const { error: updateErr } = await supabase
        .from('company_documents')
        .update(payload)
        .eq('id', editingDocId);

      if (updateErr) setError(updateErr.message);
      else {
        setMessage('✓ Document updated successfully.');
        setShowModal(false);
        loadUserAndDocs();
      }
    } else {
      payload.created_by = currentUser?.email || 'admin';
      const { error: insertErr } = await supabase
        .from('company_documents')
        .insert([payload]);

      if (insertErr) setError(insertErr.message);
      else {
        setMessage('✓ Document published successfully.');
        setShowModal(false);
        loadUserAndDocs();
      }
    }
    setUploading(false);
  }

  async function handleDeleteDocument(doc) {
    if (!window.confirm(`Delete document "${doc.title}"? This cannot be undone.`)) return;

    const { error: delErr } = await supabase
      .from('company_documents')
      .delete()
      .eq('id', doc.id);

    if (delErr) setError(delErr.message);
    else {
      setMessage('✓ Document removed.');
      loadUserAndDocs();
    }
  }

  // Clause Template CRUD
  function handleOpenClauseModal(clause = null) {
    if (clause) {
      setEditingClauseId(clause.id);
      setClauseName(clause.name);
      setClauseText(clause.clause_text);
      setClauseApplicable(clause.default_applicable || 'department');
      setClauseCondition(clause.default_condition || 'all');
    } else {
      setEditingClauseId(null);
      setClauseName('');
      setClauseText('');
      setClauseApplicable('department');
      setClauseCondition('all');
    }
    setShowClauseModal(true);
  }

  async function handleSaveClause(e) {
    e.preventDefault();
    if (!clauseName.trim() || !clauseText.trim()) return;
    setSavingClause(true);
    setError('');

    const payload = {
      name: clauseName.trim(),
      clause_text: clauseText.trim(),
      default_applicable: clauseApplicable,
      default_condition: clauseCondition.trim() || 'all',
      is_active: true,
      updated_at: new Date().toISOString()
    };

    if (editingClauseId) {
      const { error: upErr } = await supabase
        .from('onboarding_doc_templates')
        .update(payload)
        .eq('id', editingClauseId);
      if (upErr) setError(upErr.message);
      else {
        setMessage('✓ Onboarding clause template updated.');
        setShowClauseModal(false);
        loadUserAndDocs();
      }
    } else {
      const { error: insErr } = await supabase
        .from('onboarding_doc_templates')
        .insert([payload]);
      if (insErr) setError(insErr.message);
      else {
        setMessage('✓ Onboarding clause template created.');
        setShowClauseModal(false);
        loadUserAndDocs();
      }
    }
    setSavingClause(false);
  }

  async function handleDeleteClause(id) {
    if (!window.confirm('Delete this standing onboarding clause template?')) return;
    const { error: delErr } = await supabase.from('onboarding_doc_templates').delete().eq('id', id);
    if (delErr) setError(delErr.message);
    else {
      setMessage('✓ Clause template removed.');
      loadUserAndDocs();
    }
  }

  // Filtered documents list
  const filteredDocs = useMemo(() => {
    return documents.filter(doc => {
      if (selectedCategory !== 'all' && doc.category !== selectedCategory) return false;

      if (selectedDept !== 'all') {
        if (selectedDept === 'company_wide' && doc.department !== null) return false;
        if (selectedDept !== 'company_wide' && doc.department !== selectedDept && doc.department !== null) return false;
      }

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        doc.title.toLowerCase().includes(q) ||
        (doc.description || '').toLowerCase().includes(q) ||
        (doc.department || '').toLowerCase().includes(q) ||
        doc.category.toLowerCase().includes(q)
      );
    });
  }, [documents, selectedCategory, selectedDept, searchQuery]);

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">

        {/* Top Header */}
        <div className="page-head mb-8">
          <div className="flex-1 min-w-0">
            <h1 className="page-title">
              {selectedCategory === 'onboarding_documentation' ? 'Onboarding Terms & Clause Templates' : 'Training Materials & SOPs'}
            </h1>
            <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3">
              {selectedCategory === 'onboarding_documentation'
                ? 'Manage standing clauses, statutory terms, POSH policies, and merge-field rules that compile into the new hire onboarding packet'
                : 'Official restaurant workflows, standard operating procedures, hygiene protocols, and company policies'}
            </p>
          </div>

          {canManageDocs && (
            <div className="flex items-center gap-2 ml-auto">
              {selectedCategory === 'onboarding_documentation' ? (
                <button
                  type="button"
                  onClick={() => handleOpenClauseModal()}
                  className="btn-primary"
                >
                  Add Clause Template
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleOpenCreateModal()}
                  className="btn-primary"
                >
                  Upload / Create Document
                </button>
              )}
            </div>
          )}
        </div>

        {/* Notifications */}
        {message && (
          <div className="mb-4 p-3 bg-good-wash border border-good-rule text-good rounded-control text-sm flex items-center justify-between gap-3">
            <span>{message}</span>
            <button
              type="button"
              onClick={() => setMessage('')}
              className="text-good hover:opacity-70"
              aria-label="Dismiss"
            >
              ✕
            </button>
          </div>
        )}
        {error && (
          <div className="mb-4 p-3 bg-bad-wash border border-bad-rule text-bad rounded-control text-sm flex items-center justify-between gap-3">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError('')}
              className="text-bad hover:opacity-70"
              aria-label="Dismiss"
            >
              ✕
            </button>
          </div>
        )}

        {/* Category Tabs */}
        <div className="flex flex-wrap gap-1 border-b border-rule-soft mb-8 -mx-1 px-1">
          {categories.map(cat => {
            const isSelected = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-3 py-2 text-sm border-b-2 -mb-px transition-colors ${
                  isSelected
                    ? 'border-accent text-ink font-medium'
                    : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>

        {/* =========================================================================
            VIEW A: ONBOARDING CLAUSE TEMPLATES MANAGER (ADMIN ONLY)
            ========================================================================= */}
        {selectedCategory === 'onboarding_documentation' && canManageDocs ? (
          <div className="space-y-6">
            <section className="panel">
              <div className="panel-body">
                <div className="flex flex-wrap justify-between items-start gap-4 mb-4 pb-3 border-b border-rule-soft">
                  <div>
                    <h2 className="panel-title">Standing Onboarding Clause Templates</h2>
                    <p className="text-sm text-ink-muted mt-1">
                      These clause templates automatically merge with new hire data on the employee onboarding page.
                    </p>
                  </div>
                  <span className="pill pill-quiet">
                    {clauseTemplates.length} Templates Active
                  </span>
                </div>

                {/* Merge Fields Cheat-sheet */}
                <div className="mb-6 p-4 bg-warn-wash border border-warn-rule rounded-card text-xs text-ink-soft">
                  <div className="text-2xs uppercase tracking-wide text-ink-muted mb-2">
                    Available Merge Field Placeholders
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-2xs font-mono">
                    <div><strong className="text-ink">{'{{name}}'}</strong>: Candidate Name</div>
                    <div><strong className="text-ink">{'{{designation}}'}</strong>: Role / Title</div>
                    <div><strong className="text-ink">{'{{department}}'}</strong>: Department</div>
                    <div><strong className="text-ink">{'{{doj}}'}</strong>: Date of Joining</div>
                    <div><strong className="text-ink">{'{{fixed_salary}}'}</strong>: Monthly Fixed CTC</div>
                    <div><strong className="text-ink">{'{{variable_scheme}}'}</strong>: Incentive Scheme</div>
                    <div><strong className="text-ink">{'{{salary_split}}'}</strong>: Statutory Split</div>
                    <div><strong className="text-ink">{'{{assets_list}}'}</strong>: Issued Assets & Keys</div>
                    <div><strong className="text-ink">{'{{pf_esi_status}}'}</strong>: PF/ESI Coverage</div>
                    <div><strong className="text-ink">{'{{emergency_contact}}'}</strong>: Emergency Contact</div>
                  </div>
                </div>

                {/* Clause Templates List */}
                {clauseTemplates.length === 0 ? (
                  <div className="note text-center">
                    <p className="text-sm text-ink">No custom clause templates found.</p>
                    <p className="text-xs text-ink-muted mt-1">Default standard appointment terms will be used.</p>
                    <button
                      type="button"
                      onClick={() => handleOpenClauseModal()}
                      className="btn-primary text-xs mt-3 inline-block"
                    >
                      Add First Clause Template
                    </button>
                  </div>
                ) : (
                  <div className="hairline-list">
                    {clauseTemplates.map(clause => (
                      <div key={clause.id} className="py-4">
                        <div className="flex justify-between items-start gap-4">
                          <div>
                            <h3 className="font-serif text-base text-ink">{clause.name}</h3>
                            <div className="flex items-center gap-2 mt-1.5">
                              <span className="pill pill-quiet text-2xs">
                                Rule: {clause.default_applicable} ({clause.default_condition})
                              </span>
                            </div>
                          </div>
                          <div className="flex gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenClauseModal(clause)}
                              className="btn-secondary text-xs px-3 py-1.5"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteClause(clause.id)}
                              className="btn-quiet text-xs px-2 py-1.5 text-bad hover:bg-bad-wash"
                              aria-label="Delete this template"
                            >
                              ✕
                            </button>
                          </div>
                        </div>
                        <p className="text-xs text-ink-muted bg-page border border-rule-soft rounded-card p-3 font-mono leading-relaxed whitespace-pre-wrap mt-3">
                          {clause.clause_text}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        ) : (
          /* =========================================================================
              VIEW B: STANDARD COMPANY DOCUMENTS & SOPS
              ========================================================================= */
          <div>
            {/* Department Filter & Search Bar */}
            <div className="panel p-4 mb-6 flex gap-3 flex-wrap items-center">
              <input
                type="text"
                placeholder="Search SOPs, guidelines, policies..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="field flex-1 min-w-[240px]"
              />

              <div className="w-72">
                <select
                  value={selectedDept}
                  onChange={e => setSelectedDept(e.target.value)}
                  className="field"
                >
                  <option value="all">All Departments Scope</option>
                  <option value="company_wide">Company-Wide (All Staff)</option>
                  {departments.map(d => (
                    <option key={d} value={d}>{d} Department Only</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Documents Grid */}
            {/* Admin Master Variable Pay Policy Overview (Visible to Admins / Managers in Targets or All category) */}
            {(selectedCategory === 'targets' || selectedCategory === 'all') && canManageDocs && (
              <section className="panel mb-6">
                <div className="panel-body">
                  <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                    <div>
                      <div className="flex items-center gap-2 mb-2 flex-wrap">
                        <span className="pill pill-quiet">Admin Executive Master</span>
                        <span className="text-2xs text-ink-muted">
                          All Schemes, Metrics & Formulas in 1 Live Master Document
                        </span>
                      </div>
                      <h3 className="panel-title">Master Variable Pay Policy & Schemes Directory</h3>
                      <p className="text-sm text-ink-muted mt-2 max-w-2xl">
                        Executive reference document compiling all role-based variable incentive schemes (Captains, Kitchen, B2B, Delivery), metric weight allocations, benchmark qualification floors, and legal governance guidelines.
                      </p>
                    </div>

                    <div className="shrink-0 w-full sm:w-auto">
                      <a
                        href="/documents/master-variable-pay-policy"
                        className="btn-secondary w-full sm:w-auto justify-center"
                      >
                        Open Master Document →
                      </a>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Personalized Variable Pay Target Policy Card (Featured for Targets or All category) */}
            {(selectedCategory === 'targets' || selectedCategory === 'all') && (
              <section className="panel mb-6">
                <div className="panel-body">
                  <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                    <div>
                      <div className="flex items-center gap-2 mb-2 flex-wrap">
                        <span className="pill pill-quiet text-accent">Personalized Employee Policy</span>
                        <span className="text-2xs text-ink-muted">
                          Real-time Compensation & Scheme Sync
                        </span>
                      </div>
                      <h3 className="panel-title">My Variable Pay Target & Incentive Breakdown Document</h3>
                      <p className="text-sm text-ink-muted mt-2 max-w-2xl">
                        {employeeRecord ? (
                          <>
                            Tailored for <strong className="text-ink">{employeeRecord.name}</strong> ({employeeRecord.designation || 'Staff'} · {employeeRecord.department || 'General'}). Includes live Fixed vs Variable split ratio, assigned scheme metrics (<strong>{employeeRecord.variable_pay_scheme || 'Standard Scheme'}</strong>), target pool of <strong>{salaryText(employeeRecord.current_variable_salary)}/mo</strong>, and benchmark rules.
                          </>
                        ) : (
                          'View and print your customized variable incentive policy document showing exact percentage weights, maximum rupee earnings per metric, benchmark targets, and governance guidelines.'
                        )}
                      </p>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end gap-2 shrink-0 w-full sm:w-auto">
                      <a
                        href={employeeRecord ? `/documents/my-variable-pay-target?employee_id=${employeeRecord.employee_id}` : '/documents/my-variable-pay-target'}
                        className="btn-primary w-full sm:w-auto justify-center"
                      >
                        Open Policy Document →
                      </a>
                      {canManageDocs && (
                        <span className="text-2xs text-ink-muted hidden sm:inline">
                          Managers can switch staff inside viewer
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {loading ? (
              <div className="panel panel-body text-center p-12 text-ink-muted">
                Loading training materials and SOPs...
              </div>
            ) : filteredDocs.length === 0 ? (
              <div className="note text-center">
                <p className="text-sm text-ink">No documents found</p>
                <p className="text-xs text-ink-muted mt-1">
                  Try selecting another category or clear your search query.
                </p>
              </div>
            ) : (
              <div className="panel">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[44rem]">
                    <thead>
                      <tr>
                        <th className="table-head">Document</th>
                        <th className="table-head">Category</th>
                        <th className="table-head">Department</th>
                        <th className="table-head">Type</th>
                        <th className="table-head"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredDocs.map(doc => {
                        const catInfo = BASE_CATEGORIES.find(c => c.id === doc.category) || { label: doc.category };
                        const isPdf = doc.doc_type === 'pdf';

                        return (
                          <tr key={doc.id}>
                            <td className="table-cell align-top">
                              <span className="font-medium text-ink">{doc.title}</span>
                              {doc.description && (
                                <p className="text-xs text-ink-muted mt-1 max-w-xl line-clamp-2">
                                  {doc.description}
                                </p>
                              )}
                            </td>
                            <td className="table-cell align-top">
                              <span className="pill pill-quiet text-2xs whitespace-nowrap">{catInfo.label}</span>
                            </td>
                            <td className="table-cell align-top text-ink-muted">
                              {doc.department ? `${doc.department}` : 'All Staff'}
                            </td>
                            <td className="table-cell align-top text-ink-muted whitespace-nowrap">
                              {isPdf ? 'PDF Document' : 'Standard SOP'}
                            </td>
                            <td className="table-cell align-top whitespace-nowrap">
                              <div className="flex gap-2 items-center justify-end">
                                {canManageDocs && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenCreateModal(doc)}
                                    className="btn-quiet text-xs px-2 py-1"
                                  >
                                    Edit
                                  </button>
                                )}
                                <a
                                  href={`/documents/${doc.id}`}
                                  className="btn-secondary text-xs px-3 py-1.5"
                                >
                                  View Document →
                                </a>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* =========================================================================
            MODAL: CREATE / EDIT ONBOARDING CLAUSE TEMPLATE
            ========================================================================= */}
        {showClauseModal && (
          <div className="fixed inset-0 bg-ink/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-settle">
            <div className="panel panel-body max-w-xl w-full shadow-float">
              <div className="flex justify-between items-center pb-3 mb-4 border-b border-rule-soft">
                <h3 className="panel-title">
                  {editingClauseId ? 'Edit Onboarding Clause Template' : 'Add Onboarding Clause Template'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowClauseModal(false)}
                  className="btn-quiet text-sm px-2 py-1"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleSaveClause} className="space-y-4">
                <div>
                  <label className="field-label">Clause Title *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Asset Allocation & Key Liability Terms"
                    value={clauseName}
                    onChange={e => setClauseName(e.target.value)}
                    className="field"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="field-label">Default Applicability Rule</label>
                    <select
                      value={clauseApplicable}
                      onChange={e => setClauseApplicable(e.target.value)}
                      className="field"
                    >
                      <option value="department">Department Specific</option>
                      <option value="employment_type">Employment Contract Type</option>
                      <option value="assets_assigned">Assets or Keys Assigned</option>
                      <option value="pf_esi_applicable">PF / ESI Statutory Applicable</option>
                    </select>
                  </div>
                  <div>
                    <label className="field-label">Condition Value</label>
                    <input
                      type="text"
                      placeholder="e.g. all / Kitchen / accommodation"
                      value={clauseCondition}
                      onChange={e => setClauseCondition(e.target.value)}
                      className="field"
                    />
                  </div>
                </div>

                <div>
                  <label className="field-label">Clause Content (with merge fields) *</label>
                  <textarea
                    rows={6}
                    required
                    placeholder="The company agrees to employ {{name}} as {{designation}}..."
                    value={clauseText}
                    onChange={e => setClauseText(e.target.value)}
                    className="field font-mono"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-rule-soft">
                  <button
                    type="button"
                    onClick={() => setShowClauseModal(false)}
                    className="btn-secondary text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingClause}
                    className="btn-primary text-xs"
                  >
                    {savingClause ? 'Saving…' : 'Save Template'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* =========================================================================
            MODAL: UPLOAD / CREATE STANDARD COMPANY DOCUMENT
            ========================================================================= */}
        {showModal && (
          <div className="fixed inset-0 bg-ink/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-settle">
            <div className="panel panel-body max-w-2xl w-full shadow-float max-h-[90vh] overflow-y-auto">
              <div className="flex justify-between items-center pb-3 mb-4 border-b border-rule-soft">
                <h3 className="panel-title">
                  {editingDocId ? 'Edit Document' : 'Upload or Publish New Document'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="btn-quiet text-sm px-2 py-1"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleSaveDocument} className="space-y-4">
                <div>
                  <label className="field-label">Document Title *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Kitchen Opening & Hygiene Protocol"
                    value={formTitle}
                    onChange={e => setFormTitle(e.target.value)}
                    className="field"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="field-label">Resource Category</label>
                    <select
                      value={formCategory}
                      onChange={e => setFormCategory(e.target.value)}
                      className="field"
                    >
                      <option value="sop">SOPs & Workflows</option>
                      <option value="policy">Company Policies</option>
                      <option value="food_safety">Food Safety & Hygiene</option>
                      <option value="training">Training Materials</option>
                      <option value="targets">Department Targets</option>
                    </select>
                  </div>
                  <div>
                    <label className="field-label">Department Scope</label>
                    <select
                      value={formDept}
                      onChange={e => setFormDept(e.target.value)}
                      className="field"
                    >
                      <option value="">All Departments (Company-Wide)</option>
                      {departments.map(d => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="field-label">Short Description</label>
                  <input
                    type="text"
                    placeholder="Brief 1-sentence summary of this document..."
                    value={formDescription}
                    onChange={e => setFormDescription(e.target.value)}
                    className="field"
                  />
                </div>

                <div>
                  <label className="field-label">Document Format</label>
                  <div className="flex gap-4 text-sm text-ink">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="docFormat"
                        checked={formType === 'article'}
                        onChange={() => setFormType('article')}
                      />
                      <span>Write In-App Article / SOP</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="docFormat"
                        checked={formType === 'pdf'}
                        onChange={() => setFormType('pdf')}
                      />
                      <span>Upload PDF File</span>
                    </label>
                  </div>
                </div>

                {formType === 'pdf' ? (
                  <div className="p-4 bg-page border border-dashed border-rule rounded-card">
                    <label className="field-label">Select PDF File from Computer</label>
                    <input
                      type="file"
                      accept=".pdf"
                      onChange={e => setSelectedFile(e.target.files?.[0] || null)}
                      className="field py-1"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="field-label">SOP / Policy Content (HTML or formatted text)</label>
                    <textarea
                      rows={8}
                      placeholder="Enter full workflow instructions, guidelines, and rules..."
                      value={formContent}
                      onChange={e => setFormContent(e.target.value)}
                      className="field font-mono"
                    />
                  </div>
                )}

                <div className="flex justify-between items-center pt-3 border-t border-rule-soft">
                  {editingDocId ? (
                    <button
                      type="button"
                      onClick={() => {
                        const doc = documents.find(d => d.id === editingDocId);
                        if (doc) handleDeleteDocument(doc);
                      }}
                      className="btn-quiet text-xs text-bad hover:bg-bad-wash"
                    >
                      Delete Document
                    </button>
                  ) : <div />}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setShowModal(false)}
                      className="btn-secondary text-xs"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={uploading}
                      className="btn-primary text-xs"
                    >
                      {uploading ? 'Publishing…' : 'Publish Document'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}

export default function DocumentsPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-page text-ink">
          <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
            <p className="text-sm text-ink-muted">Loading documents…</p>
          </div>
        </main>
      }
    >
      <DocumentsHubContent />
    </Suspense>
  );
}
