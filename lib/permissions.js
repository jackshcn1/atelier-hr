/**
 * lib/permissions.js — what each person may open.
 *
 * The owner wants to control **each user's access to each of the different
 * features available across the complete ERP site**. That list lives here, in
 * one place: the settings page draws the matrix from it, the navigation reads
 * it, and the routes ask it before they hand anything over.
 *
 * **A feature is a capability, and it has a Read and a Write.**
 *
 * Most features can be looked at and can be changed, and those are two
 * different permissions — "see the bills" is not "mark a bill paid". Some
 * features are only one of the two: a payslip can be looked at but not
 * written, and the letterhead's bank details are written but never read on
 * their own. So a feature carries a read key, a write key, or both:
 *
 *     { key: 'bills', label: 'Bills', read: 'view_bills', write: 'manage_bills' }
 *
 * **The permission keys are the words the database knows** — `view_bills`,
 * `manage_bills` — and they have not changed. What changed is that the matrix
 * now shows them as the two halves of one feature, so the owner can turn on
 * "see it" and "change it" separately.
 *
 * **A feature that is not in this file is not enforced.** A key nobody has
 * heard of is allowed, so a new feature is never locked away by accident.
 *
 * A **super admin** and an **admin** may open everything, whatever the
 * matrix says. That is what makes them the fallback when somebody has locked
 * themselves out.
 *
 * The **presets** are the sets of permissions the four roles start with.
 */

/**
 * The features of the site, grouped by the module they belong to.
 *
 * `open` lists the levels that are open to everybody until somebody is told
 * otherwise — the self-service pages are open, and the money is not.
 * `adminOnly` lists the levels that only a super admin may hold, whatever the
 * matrix says: the powers that cannot be given away safely.
 *
 * @type {Array<{key: string, label: string, features: Array<object>}>}
 */
export const MODULES = [
  {
    key: 'employees',
    label: 'Employees & Personal Data',
    features: [
      { key: 'employee_profiles', label: 'Employee profiles', desc: 'The employee list, DOJ, designation, and each profile', read: 'view_employees', write: 'edit_employees', open: ['read'] },
      { key: 'sensitive_info', label: 'Sensitive info (bank & ID proofs)', desc: 'Bank details, ID proof numbers, ID photo scans', read: 'view_sensitive_info' },
      { key: 'salaries', label: 'Salaries & salary history', desc: 'Current fixed and variable salaries, and the change log', read: 'view_salary', write: 'edit_salary', adminOnly: ['read'] },
      { key: 'track_record', label: 'Track record (notes & warnings)', desc: 'Performance notes, warnings and merits', write: 'manage_track_record' },
      { key: 'training', label: 'Training tracker', desc: 'Assign courses and mark training modules completed', write: 'manage_training' },
      { key: 'employee_documents', label: 'Employee documents', desc: 'Upload contracts and view the documents on file', write: 'manage_documents' },
      { key: 'recruitment', label: 'Recruitment', desc: 'The pipeline, the candidates in it, and making one an employee', read: 'view_recruitment', write: 'manage_recruitment' },
      { key: 'orgchart', label: 'Org chart', desc: 'How the team is arranged', read: 'view_orgchart', open: ['read'] },
      { key: 'onboarding', label: 'Onboarding', desc: 'Who is joining, and where they are in the joining papers', read: 'view_onboarding', write: 'manage_onboarding' },
      { key: 'exit_clearance', label: 'Exit clearance', desc: 'The exit checklist and a departing employee’s dues', write: 'manage_exit_clearance' },
      { key: 'checklists', label: 'Checklists', desc: 'The daily opening and closing checklists', read: 'view_checklists', write: 'manage_checklists', open: ['read'] },
      { key: 'tasks', label: 'Tasks', desc: 'The delegated tasks, and who they sit with', read: 'view_tasks', write: 'manage_tasks', open: ['read'] },
    ],
  },
  {
    key: 'payroll',
    label: 'Payroll & Bank Payouts',
    features: [
      { key: 'payroll_calc', label: 'Payroll calculations', desc: 'The monthly attendance calculation table', read: 'view_payroll', write: 'finalize_payroll' },
      { key: 'bank_payments', label: 'Bank payments', desc: 'Copy the bank narration and log the UTRs', write: 'process_payments' },
      { key: 'all_payslips', label: 'Payslips (company)', desc: 'The company-wide payslips directory', read: 'view_all_payslips' },
      { key: 'own_payslips', label: 'My payslips', desc: 'The payslips of the person signed in', read: 'view_own_payslips', open: ['read'] },
      { key: 'own_variable_pay', label: 'My variable pay', desc: 'The variable pay scorecard of the person signed in', read: 'view_own_variable_pay', open: ['read'] },
      { key: 'attainment', label: 'Attainment', desc: 'The company-wide variable pay attainment table', read: 'view_attainment' },
      { key: 'variable_pay_schemes', label: 'Variable pay schemes', desc: 'The schemes, the targets and the percentages', write: 'manage_variable_pay_schemes' },
    ],
  },
  {
    key: 'operations',
    label: 'Operations',
    features: [
      { key: 'operations_overview', label: 'The operations page', desc: 'The four blocks of the Operations module', read: 'view_operations', open: ['read'] },
      { key: 'assets', label: 'Assets', desc: 'The asset register: number, condition, status, who holds it', read: 'view_assets', write: 'manage_assets', open: ['read'] },
      { key: 'maintenance', label: 'Maintenance', desc: 'The work orders, and where each job stands', read: 'view_maintenance', write: 'manage_maintenance', open: ['read'] },
      { key: 'maintenance_pocs', label: 'Maintenance POCs', desc: 'The people we call, and the work they have done for us', read: 'view_maintenance_pocs', write: 'manage_maintenance_pocs', open: ['read'] },
      { key: 'compliance', label: 'Compliance', desc: 'The licences, the certificates and the duties that repeat', read: 'view_compliance', write: 'manage_compliance', open: ['read'] },
      { key: 'operation_vendors', label: 'Vendors', desc: 'The maintenance vendors, and the work they are given', write: 'manage_operation_vendors' },
      { key: 'reorder', label: 'Re-ordering', desc: 'The suggested order for the packs we buy, and the purchase orders made from it', read: 'view_reorder', write: 'manage_reorder', writeImplies: ['view_reorder'], open: ['read'] },
      { key: 'logbook', label: 'Logbook', desc: "The things that are not routine, and the written record of the day", read: 'view_logbook', write: 'write_logbook', writeImplies: ['view_logbook'], open: ['read', 'write'] },
      { key: 'logbook_delete', label: 'Delete a log entry', desc: 'Remove an entry somebody wrote in the logbook', write: 'delete_logbook', adminOnly: ['write'] },
    ],
  },
  {
    key: 'stock',
    label: 'Stock',
    features: [
      { key: 'stock_counting', label: 'Stock checking', desc: 'Count the stock in the racks with the barcode scanner, and see the variance against Petpooja', read: 'view_stock_counting', write: 'manage_stock_counting', writeImplies: ['view_stock_counting'], open: ['read', 'write'] },
      { key: 'stock_signoff', label: 'Sign off a stock count', desc: 'Accept a counted stock and write the closing stock into Petpooja', write: 'signoff_stock_count', writeImplies: ['view_stock_counting'], adminOnly: ['write'] },
      { key: 'stock_items', label: 'The item list', desc: 'Read the ingredients and their codes from Petpooja, and refresh the list the count is made against', write: 'refresh_stock_items', adminOnly: ['write'] },
    ],
  },
  {
    key: 'labels',
    label: 'Labels',
    features: [
      { key: 'barcode_printing', label: 'Barcode printing', desc: 'Print a label with the item’s code, its price and the MRP', read: 'view_barcode_printing', open: ['read'] },
    ],
  },
  {
    key: 'finance',
    label: 'Finance',
    features: [
      { key: 'finance_overview', label: 'Finance overview', desc: 'The month, the costs, the profit', read: 'view_finance' },
      { key: 'bill_entry', label: 'Bill entry', desc: 'Type a bill, an expense or a petty cash entry', write: 'enter_bills', writeImplies: ['view_standing_costs'] },
      { key: 'platform_charges', label: 'Platform charges', desc: 'What Zomato and Swiggy take from the orders sold on them', read: 'view_platform_charges', write: 'manage_platform_charges', writeImplies: ['view_platform_charges'] },
      { key: 'petty_cash_edit', label: 'Correct a petty cash entry', desc: 'Change an entry in the float, or take one out of it', write: 'edit_petty_cash', adminOnly: ['write'] },
      { key: 'bills', label: 'Bills', desc: 'The bills the restaurant owes its suppliers', read: 'view_bills', write: 'manage_bills' },
      { key: 'suppliers', label: 'Suppliers', desc: 'The supplier list, and what is owed to each', read: 'view_suppliers', write: 'manage_suppliers' },
      { key: 'standing_costs', label: 'Standing costs', desc: 'The expected monthly costs', read: 'view_standing_costs', write: 'manage_standing_costs' },
      { key: 'cash_record', label: 'Cash record', desc: 'Where the money was in the month, and what the bank says', read: 'view_cash_record', write: 'manage_cash_record', writeImplies: ['view_cash_record'] },
      { key: 'pnl', label: 'P&L', desc: 'The statement for the month', read: 'view_pnl' },
      { key: 'day_closing', label: 'Day closing', desc: 'Each closed day: the cash, card and UPI against what was counted, and the notes on it', read: 'view_day_closing', write: 'record_day_closing', writeImplies: ['view_day_closing'] },
      { key: 'day_closing_verify', label: 'Lift a day-closing flag', desc: "Mark a closed day as admin verified, once somebody has looked at it", write: 'verify_day_closing', adminOnly: ['write'] },
      { key: 'day_closing_adjust', label: 'Adjust a variance by hand', desc: 'Reduce a cash, card or UPI variance by hand, with a reason', write: 'adjust_day_closing', adminOnly: ['write'] },
      { key: 'day_closing_edc', label: 'Check the card machines', desc: "Read the two card machines and write the day's card and UPI figures from them", write: 'check_edc_machines', writeImplies: ['view_day_closing'] },
      { key: 'owner_complimentary', label: 'Owner complimentary bills', desc: 'The bills the owner gave away, and their signed copies', read: 'view_owner_complimentary', write: 'manage_owner_complimentary' },
    ],
  },
  {
    key: 'customers',
    label: 'Customers',
    features: [
      { key: 'customer_list', label: 'Customer list', desc: 'The customers on the books, and what they are worth', read: 'view_customers' },
      { key: 'customer_history', label: 'One customer in full', desc: 'A customer’s orders, their reviews and their feedback', read: 'view_customer_history' },
      { key: 'reviews', label: 'Reviews', desc: 'The reviews left on each of our listings', read: 'view_reviews' },
      { key: 'feedback', label: 'Feedback', desc: 'The feedback form answered', write: 'manage_feedback' },
      { key: 'record_feedback', label: 'Record feedback', desc: 'Write a customer’s answer down on the floor', write: 'record_feedback' },
      { key: 'google_listing', label: 'Google listing', desc: 'Connect our listing and pull its reviews', write: 'manage_customer_google' },
    ],
  },
  {
    key: 'quotes',
    label: 'Quotes',
    features: [
      { key: 'quote_book', label: 'The quote book', desc: 'Raise, print and send proforma quotes for B2B sales', read: 'view_quotes', write: 'manage_quotes', writeImplies: ['view_quotes'] },
      { key: 'quote_settings', label: 'Quote settings', desc: 'The address, the bank, the terms and the foot', write: 'manage_quote_settings', writeImplies: ['view_quotes'] },
    ],
  },
  {
    key: 'calendar',
    label: 'Calendar',
    features: [
      { key: 'calendar', label: 'The calendar', desc: 'Service dates, renewals and warranties', read: 'view_calendar', open: ['read'] },
      { key: 'calendar_schedule', label: 'Schedule from the calendar', desc: 'Raise a job and mark the work done', write: 'schedule_from_calendar' },
    ],
  },
  {
    key: 'sales',
    label: 'Sales & Marketing',
    features: [
      { key: 'sales', label: 'Sales analytics', desc: 'The daily sales, and the performance against it', read: 'view_sales' },
      { key: 'ceo_dashboard', label: 'CEO dashboard', desc: 'The executive view of the business', read: 'view_ceo_dashboard' },
      { key: 'marketing', label: 'Marketing spends', desc: 'What the advertising cost, and what it returned', read: 'view_marketing' },
    ],
  },
  {
    key: 'documents',
    label: 'Documents',
    features: [
      { key: 'documents', label: 'Documents', desc: 'The SOPs, the training material, the policies and the targets', read: 'view_documents', open: ['read'] },
      { key: 'document_templates', label: 'Document templates', desc: 'The templates a document is made from', write: 'manage_document_templates' },
      { key: 'job_descriptions', label: 'Job descriptions', desc: 'The job descriptions and the departments', write: 'manage_job_descriptions' },
    ],
  },
  {
    key: 'administration',
    label: 'Administration & Security',
    features: [
      { key: 'settings', label: 'Settings & policies', desc: 'Deposit amounts, payroll formula, onboarding guidelines, templates', write: 'manage_settings' },
      { key: 'export', label: 'Export data', desc: 'Download bulk employee and salary spreadsheets', write: 'export_data' },
      { key: 'user_management', label: 'User management', desc: 'Add users, assign permissions, revoke and reactivate accounts', write: 'manage_users' },
      { key: 'user_access', label: 'Change what others may open', desc: 'Set each person’s access to each feature, from the matrix', write: 'manage_user_access' },
      { key: 'delete_employee', label: 'Delete employees', desc: 'Soft-delete or permanently remove an employee', write: 'delete_employee', adminOnly: ['write'] },
      { key: 'reactivate_user', label: 'Reactivate accounts', desc: 'Restore login access for people who have left, or whose access was revoked', write: 'reactivate_user' },
      { key: 'locked_bank', label: 'Locked bank details', desc: 'Override bank account numbers once locked', write: 'edit_locked_bank_details', adminOnly: ['write'] },
    ],
  },
];

/**
 * Every permission key in one flat map, so a check does not have to walk the
 * modules to find out what a key means.
 *
 * Each entry carries the feature it belongs to, and whether it is the read or
 * the write half of it.
 *
 * @type {Record<string, {key: string, level: 'read'|'write', feature: string, label: string, desc: string, module: string, open?: boolean, adminOnly?: boolean}>}
 */
export const PERMISSIONS = MODULES.reduce((all, module) => {
  module.features.forEach((feature) => {
    for (const level of ['read', 'write']) {
      const key = feature[level];
      if (!key) continue;
      all[key] = {
        key,
        level,
        feature: feature.key,
        featureLabel: feature.label,
        label: `${feature.label} — ${level === 'read' ? 'read' : 'write'}`,
        desc: feature.desc,
        module: module.key,
        moduleLabel: module.label,
        open: (feature.open || []).includes(level),
        adminOnly: (feature.adminOnly || []).includes(level),
        implies: level === 'write' ? (feature.writeImplies || []) : [],
      };
    }
  });
  return all;
}, {});

/** Every feature, flat, with the module it belongs to. */
export const FEATURES = MODULES.flatMap((module) =>
  module.features.map((feature) => ({ ...feature, module: module.key, moduleLabel: module.label })),
);

/** The keys of one module. */
export function moduleKeys(moduleKey) {
  const module = MODULES.find(m => m.key === moduleKey);
  return module ? module.features.flatMap(f => [f.read, f.write].filter(Boolean)) : [];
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
 * - A key nobody was told about falls back to the feature's own default:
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
 * The two layers put together, and a granted power carrying what it needs.
 *
 * **The blanket** is what every employee gets. **The person's own layer** is
 * what one employee has on top of it, and it wins in both directions — it can
 * add access and it can take access away. A power that carries another
 * (raising a quote carries reading the book it goes in) carries it, unless
 * the person was told otherwise for that key.
 *
 * This is the one rule for putting the two together, and the route that
 * writes the answer into the database and the test that checks it both use
 * this function.
 *
 * @param {object} blanket
 * @param {object} own
 * @returns {object} the answer in force
 */
export function mergeAccess(blanket, own) {
  const ownMap = own || {};
  const merged = { ...(blanket || {}) };
  for (const [key, value] of Object.entries(ownMap)) merged[key] = value;

  for (const [key, value] of Object.entries(merged)) {
    if (value !== true) continue;
    for (const implied of PERMISSIONS[key]?.implies || []) {
      if (implied in ownMap) continue;   // their own answer wins
      merged[implied] = true;
    }
  }
  return merged;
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

/**
 * Is this person the top one — a super admin?
 *
 * **Some powers are the super admin's alone**, and an ordinary administrator
 * does not get them: lifting a day-closing flag is one of them, because it
 * says a day has been looked at and accepted.
 *
 * @param {object|null} profile
 * @returns {boolean}
 */
export function isSuperAdmin(profile) {
  if (!profile) return false;
  return Boolean(profile.is_super_admin || profile.role === 'super_admin');
}

/**
 * Is this person an administrator?
 *
 * **An administrator may change the system's own settings** — and an
 * administrator is a super admin, an administrator, or somebody who has been
 * given the power to manage the users.
 *
 * It is here rather than beside the session because it is a question about
 * the person and not about the request, so a route that never touches the
 * browser's cookie can still ask it.
 *
 * @param {object|null} profile
 * @returns {boolean}
 */
export function isAdmin(profile) {
  if (!profile) return false;
  return Boolean(
    profile.is_super_admin
      || profile.role === 'super_admin'
      || profile.role === 'admin'
      || profile.permissions?.manage_users,
  );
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
  'view_logbook', 'write_logbook',
];

/** What the management navigation showed — every module's own pages. */
const MANAGEMENT_VIEWS = [
  ...EMPLOYEE_VIEWS,
  'view_recruitment', 'view_employees', 'view_orgchart', 'view_payroll',
  'process_payments', 'view_attainment', 'view_all_payslips', 'view_bills',
  'enter_bills', 'view_suppliers', 'view_cash_record', 'view_pnl', 'view_quotes',
  'manage_quotes', 'export_data', 'manage_settings',
  // The day closing is a management page — a manager reads the days, and the
  // billers are given the power to write on one by the owner, a tick at a
  // time, from the matrix.
  'view_day_closing', 'view_owner_complimentary', 'view_platform_charges',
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
      // The day closing — the finance manager runs the day's books, so the
      // days are theirs to read and to write on.
      record_day_closing: true,
      // The card machines — the same person closes the day against them, so
      // the check that reads them is theirs to run.
      check_edc_machines: true,
      manage_owner_complimentary: true,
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

/**
 * The blanket — what every employee gets until somebody says otherwise.
 *
 * This is the **seed**: the answer the site gave before the blanket existed.
 * An employee could open the self-service pages and the operations pages
 * because those features are open by default, and an employee created with the
 * employee preset could also open the finance overview, the customers and the
 * sales figures. **Both are in here**, so the blanket hands over exactly what
 * an employee had yesterday — and the owner can tighten it from here.
 *
 * Every key is written down, the ones that are off as well as the ones that
 * are on, so the blanket says what it means and leaves nothing to a default.
 *
 * @type {Record<string, boolean>}
 */
export const DEFAULT_BLANKET = ALL_KEYS.reduce((all, key) => {
  const known = PERMISSIONS[key];
  all[key] = known.open === true || EMPLOYEE_VIEWS.includes(key);
  return all;
}, {});
