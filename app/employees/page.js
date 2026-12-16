'use client';
import { useEffect, useState, useMemo } from 'react';
import { createClient } from '../../lib/supabaseClient';
import { computeSalarySplit } from '../../lib/salarySplit';
import { saveSalary, EMPLOYEE_DIRECTORY_COLUMNS } from '../../lib/employeeSalary';
import { syncEmployeeAccess } from '../../lib/employeeAccess';
import { isEmployed, statusShortLabel } from '../../lib/employmentStatus';

const initialEmptyForm = {
  // 1. Role & Job Basics
  employee_id: '',
  name: '',
  designation: '',
  department: 'Service',
  employment_type: 'full-time',
  date_of_joining: '',
  probation_end_date: '',
  reporting_manager_id: '',
  standard_hours_per_day: 10,

  // 2. Personal & Contact Details
  phone: '',
  email: '',
  dob: '',
  gender: '',
  blood_group: '',
  address: '',
  emergency_contact_name: '',
  emergency_contact_phone: '',
  previous_work_history: '',
  education_history: '',
  notes: '',

  // 3. Identification
  id_proof_type: 'Aadhaar',
  id_proof_number: '',

  // 4. Compensation & Variable Pay
  current_fixed_salary: '',
  current_variable_salary: '',
  variable_pay_scheme: '',
  pf_applicable: false,
  pf_number: '',
  esi_applicable: false,
  esi_number: '',
  accommodation_provided: false,

  // 5. Bank Details (Admin-Only Sensitive)
  bank_account_holder_name: '',
  bank_name: '',
  bank_ifsc_code: '',
  bank_account_number: ''
};

const initialAssetsForm = {
  uniform: {
    enabled: true,
    name: 'Uniform',
    asset_number: '',
    units: 2,
    deposit_amount: 500,
    date_issued: '',
    status: 'Issued'
  },
  accommodation: {
    enabled: false,
    name: 'Company Accommodation',
    asset_number: '',
    units: 1,
    deposit_amount: 2000,
    date_issued: '',
    status: 'Issued'
  },
  custom: []
};

const DEFAULT_ONBOARDING_CLAUSES = [
  {
    id: 1,
    name: '1. Offer Letter & Appointment Terms',
    default_applicable: 'employment_type',
    default_condition: 'all',
    clause_text: 'We are pleased to confirm your appointment at Atelier as {{designation}} in the {{department}} department, commencing on {{doj}}. Your employment is on a {{employment_type}} basis with standard daily operational hours of 10 hours per shift. You agree to perform the duties assigned to your role diligently and adhere to all operational guidelines.'
  },
  {
    id: 2,
    name: '2. Compensation Structure & Statutory Payment Plan',
    default_applicable: 'employment_type',
    default_condition: 'all',
    clause_text: 'Your monthly compensation is set at a Fixed Gross CTC of {{fixed_salary}} per month. In addition, you are eligible for the Variable Incentive Scheme ({{variable_scheme}}). Statutory Kerala payroll allocations apply as follows: {{salary_split}}. Statutory coverage: {{pf_esi_status}}. Salaries are disbursed monthly following attendance verification.'
  },
  {
    id: 3,
    name: '3. Code of Conduct, Punctuality & Attendance Policy',
    default_applicable: 'department',
    default_condition: 'all',
    clause_text: 'Atelier maintains high standards of guest hospitality and hygiene. Punctual attendance for scheduled shifts is mandatory. Any planned leave must be requested at least 7 days in advance. Unexcused absence or absconding without notice will result in disciplinary action and forfeiting of accrued variable incentives.'
  },
  {
    id: 4,
    name: '4. Prevention of Sexual Harassment (POSH) Policy',
    default_applicable: 'department',
    default_condition: 'all',
    clause_text: 'Atelier is committed to providing a safe, respectful, and dignified work environment for all employees. Harassment of any nature—verbal, physical, or psychological—will not be tolerated and is subject to immediate disciplinary termination and legal reporting under the POSH Act, 2013.'
  },
  {
    id: 5,
    name: '5. Asset Allocation, Uniforms & Security Deposits',
    default_applicable: 'assets_assigned',
    default_condition: 'assets_assigned',
    clause_text: 'The company has issued the following assets and equipment for your operational duties: {{assets_list}}. You are required to maintain all items in clean, undamaged condition. In the event of loss or willful damage, repair/replacement charges will be deducted from your deposit or final salary clearance.'
  },
  {
    id: 6,
    name: '6. Company Accommodation & Facility Guidelines',
    default_applicable: 'assets_assigned',
    default_condition: 'accommodation',
    clause_text: 'Staff utilizing company accommodation agree to maintain cleanliness, adhere to quiet hours, respect fellow residents, and safeguard all room keys and furnishings. The accommodation deposit of {{assets_list}} is refundable upon exit handover in good order.'
  },
  {
    id: 7,
    name: '7. Confidentiality, Food Safety & Non-Disclosure',
    default_applicable: 'department',
    default_condition: 'all',
    clause_text: 'All recipes, culinary preparation methods, vendor pricing, guest details, and financial metrics of Atelier are strictly proprietary. You agree not to disclose, replicate, or share any trade secrets or proprietary workflows with external third parties during or after your tenure.'
  }
];

export default function EmployeesPage() {
  const supabase = createClient();
  const [employees, setEmployees] = useState([]); // active + on-notice only
  const [allEmployees, setAllEmployees] = useState([]); // every status, for manager lookups
  const [departments, setDepartments] = useState([]);
  const [designations, setDesignations] = useState([]);
  const [schemes, setSchemes] = useState([]);
  const [depositSettings, setDepositSettings] = useState({ uniform_deposit_amount: 500, accommodation_deposit_amount: 2000 });
  const [payrollSettings, setPayrollSettings] = useState({ basic_da_floor: 18000, hra_split_percent: 50 });

  // Filter states (multi-select / toggle arrays)
  const [selectedDepts, setSelectedDepts] = useState([]); // empty = all
  const [selectedStatuses, setSelectedStatuses] = useState(['active', 'on-notice']); // default active + on-notice

  const [form, setForm] = useState(initialEmptyForm);
  const [assetsForm, setAssetsForm] = useState(initialAssetsForm);
  const [showForm, setShowForm] = useState(false);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(null);
  const [idFrontFile, setIdFrontFile] = useState(null);
  const [idBackFile, setIdBackFile] = useState(null);

  // Onboarding Clause Templates & Signed Tracking inside Drawer
  const [clauseTemplates, setClauseTemplates] = useState(DEFAULT_ONBOARDING_CLAUSES);
  const [selectedClauses, setSelectedClauses] = useState({});
  const [customClauseTexts, setCustomClauseTexts] = useState({});

  // Physical Signed Document Upload & Verification
  const [isSignedCollected, setIsSignedCollected] = useState(false);
  const [signedDate, setSignedDate] = useState(new Date().toISOString().slice(0, 10));
  const [signedFile, setSignedFile] = useState(null);

  // Modal Preview for Document Printing / Download
  const [previewModalOpen, setPreviewModalOpen] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load() {
    const [all, depts, desigs, schemeData, depSetData, tmplData, pSetData] = await Promise.all([
      supabase.from('employees').select(EMPLOYEE_DIRECTORY_COLUMNS).is('deleted_at', null).order('name'),
      supabase.from('departments').select('name').order('name'),
      supabase.from('designations').select('*').order('name'),
      supabase.from('variable_pay_schemes').select('name, display_name').eq('is_active', true),
      supabase.from('deposit_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('onboarding_doc_templates').select('*').eq('is_active', true).order('id'),
      supabase.from('payroll_settings').select('*').eq('id', 1).maybeSingle()
    ]);

    if (all.error) setError(all.error.message);
    else {
      setEmployees(all.data || []);
      setAllEmployees(all.data || []);
    }
    setDepartments((depts.data || []).map(d => d.name));
    setDesignations(desigs.data || []);
    setSchemes(schemeData.data || []);
    if (pSetData?.data) setPayrollSettings(pSetData.data);

    if (depSetData?.data) {
      setDepositSettings(depSetData.data);
      setAssetsForm(prev => ({
        ...prev,
        uniform: {
          ...prev.uniform,
          deposit_amount: depSetData.data.uniform_deposit_amount ?? 500
        },
        accommodation: {
          ...prev.accommodation,
          deposit_amount: depSetData.data.accommodation_deposit_amount ?? 2000
        }
      }));
    }

    const loadedClauses = (tmplData?.data && tmplData.data.length > 0) ? tmplData.data : DEFAULT_ONBOARDING_CLAUSES;
    setClauseTemplates(loadedClauses);
    syncClauseSelection(loadedClauses, form, initialAssetsForm);
  }

  function syncClauseSelection(clauses, currentForm, currentAssets) {
    const sel = {};
    const texts = {};
    const hasAssets = !!currentAssets.uniform.enabled || currentAssets.custom.length > 0;
    const hasAccommodation = !!currentAssets.accommodation.enabled || !!currentForm.accommodation_provided;
    const hasPfEsi = !!currentForm.pf_applicable || !!currentForm.esi_applicable;

    clauses.forEach(c => {
      texts[c.id] = c.clause_text;
      let isApplicable = true;

      if (c.default_applicable === 'assets_assigned') {
        if (c.default_condition === 'accommodation') {
          isApplicable = hasAccommodation;
        } else {
          isApplicable = hasAssets;
        }
      } else if (c.default_applicable === 'pf_esi_applicable') {
        isApplicable = hasPfEsi;
      } else if (c.default_applicable === 'department' && c.default_condition !== 'all') {
        isApplicable = c.default_condition === currentForm.department;
      } else if (c.default_applicable === 'employment_type' && c.default_condition !== 'all') {
        isApplicable = c.default_condition === currentForm.employment_type;
      }

      sel[c.id] = isApplicable;
    });

    setSelectedClauses(sel);
    setCustomClauseTexts(texts);
  }

  useEffect(() => { load(); }, []);

  // Whenever key triggers change in form, refresh auto-checked clauses
  useEffect(() => {
    syncClauseSelection(clauseTemplates, form, assetsForm);
  }, [form.department, form.employment_type, form.pf_applicable, form.esi_applicable, form.accommodation_provided, assetsForm.uniform.enabled, assetsForm.accommodation.enabled, assetsForm.custom.length]);

  function handlePhotoChange(e) {
    const file = e.target.files?.[0];
    if (file) {
      setPhotoFile(file);
      setPhotoPreview(URL.createObjectURL(file));
    }
  }

  // Generate Document HTML and Data for Printing or Modal Preview
  const compiledDocData = useMemo(() => {
    const split = computeSalarySplit(form.current_fixed_salary || 0, payrollSettings);
    const splitText = `Basic+DA: ₹${split.basic_da.toLocaleString('en-IN')}, HRA: ₹${split.hra.toLocaleString('en-IN')}, Other Allowances: ₹${split.other_allowances.toLocaleString('en-IN')}`;

    const assetsList = [];
    if (assetsForm.uniform.enabled) {
      assetsList.push(`Uniform (${assetsForm.uniform.units || 2} sets, ${assetsForm.uniform.asset_number || 'Standard'}, Deposit: ₹${assetsForm.uniform.deposit_amount || 0})`);
    }
    if (assetsForm.accommodation.enabled || form.accommodation_provided) {
      assetsList.push(`Company Accommodation (${assetsForm.accommodation.asset_number || 'Room Key'}, Deposit: ₹${assetsForm.accommodation.deposit_amount || 0})`);
    }
    assetsForm.custom.forEach(c => {
      if (c.name) assetsList.push(`${c.name} (${c.units || 1} units, ${c.asset_number || '—'}, Deposit: ₹${c.deposit_amount || 0})`);
    });
    const assetsText = assetsList.length > 0 ? assetsList.join('; ') : 'No physical assets issued';

    const pfEsiText = `PF: ${form.pf_applicable ? 'Applicable' : 'Not Applicable'}, ESI: ${form.esi_applicable ? 'Applicable' : 'Not Applicable'}`;
    const emergencyText = `${form.emergency_contact_name || '—'} (${form.emergency_contact_phone || '—'})`;

    const mergeMap = {
      '{{name}}': form.name || 'Candidate',
      '{{designation}}': form.designation || 'Staff Member',
      '{{department}}': form.department || 'General',
      '{{doj}}': form.date_of_joining || new Date().toISOString().slice(0, 10),
      '{{employment_type}}': form.employment_type || 'full-time',
      '{{fixed_salary}}': `₹${Number(form.current_fixed_salary || 0).toLocaleString('en-IN')}`,
      '{{variable_scheme}}': `Target: ₹${Number(form.current_variable_salary || 0).toLocaleString('en-IN')}/mo (${form.variable_pay_scheme || 'Standard Scheme'})`,
      '{{salary_split}}': splitText,
      '{{assets_list}}': assetsText,
      '{{pf_esi_status}}': pfEsiText,
      '{{emergency_contact}}': emergencyText
    };

    const activeTemplates = clauseTemplates.filter(t => selectedClauses[t.id]);
    const clausesWithMerged = activeTemplates.map(t => {
      let text = customClauseTexts[t.id] || t.clause_text;
      Object.entries(mergeMap).forEach(([k, v]) => {
        text = text.split(k).join(v);
      });
      return { id: t.id, name: t.name, text };
    });

    return {
      name: form.name || 'Candidate',
      refCode: form.employee_id || 'PENDING',
      designation: form.designation || 'Staff',
      department: form.department || 'General',
      doj: form.date_of_joining || new Date().toISOString().slice(0, 10),
      fixedSalary: `₹${Number(form.current_fixed_salary || 0).toLocaleString('en-IN')}/mo`,
      variableTarget: `₹${Number(form.current_variable_salary || 0).toLocaleString('en-IN')}/mo`,
      empType: form.employment_type || 'Full-time',
      phone: form.phone || '—',
      clauses: clausesWithMerged
    };
  }, [form, assetsForm, payrollSettings, clauseTemplates, selectedClauses, customClauseTexts]);

  // Open modal preview or print
  function handleDownloadPrintClick() {
    if (!form.name.trim()) {
      setError('Please enter at least the candidate name before previewing or printing the agreement.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setPreviewModalOpen(true);
  }

  function triggerBrowserPrint() {
    const clausesHtml = compiledDocData.clauses.map(c => (
      `<div style="margin-bottom: 18px;">
        <h3 style="font-family: Georgia, serif; font-size: 13px; font-weight: bold; margin: 0 0 4px 0; color: #1A1613; border-bottom: 1px solid #E2DCD2; padding-bottom: 2px;">${c.name}</h3>
        <p style="margin: 0; line-height: 1.6; color: #57504A; font-size: 11px; white-space: pre-wrap;">${c.text}</p>
      </div>`
    )).join('');

    const htmlContent = `<!DOCTYPE html>
<html>
<head>
  <title>Onboarding Agreement — ${compiledDocData.name}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 15mm; }
    body { font-family: system-ui, -apple-system, sans-serif; font-size: 11px; color: #1A1613; margin: 20px auto; max-width: 750px; line-height: 1.5; }
    h1, h2, h3 { font-family: Georgia, serif; }
    .header { border-bottom: 2px solid #1A1613; padding-bottom: 10px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: flex-end; }
    .summary { background: #F7F4EF; border: 1px solid #E2DCD2; border-radius: 4px; padding: 10px; margin-bottom: 18px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; font-size: 11px; }
    .label { font-size: 9px; text-transform: uppercase; color: #7A7168; font-weight: bold; display: block; }
    .declaration { background: #F7F4EF; border: 1px solid #E2DCD2; border-radius: 4px; padding: 12px; margin: 24px 0 32px 0; font-size: 11px; }
    .sig-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #E2DCD2; }
    .sig-line { border-bottom: 1px solid #1A1613; padding-bottom: 40px; margin-bottom: 4px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div style="font-size: 20px; font-weight: bold; font-family: Georgia, serif;">ATELIER HOSPITALITY</div>
      <div style="font-size: 10px; text-transform: uppercase; letter-spacing: 1px; color: #7A7168; font-weight: 600;">Official Appointment & Onboarding Compliance Agreement</div>
    </div>
    <div style="text-align: right; font-size: 10px; color: #7A7168; font-family: monospace;">
      <div>Ref Code: <strong>${compiledDocData.refCode}</strong></div>
      <div>Date: ${compiledDocData.doj}</div>
    </div>
  </div>

  <div class="summary">
    <div><span class="label">Candidate Name</span><strong>${compiledDocData.name}</strong></div>
    <div><span class="label">Designation</span><span>${compiledDocData.designation}</span></div>
    <div><span class="label">Department</span><span>${compiledDocData.department}</span></div>
    <div><span class="label">Date of Joining</span><span>${compiledDocData.doj}</span></div>
    <div><span class="label">Fixed Salary (CTC)</span><span>${compiledDocData.fixedSalary}</span></div>
    <div><span class="label">Variable Target</span><span>${compiledDocData.variableTarget}</span></div>
    <div><span class="label">Employment Type</span><span style="text-transform: capitalize;">${compiledDocData.empType}</span></div>
    <div><span class="label">Contact Phone</span><span>${compiledDocData.phone}</span></div>
  </div>

  <div>${clausesHtml}</div>

  <div class="declaration">
    <div style="font-weight: bold; margin-bottom: 4px;">Declaration & Acceptance:</div>
    <div>I, <strong>${compiledDocData.name}</strong>, acknowledge that I have read, understood, and received a copy of the above terms of employment, compensation breakdown, code of conduct, POSH guidelines, and asset allocation schedule. I unconditionally agree to abide by all the policies and procedures established by Atelier.</div>
  </div>

  <div class="sig-grid">
    <div>
      <div class="sig-line"></div>
      <strong>${compiledDocData.name}</strong>
      <div style="font-size: 9px; color: #7A7168; text-transform: uppercase;">Employee Signature & Date</div>
    </div>
    <div>
      <div class="sig-line"></div>
      <strong>Atelier Operations / HR</strong>
      <div style="font-size: 9px; color: #7A7168; text-transform: uppercase;">Authorized Management Signatory & Date</div>
    </div>
  </div>
</body>
</html>`;

    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const printWindow = window.open(blobUrl, '_blank');
    if (printWindow) {
      printWindow.onload = () => {
        printWindow.focus();
        printWindow.print();
      };
    } else {
      // Fallback: download HTML directly if popup is blocked
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `Onboarding_Agreement_${compiledDocData.name.replace(/\s+/g, '_')}.html`;
      a.click();
    }
  }

  async function handleAdd(e, saveAsDraft = false) {
    if (e) e.preventDefault();
    setError('');
    const cleanId = form.employee_id.trim();
    if (!cleanId) { setError('Employee ID (Petpooja code) is required.'); return; }
    if (!form.name.trim()) { setError('Employee name is required.'); return; }

    setSubmitting(true);

    try {
      // 1. Upload photo if attached
      let passportUrl = null;
      if (photoFile) {
        const pPath = `passport-photos/${cleanId}-${Date.now()}-${photoFile.name}`;
        const { error: pErr } = await supabase.storage.from('documents').upload(pPath, photoFile);
        if (!pErr) passportUrl = pPath;
      }

      // 2. Upload ID proof scans if attached
      let idFrontUrl = null;
      let idBackUrl = null;
      if (idFrontFile) {
        const fPath = `id-proofs/${cleanId}-front-${Date.now()}-${idFrontFile.name}`;
        const { error: fErr } = await supabase.storage.from('documents').upload(fPath, idFrontFile);
        if (!fErr) idFrontUrl = fPath;
      }
      if (idBackFile) {
        const bPath = `id-proofs/${cleanId}-back-${Date.now()}-${idBackFile.name}`;
        const { error: bErr } = await supabase.storage.from('documents').upload(bPath, idBackFile);
        if (!bErr) idBackUrl = bPath;
      }

      // 3. Upload scanned signed onboarding document if attached
      let signedDocPath = null;
      if (signedFile) {
        const sPath = `onboarding-signed/${cleanId}-${Date.now()}-${signedFile.name}`;
        const { error: sErr } = await supabase.storage.from('documents').upload(sPath, signedFile);
        if (!sErr) signedDocPath = sPath;
      }

      // 4. Determine Gated Onboarding Status
      const isAccommodationActive = !!assetsForm.accommodation.enabled || !!form.accommodation_provided;
      const hasId = !!(form.id_proof_number.trim() || idFrontUrl);
      const hasBank = !!(form.bank_account_number.trim() && form.bank_ifsc_code.trim());
      const hasComp = Number(form.current_fixed_salary) > 0;
      const hasContact = !!(form.emergency_contact_name.trim() && form.emergency_contact_phone.trim());

      let calcOnboardingStatus = 'Draft';
      if (saveAsDraft) {
        calcOnboardingStatus = 'Draft';
      } else if (isSignedCollected && hasComp && hasBank && hasId && hasContact) {
        calcOnboardingStatus = 'Active';
      } else if (hasComp) {
        calcOnboardingStatus = 'Compensation Set';
      } else if (hasId || hasBank) {
        calcOnboardingStatus = 'Documents Pending';
      }

      const empPayload = {
        employee_id: cleanId,
        name: form.name.trim(),
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        designation: form.designation.trim() || null,
        department: form.department || null,
        employment_type: form.employment_type || 'full-time',
        date_of_joining: form.date_of_joining || null,
        probation_end_date: form.probation_end_date || null,
        reporting_manager_id: form.reporting_manager_id || null,
        standard_hours_per_day: Number(form.standard_hours_per_day) || 10,
        dob: form.dob || null,
        gender: form.gender || null,
        blood_group: form.blood_group || null,
        address: form.address.trim() || null,
        emergency_contact_name: form.emergency_contact_name.trim() || null,
        emergency_contact_phone: form.emergency_contact_phone.trim() || null,
        id_proof_type: form.id_proof_type || null,
        passport_photo_url: passportUrl,
        previous_work_history: form.previous_work_history.trim() || null,
        education_history: form.education_history.trim() || null,
        notes: form.notes.trim() || null,
        pf_applicable: !!form.pf_applicable,
        esi_applicable: !!form.esi_applicable,
        accommodation_provided: isAccommodationActive,
        uniform_deposit_applicable: assetsForm.uniform.enabled ? 'true' : 'false',
        variable_pay_scheme: form.variable_pay_scheme || null,
        onboarding_status: calcOnboardingStatus,
        status: 'active'
      };

      const { error: empError } = await supabase.from('employees').insert([empPayload]);
      if (empError) {
        setError(empError.message);
        setSubmitting(false);
        return;
      }

      // **The salary goes to the table of its own**, the one the app reads it
      // from now on. It is not a field of the employee's record any more.
      await saveSalary(supabase, cleanId, {
        fixed: Number(form.current_fixed_salary) || 0,
        variable: Number(form.current_variable_salary) || 0,
      });

      // 5. Insert into employee_sensitive_info table
      const hasSensitive = form.id_proof_number || idFrontUrl || idBackUrl || form.pf_number || form.esi_number || form.bank_account_number || form.bank_account_holder_name || form.bank_name || form.bank_ifsc_code;
      if (hasSensitive) {
        await supabase.from('employee_sensitive_info').upsert([{
          employee_id: cleanId,
          id_proof_number: form.id_proof_number.trim() || null,
          id_proof_front_url: idFrontUrl,
          id_proof_back_url: idBackUrl,
          pf_number: form.pf_number.trim() || null,
          esi_number: form.esi_number.trim() || null,
          bank_account_holder_name: form.bank_account_holder_name.trim() || form.name.trim(),
          bank_name: form.bank_name.trim() || null,
          bank_ifsc_code: form.bank_ifsc_code.trim() || null,
          bank_account_number: form.bank_account_number.trim() || null
        }]);
      }

      // 6. Insert Assets into employee_assets
      const assetsToInsert = [];
      const defaultDate = form.date_of_joining || new Date().toISOString().slice(0, 10);

      if (assetsForm.uniform.enabled) {
        assetsToInsert.push({
          employee_id: cleanId,
          name: assetsForm.uniform.name.trim() || 'Uniform',
          asset_number: assetsForm.uniform.asset_number.trim() || null,
          units: Number(assetsForm.uniform.units) || 1,
          deposit_amount: Number(assetsForm.uniform.deposit_amount) || 0,
          date_issued: assetsForm.uniform.date_issued || defaultDate,
          date_handed_over: assetsForm.uniform.date_issued || defaultDate,
          status: 'Issued',
          returned: false
        });
      }

      if (isAccommodationActive) {
        assetsToInsert.push({
          employee_id: cleanId,
          name: assetsForm.accommodation.name.trim() || 'Company Accommodation',
          asset_number: assetsForm.accommodation.asset_number.trim() || null,
          units: Number(assetsForm.accommodation.units) || 1,
          deposit_amount: Number(assetsForm.accommodation.deposit_amount) || 0,
          date_issued: assetsForm.accommodation.date_issued || defaultDate,
          date_handed_over: assetsForm.accommodation.date_issued || defaultDate,
          status: 'Issued',
          returned: false
        });
      }

      assetsForm.custom.forEach(item => {
        if (item.name && item.name.trim()) {
          assetsToInsert.push({
            employee_id: cleanId,
            name: item.name.trim(),
            asset_number: item.asset_number?.trim() || null,
            units: Number(item.units) || 1,
            deposit_amount: Number(item.deposit_amount) || 0,
            date_issued: item.date_issued || defaultDate,
            date_handed_over: item.date_issued || defaultDate,
            status: item.status || 'Issued',
            returned: item.status === 'Returned'
          });
        }
      });

      if (assetsToInsert.length > 0) {
        await supabase.from('employee_assets').insert(assetsToInsert);
      }

      // 7. Snapshot deposits into employee_deposits
      const depositRows = assetsToInsert
        .filter(a => Number(a.deposit_amount) > 0)
        .map(a => ({
          employee_id: cleanId,
          deposit_type: a.name.toLowerCase().includes('accommodation') ? 'accommodation' : 'uniform',
          amount: Number(a.deposit_amount)
        }));
      if (depositRows.length > 0) {
        await supabase.from('employee_deposits').insert(depositRows);
      }

      // 8. Snapshot initial salary into salary_history
      if (form.current_fixed_salary || form.current_variable_salary) {
        const { data: settings } = await supabase.from('payroll_settings').select('*').eq('id', 1).single();
        const split = computeSalarySplit(form.current_fixed_salary, settings);
        await supabase.from('salary_history').insert([{
          employee_id: cleanId,
          fixed: Number(form.current_fixed_salary) || 0,
          variable: Number(form.current_variable_salary) || 0,
          ...split,
          effective_from: form.date_of_joining || new Date().toISOString().slice(0, 10),
          reason: 'Starting salary (Onboarding)'
        }]);
      }

      // 9. Save Onboarding Acknowledgment record
      const activeClauseNames = clauseTemplates.filter(t => selectedClauses[t.id]).map(t => t.name);
      const ackPayload = {
        employee_id: cleanId,
        clauses_merged: activeClauseNames,
        pdf_url: signedDocPath,
        signed_collected: isSignedCollected,
        signed_collected_date: isSignedCollected ? signedDate : null,
        signed_by_employee: form.name.trim(),
        signed_by_hr: (await supabase.auth.getUser()).data.user?.email || 'HR Operations'
      };
      const { data: ackData } = await supabase.from('onboarding_acknowledgments').insert([ackPayload]).select().maybeSingle();
      if (ackData?.id) {
        await supabase.from('employees').update({ acknowledgment_id: ackData.id }).eq('employee_id', cleanId);
      }

      // 10. The account. **An employee is made a user when their profile is
      // made and marked Active** — so the account is there before they arrive,
      // and their access can be set before they arrive too.
      const account = await syncEmployeeAccess(cleanId);

      // Reset form & state
      setForm(initialEmptyForm);
      setAssetsForm({
        ...initialAssetsForm,
        uniform: { ...initialAssetsForm.uniform, deposit_amount: depositSettings.uniform_deposit_amount ?? 500 },
        accommodation: { ...initialAssetsForm.accommodation, deposit_amount: depositSettings.accommodation_deposit_amount ?? 2000 }
      });
      setPhotoFile(null);
      setPhotoPreview(null);
      setIdFrontFile(null);
      setIdBackFile(null);
      setSignedFile(null);
      setIsSignedCollected(false);
      setShowForm(false);
      setSubmitting(false);
      setMessage(
        account?.ok
          ? `${form.name.trim()} successfully onboarded with status: ${calcOnboardingStatus}`
          : `${form.name.trim()} successfully onboarded with status: ${calcOnboardingStatus} (The sign-in account will be made in a moment.)`
      );
      load();
    } catch (err) {
      setError(err.message || 'Failed to create employee.');
      setSubmitting(false);
    }
  }

  return (
    <div className="pb-10">
      {/* Top Header */}
      <div className="page-head">
        <div>
          <h1 className="page-title">Employees</h1>
          <p className="page-purpose">Everyone on the staff list, with the department and status filters</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setShowForm(s => !s)}
            className={showForm ? 'btn-secondary' : 'btn-primary'}
          >
            {showForm ? 'Close Form' : 'Add New Employee'}
          </button>
        </div>
      </div>

      <div className="panel">
        <div className="panel-body flex flex-col gap-3">
        {/* Status Filters */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-medium text-ink-muted min-w-[60px]">Status:</span>
          {[
            { id: 'active', label: 'Active', tone: 'pill-good' },
            { id: 'on-notice', label: 'On Notice', tone: 'pill-warn' },
            { id: 'exited', label: 'Exited', tone: 'pill-bad' },
            { id: 'left', label: 'Left', tone: 'pill-bad' },
            { id: 'terminated', label: 'Terminated', tone: 'pill-bad' }
          ].map(st => {
            const isSelected = selectedStatuses.includes(st.id);
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  setSelectedStatuses(prev => {
                    if (prev.includes(st.id)) {
                      return prev.length === 1 ? prev : prev.filter(x => x !== st.id);
                    } else {
                      return [...prev, st.id];
                    }
                  });
                }}
                className={`${isSelected ? st.tone : 'pill-quiet'} transition-colors`}
              >
                {st.label}
              </button>
            );
          })}
        </div>

        {/* Department Filters */}
        <div className="flex items-center gap-2 flex-wrap border-t border-rule-soft pt-3">
          <span className="text-xs font-medium text-ink-muted min-w-[60px]">Department:</span>
          <button
            type="button"
            onClick={() => setSelectedDepts([])}
            className={selectedDepts.length === 0 ? 'pill bg-ink text-white border border-ink transition-colors' : 'pill-quiet transition-colors'}
          >
            All Departments
          </button>
          {departments.map(dept => {
            const isSelected = selectedDepts.includes(dept);
            return (
              <button
                key={dept}
                type="button"
                onClick={() => {
                  setSelectedDepts(prev => {
                    if (prev.includes(dept)) {
                      return prev.filter(d => d !== dept);
                    } else {
                      return [...prev, dept];
                    }
                  });
                }}
                className={isSelected ? 'pill bg-ink text-white border border-ink transition-colors' : 'pill-quiet transition-colors'}
              >
                {dept}
              </button>
            );
          })}
        </div>
        </div>
      </div>

      {error && (
        <div className="panel bg-bad-wash border-bad rounded-card p-4 mt-4 text-sm text-bad">
          {error}
        </div>
      )}
      {message && (
        <div className="panel bg-good-wash border-good rounded-card p-4 mt-4 text-sm text-good">
          {message}
        </div>
      )}

      {/* =========================================================================
          ADD NEW EMPLOYEE ONBOARDING FORM DRAWER
          ========================================================================= */}
      {showForm && (
        <form onSubmit={handleAdd} className="panel panel-body mt-4">
          <div className="flex justify-between items-center gap-4 mb-5 pb-3 border-b border-rule">
            <div>
              <h2 className="font-serif text-xl text-ink">
                New Employee Onboarding Sheet
              </h2>
              <p className="text-ink-muted text-sm mt-1">
                Complete all job details, personal history, photo, statutory, and salary numbers for onboarding records.
              </p>
            </div>
            <span className="text-xs text-bad">* Required fields</span>
          </div>

          {/* SECTION 1: Role, Identification & Dates */}
          <div className="mb-6">
            <h3 className="font-serif text-lg text-ink border-b border-rule-soft pb-2 mb-4">
              1. Job & Organizational Details
            </h3>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
              <label className="field-label">
                Employee ID (Petpooja Code) <span className="text-bad">*</span>
                <input
                  required
                  placeholder="e.g. 101, 102"
                  value={form.employee_id}
                  onChange={e => setForm({ ...form, employee_id: e.target.value })}
                  className="field font-mono font-medium"
                />
              </label>

              <label className="field-label">
                Full Legal Name <span className="text-bad">*</span>
                <input
                  required
                  placeholder="Full name as per Aadhaar/Bank"
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  className="field font-medium"
                />
              </label>

              <label className="field-label">
                Department
                <select
                  value={form.department}
                  onChange={e => setForm({ ...form, department: e.target.value })}
                  className="field"
                >
                  {departments.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </label>

              <label className="field-label">
                Designation (Role)
                <input
                  list="desig-options"
                  placeholder="Select or type designation"
                  value={form.designation}
                  onChange={e => setForm({ ...form, designation: e.target.value })}
                  className="field"
                />
                <datalist id="desig-options">
                  {designations.map(d => (
                    <option key={d.id} value={d.name}>{d.department ? `(${d.department})` : ''}</option>
                  ))}
                </datalist>
              </label>

              <label className="field-label">
                Employment Type
                <select
                  value={form.employment_type}
                  onChange={e => setForm({ ...form, employment_type: e.target.value })}
                  className="field"
                >
                  <option value="full-time">Full-time</option>
                  <option value="probation">Probation</option>
                  <option value="contract">Contract</option>
                  <option value="part-time">Part-time</option>
                </select>
              </label>

              <label className="field-label">
                Date of Joining
                <input
                  type="date"
                  value={form.date_of_joining}
                  onChange={e => setForm({ ...form, date_of_joining: e.target.value })}
                  className="field"
                />
              </label>

              <label className="field-label">
                Probation End Date
                <input
                  type="date"
                  value={form.probation_end_date}
                  onChange={e => setForm({ ...form, probation_end_date: e.target.value })}
                  className="field"
                />
              </label>

              <label className="field-label">
                Reporting Manager
                <select
                  value={form.reporting_manager_id}
                  onChange={e => setForm({ ...form, reporting_manager_id: e.target.value })}
                  className="field"
                >
                  <option value="">None (Top of hierarchy / Direct Admin)</option>
                  {allEmployees.filter(m => isEmployed(m.status)).map(m => (
                    <option key={m.employee_id} value={m.employee_id}>
                      {m.name} ({m.designation || 'Staff'}{m.department ? ` • ${m.department}` : ''})
                    </option>
                  ))}
                </select>
              </label>

              <label className="field-label">
                Standard Hours / Day
                <input
                  type="number"
                  value={form.standard_hours_per_day}
                  onChange={e => setForm({ ...form, standard_hours_per_day: e.target.value })}
                  className="field"
                />
              </label>
            </div>
          </div>

          {/* SECTION 2: Personal Details & Passport Photo */}
          <div className="mb-6">
            <h3 className="font-serif text-lg text-ink border-b border-rule-soft pb-2 mb-4">
              2. Personal Details, Contact &amp; Passport Photo
            </h3>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
              <label className="field-label">
                Phone Number
                <input
                  type="tel"
                  placeholder="Primary phone number"
                  value={form.phone}
                  onChange={e => setForm({ ...form, phone: e.target.value })}
                  className="field"
                />
              </label>

              <label className="field-label">
                Email Address
                <input
                  type="email"
                  placeholder="Personal email"
                  value={form.email}
                  onChange={e => setForm({ ...form, email: e.target.value })}
                  className="field"
                />
              </label>

              <label className="field-label">
                Date of Birth
                <input
                  type="date"
                  value={form.dob}
                  onChange={e => setForm({ ...form, dob: e.target.value })}
                  className="field"
                />
              </label>

              <label className="field-label">
                Gender
                <select
                  value={form.gender}
                  onChange={e => setForm({ ...form, gender: e.target.value })}
                  className="field"
                >
                  <option value="">Select gender…</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </label>

              <label className="field-label">
                Blood Group
                <input
                  placeholder="e.g. O+, B+, A+"
                  value={form.blood_group}
                  onChange={e => setForm({ ...form, blood_group: e.target.value })}
                  className="field"
                />
              </label>

              <label className="field-label">
                Emergency Contact Name
                <input
                  placeholder="e.g. Relative / Spouse name"
                  value={form.emergency_contact_name}
                  onChange={e => setForm({ ...form, emergency_contact_name: e.target.value })}
                  className="field"
                />
              </label>

              <label className="field-label">
                Emergency Contact Phone
                <input
                  placeholder="Emergency contact phone"
                  value={form.emergency_contact_phone}
                  onChange={e => setForm({ ...form, emergency_contact_phone: e.target.value })}
                  className="field"
                />
              </label>

              {/* Passport Photo Upload Box */}
              <div className="border border-dashed border-good/40 rounded-card p-3 bg-good-wash flex items-center gap-3">
                {photoPreview ? (
                  <img src={photoPreview} alt="Preview" className="w-16 h-16 shrink-0 object-cover rounded-card border border-rule" />
                ) : (
                  <div className="w-16 h-16 shrink-0 rounded-card bg-page border border-rule" />
                )}
                <div className="flex-1">
                  <label className="block text-2xs font-medium text-ink-soft mb-1">
                    Passport-Size Photo
                  </label>
                  <input type="file" accept="image/*" onChange={handlePhotoChange} className="text-2xs" />
                </div>
              </div>
            </div>

            {/* Address, Previous History & Education */}
            <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-3 mt-3">
              <label className="field-label">
                Residential Address
                <textarea
                  placeholder="Permanent / Local residential address"
                  value={form.address}
                  onChange={e => setForm({ ...form, address: e.target.value })}
                  rows={2}
                  className="field"
                />
              </label>

              <label className="field-label">
                Previous Work History
                <textarea
                  placeholder="Prior restaurant, hotel or retail experience"
                  value={form.previous_work_history}
                  onChange={e => setForm({ ...form, previous_work_history: e.target.value })}
                  rows={2}
                  className="field"
                />
              </label>

              <label className="field-label">
                Education History
                <textarea
                  placeholder="Degrees, culinary certifications, 10th/12th"
                  value={form.education_history}
                  onChange={e => setForm({ ...form, education_history: e.target.value })}
                  rows={2}
                  className="field"
                />
              </label>
            </div>
          </div>

          {/* SECTION 3: Identity Proofs & Scans */}
          <div className="mb-6">
            <h3 className="font-serif text-lg text-ink border-b border-rule-soft pb-2 mb-4">
              3. Identification Documents &amp; Scans
            </h3>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3 items-center">
              <label className="field-label">
                ID Proof Document Type
                <select
                  value={form.id_proof_type}
                  onChange={e => setForm({ ...form, id_proof_type: e.target.value })}
                  className="field"
                >
                  <option value="Aadhaar">Aadhaar Card</option>
                  <option value="PAN">PAN Card</option>
                  <option value="Passport">Passport</option>
                  <option value="Driving License">Driving License</option>
                  <option value="Voter ID">Voter ID</option>
                </select>
              </label>

              <label className="field-label">
                ID Proof Document Number
                <input
                  placeholder="e.g. Aadhaar / PAN number"
                  value={form.id_proof_number}
                  onChange={e => setForm({ ...form, id_proof_number: e.target.value })}
                  className="field"
                />
              </label>

              <label className="field-label">
                ID Document — Front Scan
                <input
                  type="file"
                  onChange={e => setIdFrontFile(e.target.files?.[0] || null)}
                  className="field text-2xs"
                />
              </label>

              <label className="field-label">
                ID Document — Back Scan
                <input
                  type="file"
                  onChange={e => setIdBackFile(e.target.files?.[0] || null)}
                  className="field text-2xs"
                />
              </label>
            </div>
          </div>

          {/* SECTION 4: Salary & Variable Pay Schemes */}
          <div className="mb-6">
            <h3 className="font-serif text-lg text-ink border-b border-rule-soft pb-2 mb-4">
              4. Compensation &amp; Variable Pay Schemes
            </h3>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
              <label className="field-label">
                Fixed Salary (₹/month)
                <input
                  type="number"
                  placeholder="e.g. 18000"
                  value={form.current_fixed_salary}
                  onChange={e => setForm({ ...form, current_fixed_salary: e.target.value })}
                  className="field font-medium"
                />
              </label>

              <label className="field-label">
                Variable Pay Target Pool (₹/month)
                <input
                  type="number"
                  placeholder="e.g. 1500"
                  value={form.current_variable_salary}
                  onChange={e => setForm({ ...form, current_variable_salary: e.target.value })}
                  className="field font-medium"
                />
              </label>

              <label className="field-label">
                Variable Pay Incentive Scheme
                <select
                  value={form.variable_pay_scheme}
                  onChange={e => setForm({ ...form, variable_pay_scheme: e.target.value })}
                  className="field"
                >
                  <option value="">None (Standard / Manual Variable %)</option>
                  {schemes.map(s => (
                    <option key={s.name} value={s.name}>{s.display_name}</option>
                  ))}
                </select>
              </label>
            </div>

            {/* Statutory applicability */}
            <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3 mt-3">
              <label className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox" className="accent-ink"
                  checked={form.pf_applicable}
                  onChange={e => setForm({ ...form, pf_applicable: e.target.checked })}
                />
                PF Applicable
              </label>

              <label className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox" className="accent-ink"
                  checked={form.esi_applicable}
                  onChange={e => setForm({ ...form, esi_applicable: e.target.checked })}
                />
                ESI Applicable
              </label>

              <label className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox" className="accent-ink"
                  checked={form.accommodation_provided || assetsForm.accommodation.enabled}
                  onChange={e => {
                    const checked = e.target.checked;
                    setForm({ ...form, accommodation_provided: checked });
                    setAssetsForm(prev => ({
                      ...prev,
                      accommodation: { ...prev.accommodation, enabled: checked }
                    }));
                  }}
                />
                Company Accommodation Provided
              </label>
            </div>
          </div>

          {/* SECTION 5: Assets Issued & Allocation */}
          <div className="mb-6">
            <div className="flex justify-between items-center gap-3 border-b border-rule-soft pb-2 mb-4">
              <h3 className="font-serif text-lg text-ink">
                5. Assets Issued &amp; Deposit Tracking
              </h3>
              <span className="text-xs text-ink-muted">
                Uniforms, accommodation keys &amp; equipment
              </span>
            </div>

            {/* Default Asset 1: Uniform */}
            <div className="bg-page border border-rule-soft rounded-card p-4 mb-3">
              <div className={`flex justify-between items-center ${assetsForm.uniform.enabled ? 'mb-3' : ''}`}>
                <label className="flex items-center gap-2 text-sm font-medium text-ink cursor-pointer">
                  <input
                    type="checkbox" className="accent-ink"
                    checked={assetsForm.uniform.enabled}
                    onChange={e => setAssetsForm(prev => ({
                      ...prev,
                      uniform: { ...prev.uniform, enabled: e.target.checked }
                    }))}
                  />
                  Uniform Issued
                </label>
                {assetsForm.uniform.enabled && (
                  <span className="pill pill-good text-2xs">
                    Status: Issued
                  </span>
                )}
              </div>

              {assetsForm.uniform.enabled && (
                <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3 pt-1">
                  <label className="field-label">
                    Units / Sets
                    <input
                      type="number"
                      min="1"
                      value={assetsForm.uniform.units}
                      onChange={e => setAssetsForm(prev => ({
                        ...prev,
                        uniform: { ...prev.uniform, units: e.target.value }
                      }))}
                      placeholder="e.g. 2"
                      className="field"
                    />
                  </label>

                  <label className="field-label">
                    Size / Spec / Tag #
                    <input
                      type="text"
                      value={assetsForm.uniform.asset_number}
                      onChange={e => setAssetsForm(prev => ({
                        ...prev,
                        uniform: { ...prev.uniform, asset_number: e.target.value }
                      }))}
                      placeholder="e.g. Size L (2 Shirts, 2 Aprons)"
                      className="field"
                    />
                  </label>

                  <label className="field-label">
                    Deposit Amount (₹)
                    <input
                      type="number"
                      value={assetsForm.uniform.deposit_amount}
                      onChange={e => setAssetsForm(prev => ({
                        ...prev,
                        uniform: { ...prev.uniform, deposit_amount: e.target.value }
                      }))}
                      placeholder="e.g. 500"
                      className="field"
                    />
                  </label>

                  <label className="field-label">
                    Date Issued
                    <input
                      type="date"
                      value={assetsForm.uniform.date_issued || form.date_of_joining || ''}
                      onChange={e => setAssetsForm(prev => ({
                        ...prev,
                        uniform: { ...prev.uniform, date_issued: e.target.value }
                      }))}
                      className="field"
                    />
                  </label>
                </div>
              )}
            </div>

            {/* Default Asset 2: Accommodation */}
            <div className="bg-page border border-rule-soft rounded-card p-4 mb-3">
              <div className={`flex justify-between items-center ${assetsForm.accommodation.enabled ? 'mb-3' : ''}`}>
                <label className="flex items-center gap-2 text-sm font-medium text-ink cursor-pointer">
                  <input
                    type="checkbox" className="accent-ink"
                    checked={assetsForm.accommodation.enabled}
                    onChange={e => {
                      const checked = e.target.checked;
                      setAssetsForm(prev => ({
                        ...prev,
                        accommodation: { ...prev.accommodation, enabled: checked }
                      }));
                      setForm(prev => ({ ...prev, accommodation_provided: checked }));
                    }}
                  />
                  Company Accommodation &amp; Facility Keys
                </label>
                {assetsForm.accommodation.enabled && (
                  <span className="pill pill-good text-2xs">
                    Status: Issued
                  </span>
                )}
              </div>

              {assetsForm.accommodation.enabled && (
                <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3 pt-1">
                  <label className="field-label">
                    Room / Key / Bed #
                    <input
                      type="text"
                      value={assetsForm.accommodation.asset_number}
                      onChange={e => setAssetsForm(prev => ({
                        ...prev,
                        accommodation: { ...prev.accommodation, asset_number: e.target.value }
                      }))}
                      placeholder="e.g. Room 3B - Bed 2 (Key #08)"
                      className="field"
                    />
                  </label>

                  <label className="field-label">
                    Units
                    <input
                      type="number"
                      min="1"
                      value={assetsForm.accommodation.units}
                      onChange={e => setAssetsForm(prev => ({
                        ...prev,
                        accommodation: { ...prev.accommodation, units: e.target.value }
                      }))}
                      placeholder="1"
                      className="field"
                    />
                  </label>

                  <label className="field-label">
                    Deposit Amount (₹)
                    <input
                      type="number"
                      value={assetsForm.accommodation.deposit_amount}
                      onChange={e => setAssetsForm(prev => ({
                        ...prev,
                        accommodation: { ...prev.accommodation, deposit_amount: e.target.value }
                      }))}
                      placeholder="e.g. 2000"
                      className="field"
                    />
                  </label>

                  <label className="field-label">
                    Date Issued
                    <input
                      type="date"
                      value={assetsForm.accommodation.date_issued || form.date_of_joining || ''}
                      onChange={e => setAssetsForm(prev => ({
                        ...prev,
                        accommodation: { ...prev.accommodation, date_issued: e.target.value }
                      }))}
                      className="field"
                    />
                  </label>
                </div>
              )}
            </div>

            {/* Custom Assets List */}
            <div className="bg-page border border-rule-soft rounded-card p-4">
              <div className="flex justify-between items-center mb-3 flex-wrap gap-3">
                <h4 className="text-sm font-medium text-ink">
                  Additional Custom Assets (Tools, Knives, POS Tablets, Locker Keys)
                </h4>
                <button
                  type="button"
                  onClick={() => setAssetsForm(prev => ({
                    ...prev,
                    custom: [
                      ...prev.custom,
                      {
                        id: Date.now(),
                        name: '',
                        asset_number: '',
                        units: 1,
                        deposit_amount: 0,
                        date_issued: form.date_of_joining || new Date().toISOString().slice(0, 10),
                        status: 'Issued'
                      }
                    ]
                  }))}
                  className="btn-secondary text-xs"
                >
                  + Add Custom Asset
                </button>
              </div>

              {assetsForm.custom.length === 0 ? (
                <p className="text-xs text-ink-muted italic">
                  No extra custom assets added yet. Click "+ Add Custom Asset" above to issue knives, POS tabs, or tools.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {assetsForm.custom.map((item, idx) => (
                    <div key={item.id || idx} className="bg-surface border border-rule rounded-card p-3 grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))_auto] gap-2 items-center">
                      <label className="field-label">
                        Asset Name *
                        <input
                          type="text"
                          placeholder="e.g. Chef Knife Kit"
                          value={item.name}
                          onChange={e => {
                            const val = e.target.value;
                            setAssetsForm(prev => ({
                              ...prev,
                              custom: prev.custom.map((c, i) => i === idx ? { ...c, name: val } : c)
                            }));
                          }}
                          className="field text-2xs"
                        />
                      </label>
                      <label className="field-label">
                        Tag / Serial #
                        <input
                          type="text"
                          placeholder="e.g. TAB-04"
                          value={item.asset_number}
                          onChange={e => {
                            const val = e.target.value;
                            setAssetsForm(prev => ({
                              ...prev,
                              custom: prev.custom.map((c, i) => i === idx ? { ...c, asset_number: val } : c)
                            }));
                          }}
                          className="field text-2xs"
                        />
                      </label>
                      <label className="field-label">
                        Qty / Units
                        <input
                          type="number"
                          min="1"
                          placeholder="1"
                          value={item.units}
                          onChange={e => {
                            const val = e.target.value;
                            setAssetsForm(prev => ({
                              ...prev,
                              custom: prev.custom.map((c, i) => i === idx ? { ...c, units: val } : c)
                            }));
                          }}
                          className="field text-2xs"
                        />
                      </label>
                      <label className="field-label">
                        Deposit (₹)
                        <input
                          type="number"
                          placeholder="0"
                          value={item.deposit_amount}
                          onChange={e => {
                            const val = e.target.value;
                            setAssetsForm(prev => ({
                              ...prev,
                              custom: prev.custom.map((c, i) => i === idx ? { ...c, deposit_amount: val } : c)
                            }));
                          }}
                          className="field text-2xs"
                        />
                      </label>
                      <label className="field-label">
                        Date Issued
                        <input
                          type="date"
                          value={item.date_issued}
                          onChange={e => {
                            const val = e.target.value;
                            setAssetsForm(prev => ({
                              ...prev,
                              custom: prev.custom.map((c, i) => i === idx ? { ...c, date_issued: val } : c)
                            }));
                          }}
                          className="field text-2xs"
                        />
                      </label>
                      <label className="field-label">
                        Status
                        <select
                          value={item.status}
                          onChange={e => {
                            const val = e.target.value;
                            setAssetsForm(prev => ({
                              ...prev,
                              custom: prev.custom.map((c, i) => i === idx ? { ...c, status: val } : c)
                            }));
                          }}
                          className="field text-2xs"
                        >
                          <option value="Issued">Issued</option>
                          <option value="Returned">Returned</option>
                          <option value="Lost">Lost</option>
                          <option value="Damaged">Damaged</option>
                        </select>
                      </label>
                      <button
                        type="button"
                        onClick={() => setAssetsForm(prev => ({
                          ...prev,
                          custom: prev.custom.filter((_, i) => i !== idx)
                        }))}
                        className="btn-quiet text-xs text-bad"
                        title="Remove custom asset"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* SECTION 6: Bank & Payment Account Details */}
          <div className="mb-6">
            <h3 className="font-serif text-lg text-ink border-b border-rule-soft pb-2 mb-4">
              6. Bank Details &amp; Statutory Registration (Admin Confidential)
            </h3>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
              <label className="field-label">
                Account Holder Name
                <input
                  placeholder="As per bank passbook"
                  value={form.bank_account_holder_name}
                  onChange={e => setForm({ ...form, bank_account_holder_name: e.target.value })}
                  className="field"
                />
              </label>

              <label className="field-label">
                Bank Name
                <input
                  placeholder="e.g. HDFC, SBI, Federal Bank"
                  value={form.bank_name}
                  onChange={e => setForm({ ...form, bank_name: e.target.value })}
                  className="field"
                />
              </label>

              <label className="field-label">
                Bank Account Number
                <input
                  placeholder="Account number"
                  value={form.bank_account_number}
                  onChange={e => setForm({ ...form, bank_account_number: e.target.value })}
                  className="field font-mono"
                />
              </label>

              <label className="field-label">
                Bank IFSC Code
                <input
                  placeholder="e.g. HDFC0001234"
                  value={form.bank_ifsc_code}
                  onChange={e => setForm({ ...form, bank_ifsc_code: e.target.value.toUpperCase() })}
                  className="field font-mono"
                />
              </label>

              {form.pf_applicable && (
                <label className="field-label">
                  PF Registration Number
                  <input
                    placeholder="PF Number"
                    value={form.pf_number}
                    onChange={e => setForm({ ...form, pf_number: e.target.value })}
                    className="field"
                  />
                </label>
              )}

              {form.esi_applicable && (
                <label className="field-label">
                  ESI Registration Number
                  <input
                    placeholder="ESI Number"
                    value={form.esi_number}
                    onChange={e => setForm({ ...form, esi_number: e.target.value })}
                    className="field"
                  />
                </label>
              )}
            </div>
          </div>

          {/* =========================================================================
              SECTION 7: ONBOARDING COMPLIANCE CLAUSES & COMPILED PDF DOWNLOAD
              ========================================================================= */}
          <div className="mb-6 border border-rule rounded-card p-4 bg-page">
            <div className="flex justify-between items-center flex-wrap gap-4 mb-4">
              <div>
                <h3 className="font-serif text-lg text-ink">
                  7. Onboarding Terms, Compliance Contract &amp; Physical Signature Gate
                </h3>
                <p className="text-xs text-ink-muted mt-1">
                  Clauses are dynamically merged with live employee details, salary split, assets &amp; policies.
                </p>
              </div>

              {/* Instant Download / Print Button */}
              <button
                type="button"
                onClick={handleDownloadPrintClick}
                className="btn-primary text-xs"
              >
                Download / Print Compiled Agreement (PDF)
              </button>
            </div>

            {/* Checklist of Auto-ticked Clauses */}
            <div className="mb-6">
              <div className="flex justify-between items-center mb-2 flex-wrap gap-2">
                <div className="text-xs font-medium text-ink">
                  Select Policies & Clauses to Include in Agreement:
                </div>
                <a
                  href="/documents?category=onboarding_documentation"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-quiet text-xs"
                >
                  View &amp; Edit Master Clauses →
                </a>
              </div>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-2">
                {clauseTemplates.map(c => {
                  const isSelected = !!selectedClauses[c.id];
                  return (
                    <label
                      key={c.id}
                      className={`flex items-start gap-2 p-3 rounded-control border cursor-pointer text-xs ${
                        isSelected ? 'bg-surface border-rule' : 'bg-page border-rule-soft opacity-70'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="accent-ink mt-0.5"
                        checked={isSelected}
                        onChange={e => setSelectedClauses(prev => ({ ...prev, [c.id]: e.target.checked }))}
                      />
                      <div>
                        <strong className={isSelected ? 'text-ink' : 'text-ink-muted'}>{c.name}</strong>
                        {c.default_applicable === 'assets_assigned' && (
                          <span className="text-2xs text-ink-muted ml-2">[Auto for Assets]</span>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* =========================================================================
                PERMANENT, ALWAYS-VISIBLE SIGNED DOCUMENT UPLOAD & VERIFICATION CARD
                ========================================================================= */}
            <div className="bg-surface border border-rule rounded-card p-4">
              <div className="flex justify-between items-center flex-wrap gap-3 mb-3 pb-2 border-b border-rule-soft">
                <h4 className="font-serif text-lg text-ink">
                  Physical Signed Document Collection &amp; Upload
                </h4>
                <span className={`pill text-2xs ${isSignedCollected ? 'pill-good' : 'pill-warn'}`}>
                  {isSignedCollected ? 'Signed Document Verified (Active)' : 'Pending Physical Signature (Draft / Docs Pending)'}
                </span>
              </div>

              <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-4 items-start">
                {/* 1. File Upload Box */}
                <div className="border-2 border-dashed border-rule rounded-card p-3 bg-page text-center">
                  <div className="text-xs font-medium text-ink mb-1">
                    Upload Scanned Signed Agreement
                  </div>
                  <div className="text-2xs text-ink-muted mb-2">
                    Accepted: PDF, Scanned Photo (.jpg, .png)
                  </div>
                  <input
                    type="file"
                    accept=".pdf,image/*"
                    onChange={e => {
                      const file = e.target.files?.[0] || null;
                      setSignedFile(file);
                      if (file) {
                        setIsSignedCollected(true);
                      }
                    }}
                    className="text-xs max-w-full"
                  />
                  {signedFile && (
                    <div className="mt-2 text-2xs text-good">
                      Selected: {signedFile.name} ({(signedFile.size / 1024).toFixed(1)} KB)
                    </div>
                  )}
                </div>

                {/* 2. Verification Checkbox & Date */}
                <div className="flex flex-col gap-3">
                  <label className="flex items-start gap-2 text-xs font-medium text-good cursor-pointer bg-good-wash border border-good/30 p-3 rounded-control">
                    <input
                      type="checkbox"
                      className="accent-ink mt-0.5"
                      checked={isSignedCollected}
                      onChange={e => setIsSignedCollected(e.target.checked)}
                    />
                    <div>
                      <span>Physical signature collected &amp; verified on Day 1</span>
                      <div className="text-2xs font-normal text-ink-muted mt-1">
                        Tick this when candidate has physically signed and returned the agreement.
                      </div>
                    </div>
                  </label>

                  <label className="field-label">
                    Date Signed &amp; Collected:
                    <input
                      type="date"
                      value={signedDate}
                      onChange={e => setSignedDate(e.target.value)}
                      className="field"
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* SECTION 8: HR Notes */}
          <div className="mb-6">
            <label className="field-label">
              Onboarding / HR Notes
              <textarea
                placeholder="Any special onboarding notes, equipment issued, or shift guidelines"
                value={form.notes}
                onChange={e => setForm({ ...form, notes: e.target.value })}
                rows={2}
                className="field"
              />
            </label>
          </div>

          {/* Actions Footer with Draft vs Complete Buttons */}
          <div className="flex justify-end gap-3 flex-wrap items-center">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleAdd(null, true)}
              className="btn-secondary"
            >
              Save as Onboarding Draft
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn-primary"
            >
              {submitting ? 'Saving Employee & Uploading Scans...' : (isSignedCollected ? 'Complete & Activate Employee' : 'Save Employee Onboarding')}
            </button>
          </div>
        </form>
      )}

      {/* =========================================================================
          IN-PAGE MODAL PREVIEW FOR ONBOARDING AGREEMENT
          ========================================================================= */}
      {previewModalOpen && (
        <div className="fixed inset-0 z-50 bg-ink/70 flex items-center justify-center p-5">
          <div className="bg-surface w-full max-w-2xl max-h-[90vh] rounded-card flex flex-col overflow-hidden shadow-float">
            {/* Modal Top Bar */}
            <div className="bg-ink text-white px-5 py-3 flex justify-between items-center gap-4">
              <div>
                <div className="font-serif text-lg">Onboarding Compliance Agreement Preview</div>
                <div className="text-xs text-white/80">{compiledDocData.name} ({compiledDocData.designation}) • Ready for Print / Physical Sign-off</div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={triggerBrowserPrint}
                  className="btn-secondary text-xs"
                >
                  Print Agreement / Save PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewModalOpen(false)}
                  className="btn text-xs text-white/80 hover:text-white hover:bg-surface/10"
                >
                  Close
                </button>
              </div>
            </div>

            {/* Modal Document Body */}
            <div className="flex-1 overflow-y-auto p-8 bg-page">
              <div className="bg-surface border border-rule rounded-card p-8 max-w-3xl mx-auto">
                {/* Header */}
                <div className="border-b-2 border-ink pb-3 mb-4 flex justify-between items-end">
                  <div>
                    <div className="font-serif text-xl text-ink">ATELIER HOSPITALITY</div>
                    <div className="text-2xs uppercase tracking-widest text-ink-muted mt-1">Official Appointment &amp; Onboarding Compliance Agreement</div>
                  </div>
                  <div className="text-right text-2xs text-ink-muted font-mono">
                    <div>Ref Code: <strong className="text-ink">{compiledDocData.refCode}</strong></div>
                    <div>Date: {compiledDocData.doj}</div>
                  </div>
                </div>

                {/* Summary Box */}
                <div className="bg-page border border-rule-soft rounded-card p-3 mb-5 grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-2 text-xs">
                  <div><span className="block text-2xs uppercase tracking-wide text-ink-muted">Candidate Name</span><strong>{compiledDocData.name}</strong></div>
                  <div><span className="block text-2xs uppercase tracking-wide text-ink-muted">Designation</span><span>{compiledDocData.designation}</span></div>
                  <div><span className="block text-2xs uppercase tracking-wide text-ink-muted">Department</span><span>{compiledDocData.department}</span></div>
                  <div><span className="block text-2xs uppercase tracking-wide text-ink-muted">Date of Joining</span><span>{compiledDocData.doj}</span></div>
                  <div><span className="block text-2xs uppercase tracking-wide text-ink-muted">Fixed Salary (CTC)</span><span>{compiledDocData.fixedSalary}</span></div>
                  <div><span className="block text-2xs uppercase tracking-wide text-ink-muted">Variable Target</span><span>{compiledDocData.variableTarget}</span></div>
                  <div><span className="block text-2xs uppercase tracking-wide text-ink-muted">Employment Type</span><span className="capitalize">{compiledDocData.empType}</span></div>
                  <div><span className="block text-2xs uppercase tracking-wide text-ink-muted">Contact Phone</span><span>{compiledDocData.phone}</span></div>
                </div>

                {/* Clauses */}
                <div className="flex flex-col gap-4">
                  {compiledDocData.clauses.map(c => (
                    <div key={c.id}>
                      <h4 className="font-serif text-sm font-medium text-ink border-b border-rule-soft pb-1 mb-1">
                        {c.name}
                      </h4>
                      <p className="text-xs text-ink-soft leading-relaxed whitespace-pre-wrap">
                        {c.text}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Declaration */}
                <div className="bg-page border border-rule rounded-card p-3 my-6 text-xs">
                  <div className="font-medium text-ink mb-1">Declaration &amp; Acceptance:</div>
                  <div className="text-ink-soft leading-relaxed">
                    I, <strong className="text-ink">{compiledDocData.name}</strong>, acknowledge that I have read, understood, and received a copy of the above terms of employment, compensation breakdown, code of conduct, POSH guidelines, and asset allocation schedule. I unconditionally agree to abide by all the policies and procedures established by Atelier.
                  </div>
                </div>

                {/* Signatures */}
                <div className="grid grid-cols-2 gap-10 text-center mt-8 pt-5 border-t border-rule">
                  <div>
                    <div className="border-b border-ink pb-10 mb-1"></div>
                    <strong className="text-xs text-ink">{compiledDocData.name}</strong>
                    <div className="text-2xs text-ink-muted uppercase">Employee Signature &amp; Date</div>
                  </div>
                  <div>
                    <div className="border-b border-ink pb-10 mb-1"></div>
                    <strong className="text-xs text-ink">Atelier Operations / HR</strong>
                    <div className="text-2xs text-ink-muted uppercase">Authorized Management Signatory &amp; Date</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Employees Table List */}
      <div className="panel overflow-hidden mt-6">
        <table className="w-full">
          <thead>
            <tr>
              <th className="table-head">Employee</th>
              <th className="table-head">Designation</th>
              <th className="table-head">Department</th>
              <th className="table-head">Contact</th>
              <th className="table-head">Status</th>
              <th className="table-head">Actions</th>
            </tr>
          </thead>
          <tbody>
            {(() => {
              const visibleData = employees.filter(emp => {
                const deptMatch = selectedDepts.length === 0 || selectedDepts.includes(emp.department);
                const statusMatch = selectedStatuses.length === 0 || selectedStatuses.includes(emp.status);
                return deptMatch && statusMatch;
              });
              if (visibleData.length === 0) return (
                <tr><td colSpan={6} className="table-cell text-center text-ink-muted">No staff match the selected filters.</td></tr>
              );
              return visibleData.map(emp => (
                <tr key={emp.employee_id}>
                  <td className="table-cell">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-page text-ink-muted border border-rule flex items-center justify-center text-xs font-medium">
                        {emp.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <div className="text-sm font-medium text-ink">{emp.name}</div>
                        <div className="text-2xs text-ink-muted font-mono">ID: {emp.employee_id}</div>
                      </div>
                    </div>
                  </td>
                  <td className="table-cell">{emp.designation || 'Staff'}</td>
                  <td className="table-cell">{emp.department || 'Unassigned'}</td>
                  <td className="table-cell">{emp.phone || '—'}</td>
                  <td className="table-cell">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={emp.status === 'active' ? 'pill-good' : emp.status === 'on-notice' ? 'pill-warn' : 'pill-bad'}>
                        {statusShortLabel(emp.status)}
                      </span>
                      {emp.onboarding_status && (
                        <span className={emp.onboarding_status === 'Active' ? 'pill-good' : 'pill-quiet'}>
                          {emp.onboarding_status}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="table-cell">
                    <a href={`/employees/${emp.employee_id}`} className="btn-quiet text-xs whitespace-nowrap">View / Edit →</a>
                  </td>
                </tr>
              ));
            })()}
          </tbody>
        </table>
      </div>
    </div>
  );
}
