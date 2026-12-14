/**
 * lib/employeeSalary.js — what each employee is paid, as far as the person
 * asking is allowed to see it.
 *
 * The salary used to be carried on the employee's own record, and every page
 * that lists a person reads that record — so anybody who could see a
 * colleague could see what the colleague was paid, on the screen and through
 * the API. The policy that let it gave the whole row away, salary included.
 *
 * **The salary lives in `employee_salary` now, and the database decides who
 * may read it**: a super admin reads every salary, and everybody else reads
 * their own. A read of that table therefore answers "here is your salary"
 * or "here is nothing" — it never answers with somebody else's.
 *
 * **A figure that is not there is not a zero.** Where the reader may not see
 * a salary, the field is left null, so a page can say that it is not visible
 * rather than print a number that is not there.
 */

/**
 * The employee's own record, without the salary.
 *
 * The salary used to ride on this row, and every page that lists a person
 * read it — so anybody who could see a colleague could see what the
 * colleague was paid, in the page and in the network tab. The salary has a
 * table of its own now, and this is what the directory carries instead.
 *
 * **Named one column at a time, on purpose.** `select('*')` would hand the
 * salary columns back for as long as they are still on the table, and the
 * point of moving them is that a page which asks for the employee does not
 * get the pay. A column added to `employees` later is not fetched until it
 * is named here, and `tests/salary-visibility-verify.mjs` checks this list
 * against the table, so a forgotten column cannot pass unnoticed.
 */
export const EMPLOYEE_DIRECTORY_COLUMNS = [
  'employee_id', 'name', 'phone', 'email',
  'emergency_contact_name', 'emergency_contact_phone',
  'dob', 'blood_group', 'gender', 'address',
  'id_proof_type', 'id_proof_number',
  'designation', 'department', 'reporting_manager_id', 'employment_type',
  'date_of_joining', 'probation_end_date', 'date_of_leaving', 'exit_reason',
  'status', 'onboarding_status', 'acknowledgment_id',
  'pf_applicable', 'esi_applicable',
  'accommodation_provided', 'uniform_deposit_applicable',
  'leave_balance', 'notes', 'created_at', 'standard_hours_per_day',
  'deleted_at', 'passport_photo_url',
  'previous_work_history', 'education_history',
  'variable_pay_scheme', 'recruitment_cost',
].join(', ');

/**
 * One employee's salary, or null when the reader may not see it.
 *
 * @param {object} supabase a client carrying the reader's own session
 * @param {string|number} employeeId
 */
export async function readSalary(supabase, employeeId) {
  if (!employeeId) return null;
  const { data, error } = await supabase
    .from('employee_salary')
    .select('employee_id, current_fixed_salary, current_variable_salary')
    .eq('employee_id', String(employeeId))
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

/**
 * Every salary the reader may see, keyed by employee id.
 */
export async function readSalaries(supabase) {
  const { data, error } = await supabase
    .from('employee_salary')
    .select('employee_id, current_fixed_salary, current_variable_salary');
  if (error) throw error;
  return new Map((data || []).map((row) => [String(row.employee_id), row]));
}

/**
 * Put the salary on the employee rows — where the reader may see it.
 *
 * A person who may not see a salary is left with null, so that the page can
 * tell them so instead of showing a figure that is not theirs to see.
 *
 * @param {object} supabase a client carrying the reader's own session
 * @param {Array<object>} rows the employee rows
 */
export async function attachSalary(supabase, rows) {
  if (!rows || !rows.length) return rows;
  const salaries = await readSalaries(supabase);
  for (const row of rows) {
    const salary = salaries.get(String(row.employee_id));
    row.current_fixed_salary = salary ? Number(salary.current_fixed_salary || 0) : null;
    row.current_variable_salary = salary ? Number(salary.current_variable_salary || 0) : null;
  }
  return rows;
}

/**
 * Put the salary on the employee rows, from a list of salary rows.
 *
 * This is the pure part — the reading is the caller's — and it is the one
 * the **server** uses, where the service key sees every salary. A salary
 * that is not on file counts as nothing there, because a forecast of a
 * salary nobody has is a forecast of nothing.
 *
 * @param {Array<object>} rows the employee rows
 * @param {Array<object>} salaryRows the salary rows
 */
export function withSalary(rows, salaryRows) {
  const by = new Map((salaryRows || []).map((row) => [String(row.employee_id), row]));
  return (rows || []).map((row) => {
    const salary = by.get(String(row.employee_id));
    return {
      ...row,
      current_fixed_salary: salary ? Number(salary.current_fixed_salary || 0) : 0,
      current_variable_salary: salary ? Number(salary.current_variable_salary || 0) : 0,
    };
  });
}

/**
 * Write a salary.
 *
 * The power is the same as it always was: `edit_salary`. The row is not read
 * back — the reader may be allowed to write a salary and not to read one —
 * so the caller refreshes what it shows.
 *
 * **Only `employee_salary` is written here.** The old columns on the
 * employee's own record are kept in step by a trigger in the database
 * (`sync_employee_salary`), so a salary written here is on both sides until
 * the columns are dropped — and the app does not have to know that they are
 * there at all.
 *
 * **Either half may be left out.** A sheet that carries the fixed salary
 * and not the variable one changes the fixed salary and leaves the variable
 * one as it was; it does not zero it.
 *
 * @param {object} supabase a client carrying the reader's own session
 * @param {string|number} employeeId
 * @param {{fixed?: number, variable?: number}} salary
 */
export async function saveSalary(supabase, employeeId, { fixed, variable }) {
  const row = {
    employee_id: String(employeeId),
    updated_at: new Date().toISOString(),
  };
  if (fixed !== undefined) row.current_fixed_salary = Number(fixed || 0);
  if (variable !== undefined) row.current_variable_salary = Number(variable || 0);
  const { error } = await supabase.from('employee_salary').upsert(row);
  if (error) throw error;
}

/**
 * A salary figure, printed as a dash where there is none to print.
 *
 * @param {number|null|undefined} value
 * @param {string} [prefix]
 */
export function salaryText(value, prefix = '₹') {
  if (value === null || value === undefined) return '—';
  return `${prefix}${Number(value).toLocaleString('en-IN')}`;
}

/**
 * What a page says where the reader may not see the salary.
 *
 * **A hidden salary is not a zero.** Printing `₹0` for a salary the reader
 * is not allowed to see would be worse than printing nothing: it is a
 * number, on a money page, and it is wrong. The dash says the figure is not
 * there; this says why.
 */
export const SALARY_NOT_VISIBLE = 'Salary is visible to a super admin only.';
