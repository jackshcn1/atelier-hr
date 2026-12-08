/**
 * lib/permissions.js — what each person may open.
 *
 * The owner wants to control **each user's access to each of the different
 * features available across the complete ERP site**. That list lives here, in
 * one place: the settings page draws the matrix from it, the navigation reads
 * it, and the routes ask it before they hand anything over.
 *
 * **A feature that is not in this file is not enforced.** A key nobody has
 * heard of is allowed, so a new feature is never locked away by accident.
 *
 * **A feature nobody has been told about is open or shut by its own default.**
 * The self-service pages — my own payslips, my own variable pay, the
 * documents, the checklists and the tasks — are open to everybody, because
 * that is how the site has always worked. Everything that carries the
 * company's or a customer's money is shut until it is granted.
 *
 * A **super admin** and an **admin** may open everything, whatever the
 * matrix says. That is what makes them the fallback when somebody has locked
 * themselves out.
 *
 * The **presets** are the sets of permissions the four roles start with. They
 * are the same for everybody, so an account created today and one created next
 * year behave the same way.
 */

/**
 * The features of the site, grouped by the module they belong to.
 *
 * `open: true` means the feature is open to everybody until somebody is told
 * otherwise. `adminOnly: true` means only a super admin may hold it, whatever
 * the matrix says — for the powers that cannot be given away safely.
 *
 * @type {Array<{key: string, label: string, items: Array<object>}>}
 */
export const MODULES = [
  {
    key: 'employees',
    label: 'Employees & Personal Data',
    items: [
      { key: 'view_employees', label: 'View Employee Profiles', desc: 'See employee list, DOJ, designation, and basic profile', open: true },
      { key: 'edit_employees', label: 'Edit Employee Details', desc: 'Update phone, address, emergency contact, personal info' },
      { key: 'view_sensitive_info', label: 'View Sensitive Info (Bank & ID Proofs)', desc: 'Access bank details, ID proof numbers, ID photo scans', highSecurity: true },
      { key: 'view_salary', label: 'View Salaries & Salary History', desc: 'See current fixed/variable salaries and salary change logs', highSecurity: true },
      { key: 'edit_salary', label: 'Edit / Record Salary Changes', desc: 'Add new salary revisions and calculate split updates' },
      { key: 'manage_track_record', label: 'Manage Track Record (Notes/Warnings)', desc: 'Add and view performance notes, warnings, and merits' },
      { key: 'manage_training', label: 'Manage Training Tracker', desc: 'Assign courses and mark training modules completed' },
      { key: 'manage_documents', label: 'Manage Employee Documents', desc: 'Upload contracts, view uploaded employee documents' },
      { key: 'view_recruitment', label: 'View Recruitment', desc: 'Open the recruitment pipeline and the candidates in it' },
      { key: 'manage_recruitment', label: 'Manage Recruitment', desc: 'Move a candidate along, and make them an employee' },
      { key: 'view_orgchart', label: 'View Org Chart', desc: 'See how the team is arranged', open: true },
      { key: 'manage_onboarding', label: 'Manage Onboarding', desc: 'Run the onboarding checklist and the joining papers' },
      { key: 'view_onboarding', label: 'View Onboarding', desc: 'See who is joining and where they are in the joining papers' },
      { key: 'manage_exit_clearance', label: 'Manage Exit Clearance', desc: 'Run the exit checklist and close a departing employee’s dues' },
      { key: 'view_checklists', label: 'View Checklists', desc: 'The daily opening and closing checklists', open: true },
      { key: 'manage_checklists', label: 'Manage Checklists', desc: 'Change the checklist items and mark them done for others' },
      { key: 'view_tasks', label: 'View Tasks', desc: 'The delegated tasks and who they sit with', open: true },
      { key: 'manage_tasks', label: 'Manage Tasks', desc: 'Raise a task and assign it to somebody' },
    ],
  },
  {
    key: 'payroll',
    label: 'Payroll & Bank Payouts',
    items: [
      { key: 'view_payroll', label: 'View Payroll Calculations', desc: 'Access monthly attendance calculation table' },
      { key: 'finalize_payroll', label: 'Finalize Payroll & Adjustments', desc: 'Edit variable %, bonuses, deductions, and save payroll' },
      { key: 'process_payments', label: 'Process Bank Payments', desc: 'Access Salary Processing page to copy bank narration & log UTRs' },
      { key: 'view_all_payslips', label: 'View All Company Payslips', desc: 'Access company-wide Payslips Directory (vs own payslips only)' },
      { key: 'view_own_payslips', label: 'View Own Payslips', desc: 'The payslips of the person signed in', open: true },
      { key: 'view_own_variable_pay', label: 'View Own Variable Pay', desc: 'The variable pay scorecard of the person signed in', open: true },
      { key: 'view_attainment', label: 'View Company Attainment', desc: 'The company-wide variable pay attainment table' },
      { key: 'manage_variable_pay_schemes', label: 'Manage Variable Pay Schemes', desc: 'Set the schemes, the targets and the percentages' },
    ],
  },
  {
    key: 'operations',
    label: 'Operations',
    items: [
      { key: 'view_operations', label: 'View Operations', desc: 'The four blocks of the Operations module', open: true },
      { key: 'view_assets', label: 'View Assets', desc: 'The asset register and the asset a thing sits on', open: true },
      { key: 'manage_assets', label: 'Manage Assets', desc: 'Add an asset, change its condition, hand it to an employee' },
      { key: 'view_maintenance', label: 'View Maintenance', desc: 'The work orders and where each job stands', open: true },
      { key: 'manage_maintenance', label: 'Manage Maintenance', desc: 'Raise a job, close it, and schedule the next one' },
      { key: 'view_maintenance_pocs', label: 'View Maintenance POCs', desc: 'The people we call, and the work they have done for us', open: true },
      { key: 'manage_maintenance_pocs', label: 'Manage Maintenance POCs', desc: 'Change a POC: their speciality, their contact, the work they have done' },
      { key: 'view_compliance', label: 'View Compliance', desc: 'The compliance register: the licences, the certificates, the duties', open: true },
      { key: 'manage_compliance', label: 'Manage Compliance', desc: 'Add a licence, file a certificate against it, and mark a duty done' },
      { key: 'manage_operation_vendors', label: 'Manage Vendors', desc: 'The maintenance vendors and the work they are given' },
    ],
  },
  {
    key: 'finance',
    label: 'Finance',
    items: [
      { key: 'view_finance', label: 'View Finance', desc: 'The finance overview: the month, the costs, the profit' },
      { key: 'enter_bills', label: 'Enter Bills & Expenses', desc: 'Type a bill, an expense or a petty cash entry' },
      { key: 'view_bills', label: 'View Bills', desc: 'The bills the restaurant owes its suppliers' },
      { key: 'manage_bills', label: 'Mark Bills Paid', desc: 'Mark a bill paid, with the date, the form of payment and the UTR' },
      { key: 'view_suppliers', label: 'View Suppliers', desc: 'The supplier list and what is owed to each' },
      { key: 'manage_suppliers', label: 'Manage Suppliers', desc: 'Add a supplier and change its details' },
      { key: 'manage_standing_costs', label: 'Manage Standing Costs', desc: 'The expected monthly costs' },
      { key: 'view_cashflow', label: 'View Cashflow', desc: 'The month’s cash movements and the money owed by customers' },
      { key: 'view_pnl', label: 'View P&L', desc: 'The statement for the month' },
    ],
  },
  {
    key: 'customers',
    label: 'Customers',
    items: [
      { key: 'view_customers', label: 'View Customers', desc: 'The customers on the books and what they are worth' },
      { key: 'view_customer_history', label: 'View One Customer in Full', desc: 'A customer’s orders, their reviews and their feedback' },
      { key: 'view_reviews', label: 'View Reviews', desc: 'The reviews left on each of our listings' },
      { key: 'manage_feedback', label: 'Manage Feedback', desc: 'The feedback form answered' },
      { key: 'record_feedback', label: 'Record Feedback', desc: 'Write a customer’s answer down on the floor' },
      { key: 'manage_customer_google', label: 'Connect & Read the Google Listing', desc: 'Connect our Google listing and pull its reviews' },
    ],
  },
  {
    key: 'quotes',
    label: 'Quotes',
    items: [
      { key: 'view_quotes', label: 'View the Quote Book', desc: 'See the quotes and their numbers' },
      { key: 'manage_quotes', label: 'Manage Proforma Quotes', desc: 'Raise, print and send proforma quotes for B2B sales', implies: ['view_quotes'] },
      { key: 'manage_quote_settings', label: 'Manage Quote Settings', desc: 'The billing address, the bank details, the default terms and the contact details on the letterhead', implies: ['view_quotes'] },
    ],
  },
  {
    key: 'calendar',
    label: 'Calendar',
    items: [
      { key: 'view_calendar', label: 'View the Calendar', desc: 'What is coming up: service dates, renewals and warranties', open: true },
      { key: 'schedule_from_calendar', label: 'Schedule Work from the Calendar', desc: 'Raise a maintenance job and mark the work done from the calendar' },
    ],
  },
  {
    key: 'sales',
    label: 'Sales & Marketing',
    items: [
      { key: 'view_sales', label: 'View Sales Analytics', desc: 'The daily sales and the performance against it' },
      { key: 'view_ceo_dashboard', label: 'View the CEO Dashboard', desc: 'The executive view of the business' },
      { key: 'view_marketing', label: 'View Marketing Spends', desc: 'What the advertising cost and what it returned' },
    ],
  },
  {
    key: 'documents',
    label: 'Documents',
    items: [
      { key: 'view_documents', label: 'View Documents', desc: 'The SOPs, the training material, the policies and the targets', open: true },
      { key: 'manage_document_templates', label: 'Manage Document Templates', desc: 'The templates a document is made from' },
      { key: 'manage_job_descriptions', label: 'Manage Job Descriptions', desc: 'The job descriptions and the departments' },
    ],
  },
  {
    key: 'administration',
    label: 'Administration & Security',
    items: [
      { key: 'manage_settings', label: 'Manage Settings & Policies', desc: 'Deposit amounts, payroll formula, onboarding guidelines, doc templates' },
      { key: 'export_data', label: 'Export Data (CSV)', desc: 'Download bulk employee and salary spreadsheets' },
      { key: 'manage_users', label: 'User & Access Management', desc: 'Add users, assign permissions, revoke/reactivate accounts', highSecurity: true },
      { key: 'manage_user_access', label: 'Change What Others May Open', desc: 'Set each person’s access to each feature, from the matrix' },
      { key: 'delete_employee', label: 'Delete Employees', desc: 'Soft-delete or permanently remove employees', adminOnly: true },
      { key: 'reactivate_user', label: 'Reactivate Inactive Accounts', desc: 'Restore login access for exited or revoked users' },
      { key: 'edit_locked_bank_details', label: 'Edit Locked Bank Details', desc: 'Override bank account numbers once locked', adminOnly: true },
    ],
  },
];

/**
 * Every permission key in one flat map, so a check does not have to walk the
 * modules to find out what a key means.
 *
 * @type {Record<string, {key: string, label: string, desc: string, module: string, open?: boolean, adminOnly?: boolean}>}
 */
export const PERMISSIONS = MODULES.reduce((all, module) => {
  module.items.forEach((item) => {
    all[item.key] = { ...item, module: module.key, moduleLabel: module.label };
  });
  return all;
}, {});

/** The keys of one module. */
export function moduleKeys(moduleKey) {
  const module = MODULES.find(m => m.key === moduleKey);
  return module ? module.items.map(i => i.key) : [];
}

/**
 * The reverse of `implies`: the keys that carry this one with them.
 *
 * `manage_quotes` carries `view_quotes` — so somebody who may raise a quote
 * may read the book it goes in. The map is built once, when the file is read.
 *
 * @type {Record<string, string[]>}
 */
const IMPLIED_BY = Object.values(PERMISSIONS).reduce((all, item) => {
  for (const implied of item.implies || []) {
    all[implied] = [...(all[implied] || []), item.key];
  }
  return all;
}, {});

/**
 * May this person open this feature?
 *
 * - A super admin or an admin may open everything.
 * - A key that is not in the catalogue is allowed — a feature nobody has
 *   catalogued is never locked away by accident.
 * - A key somebody has been told about is answered by what they were told.
 * - A power **carries** what it needs to be used: somebody who may raise a
 *   quote may read the book it goes in — unless they were told not to, which
 *   is the more particular instruction and wins.
 * - A key nobody has been told about falls back to the feature's own default:
 *   open for the self-service pages, shut for everything else.
 *
 * @param {object|null} profile — the person's row from `profiles`
 * @param {string} key
 * @returns {boolean}
 */
export function can(profile, key) {
  if (!profile) return false;
  if (profile.is_super_admin || profile.role === 'super_admin' || profile.role === 'admin') return true;
  const known = PERMISSIONS[key];
  if (!known) return true;
  if (known.adminOnly) return false;
  const granted = profile.permissions?.[key];
  if (granted === true) return true;
  if (granted === false) return false;
  for (const other of IMPLIED_BY[key] || []) {
    const implied = PERMISSIONS[other];
    if (!implied) continue;
    const held = profile.permissions?.[other];
    if (held === true) return true;
    if (held === false) continue;
    if (implied.open === true) return true;
  }
  return known.open === true;
}

/**
 * May this person open this feature, when the feature is one only an
 * administrator may hold — such as deleting an employee or changing what
 * others may open. A super admin is the answer; nothing else overrides it.
 *
 * @param {object|null} profile
 * @param {string} key
 * @returns {boolean}
 */
export function canAdminOnly(profile, key) {
  if (!profile) return false;
  if (profile.is_super_admin || profile.role === 'super_admin' || profile.role === 'admin') return true;
  return false;
}

/** Every key, for the matrix and for the presets. */
export const ALL_KEYS = Object.keys(PERMISSIONS);

/**
 * What the employee navigation showed before the matrix existed.
 *
 * The navigation used to be one switch — employee or management — and an
 * employee could open a good deal more than their own pages: the finance
 * overview, the customers, the sales figures. **These are kept as they are**,
 * so nobody loses a page they could open yesterday. The matrix is there to
 * take them away, one person at a time.
 */
const EMPLOYEE_VIEWS = [
  'view_checklists', 'view_tasks', 'view_own_variable_pay', 'view_own_payslips',
  'view_documents', 'view_operations', 'view_assets', 'view_maintenance',
  'view_maintenance_pocs', 'view_compliance', 'view_calendar', 'view_sales',
  'view_ceo_dashboard', 'view_marketing', 'view_customers', 'view_customer_history',
  'view_reviews', 'manage_feedback', 'record_feedback', 'view_finance',
];

/** What the management navigation showed — every module's own pages. */
const MANAGEMENT_VIEWS = [
  ...EMPLOYEE_VIEWS,
  'view_recruitment', 'view_employees', 'view_orgchart', 'view_payroll',
  'process_payments', 'view_attainment', 'view_all_payslips', 'view_bills',
  'enter_bills', 'view_suppliers', 'view_cashflow', 'view_pnl', 'view_quotes',
  'manage_quotes', 'export_data', 'manage_settings',
];

/**
 * The four roles, and what they start with.
 *
 * These are the sets the site had before the matrix existed — everybody who
 * could see a module's pages still can, and the matrix is there to take any
 * of it away, one person at a time.
 */
export const PRESETS = {
  employee: {
    label: 'Regular Employee (Default)',
    desc: 'The pages the employee navigation showed: their own payslips and variable pay, the documents, the checklists, the tasks, the customers, the sales figures and the finance overview',
    scope: 'own_department',
    role: 'employee',
    perms: EMPLOYEE_VIEWS.reduce((all, key) => ({ ...all, [key]: true }), {}),
  },
  department_head: {
    label: 'Department Head',
    desc: 'Manages their own team; may open the company’s pages but not change them',
    scope: 'own_department',
    role: 'department_head',
    perms: {
      // The team.
      ...MANAGEMENT_VIEWS.reduce((all, key) => ({ ...all, [key]: true }), {}),
      view_employees: true,
      manage_track_record: true,
      manage_training: true,
      manage_documents: true,
      view_recruitment: true,
      view_onboarding: true,
      manage_quotes: true,
    },
  },
  hr_manager: {
    label: 'HR / Finance Manager',
    desc: 'Runs all staff, payroll and bank processing; may open the company’s pages but not change them',
    scope: 'all_departments',
    role: 'hr_manager',
    perms: {
      // The company’s pages.
      ...MANAGEMENT_VIEWS.reduce((all, key) => ({ ...all, [key]: true }), {}),
      // The team.
      view_employees: true,
      edit_employees: true,
      view_sensitive_info: true,
      view_salary: true,
      edit_salary: true,
      manage_track_record: true,
      manage_training: true,
      manage_documents: true,
      view_recruitment: true,
      manage_recruitment: true,
      manage_onboarding: true,
      manage_exit_clearance: true,
      manage_checklists: true,
      manage_tasks: true,
      // Payroll.
      view_payroll: true,
      finalize_payroll: true,
      process_payments: true,
      view_all_payslips: true,
      view_attainment: true,
      manage_variable_pay_schemes: true,
      // Operations.
      view_assets: true,
      manage_assets: true,
      view_maintenance: true,
      manage_maintenance: true,
      manage_maintenance_pocs: true,
      view_compliance: true,
      manage_compliance: true,
      manage_quotes: true,
      export_data: true,
    },
  },
  super_admin: {
    label: 'Super Admin',
    desc: 'Full unrestricted access across all system modules',
    scope: 'all_departments',
    role: 'super_admin',
    perms: ALL_KEYS.reduce((all, key) => ({ ...all, [key]: true }), {}),
  },
};

/** The presets, for the account form. */
export const PRESET_KEYS = Object.keys(PRESETS);
