# The Salary — who may read it

**A salary is not a directory field.** It used to be one, and that is how
everybody in the restaurant could see what everybody else was paid.

## What was wrong

The salary rode on the employee's own row — `current_fixed_salary` and
`current_variable_salary`. That row is read by the employee list, the org
chart, the task sheet, the payroll sheet and the payslip. The rule that let
it be read said a super admin may read every row, a manager with
`view_employees` may read every row, and **anybody may read the rows of
their own department** — and the row came back **whole**, salary and all.

So it was not only in the API. An employee with `view_employees` opened a
colleague's page and saw their compensation: the name, the number, the fixed
and the variable, on the screen. On 14 December 2026 this was proved on the
live site — an ordinary employee on `/employees/1` saw **₹22,000**, which was
another person's salary. The salary history was the same hole in another
table: it was readable by anybody in the same department.

The owner's instruction was: *"Salary should be strictly readable only by
super-admin. Employees should only be able to see their own salaries and
salary slips."*

## Where the salary lives now

`public.employee_salary` — one row per employee, and a rule of its own:

| | what they may read |
|---|---|
| **a super admin** | every salary |
| **anybody else** | their own, and nobody else's |

The employee's own record carries no salary. `salary_history` follows the
same rule: a super admin, and the person whose history it is. The old
same-department clause is gone — it carried the dated salary and the
Basic/DA split with it.

`is_super_admin()` is the flag, or the role (`super_admin`, `admin`) — it
matches the app's own `can()` short-circuit. **`is_admin()` is broader**: it
counts a department head who may edit employees, and a salary is not theirs
to see.

## The app reads it from there

`lib/employeeSalary.js` is the one place that knows how:

- **`attachSalary(supabase, rows)`** puts the salary on employee rows — and
  only where the reader may see it. A salary the reader may not see is left
  **null**, so the page can say so rather than print a figure that is not
  theirs to see.
- **`EMPLOYEE_DIRECTORY_COLUMNS`** is what the app asks the employees table
  for: the whole record **except the salary**. `select('*')` would hand the
  salary back for as long as the old columns are on the table.
- **`salaryText(value)`** prints a dash for a salary that is not there.
- **`saveSalary(supabase, id, {fixed, variable})`** writes it. Either half
  may be left out — a sheet carrying the fixed salary and not the variable
  one changes the fixed salary and leaves the variable one as it was.

**A hidden salary is never printed as ₹0.** A wrong figure on a money page is
the dangerous failure mode; a dash says the figure is not there, and
`SALARY_NOT_VISIBLE` says why.

## Two copies, and how they were kept in step

The old columns had to stay — the deployed app was still reading them, and a
salary on one table and not the other is a salary two pages disagree about.
So the **database** kept them in step, in both directions
(`sync_employee_salary()`):

- the old app writes `employees` → `employee_salary` follows;
- the new app writes `employee_salary` → the old columns follow.

Each side is written **only when the figure there is different**, so the
second pass finds nothing to change and the chain stops. There is no
recursion beyond the second pass and no session state to get wrong.

The guard on the old columns (`guard_salary_columns`) asks for `edit_salary`,
and it stops the sync — the sync is not a person changing a salary, it is the
database carrying one change to the other side of the same fact. It is let
past by a flag (`app.salary_sync`) that the sync function alone sets, and
that lasts only for the statement that set it.

**All of that is gone now.** PR #172 was merged and deployed on 14 December
2026, and the migration that follows the deploy
(`20261214140000_drop_the_old_salary_columns.sql`) was applied straight
after. **The employee's own record carries no salary at all**, and asking the
API for one is refused:

```
GET /rest/v1/employees?select=current_fixed_salary
400  column employees.current_fixed_salary does not exist
```

The drop also pointed the attainment snapshot function at `employee_salary`
before the columns went, so the snapshot is unchanged by it, and it took the
two triggers, the sync function and the guard with it.

**The order was the whole trick.** The deployed app's payroll sheet, documents
page, master variable-pay policy and variable-pay sheet all read those
columns; dropping them before the deploy would have emptied four live pages
and shown ₹0 salaries. The owner chose to hold the drop until the branch was
live, and it was applied the moment Vercel was serving the new code.

## The access matrix

`view_salary` is **`adminOnly: ['read']`** in `lib/permissions.js` — a
super admin's power, whatever the matrix says. `edit_salary` is unchanged and
is still grantable, so a payroll manager can be given the power to change a
salary without being given the power to read one.

**A level is locked, not a whole feature.** The matrix used to lock both
halves of a feature when one of them was admin-only; it now locks the level
that is.

## The check

`npm run test:salary` — twelve checks:

- the directory list is exactly the live table minus the salary (so a column
  added later cannot be fetched without somebody deciding it should be);
- no file in `app/` or `lib/` selects a salary column from the employees
  table;
- signed in as an ordinary employee, a read of the salary and of the salary
  history answers with **their own rows and nobody else's**; signed in as a
  super admin, it answers with everybody's;
- a hidden salary prints a dash and a zero salary prints a zero;
- a salary written to the salary table is kept there and put back, the
  employee's own record carries no salary to read, a write to the old column
  is refused, and the books are as they were found at the end of the run.

## Related

- [[access-control]] — the blanket, the person's own layer, and the matrix
- [[payroll-business-logic]] — the payroll formula, which the salary feeds
- [[salary-split-logic]] — the Kerala Basic+DA / HRA / other split
- [[variable-pay-engine]] — the pool is the variable half of the salary
- [[database-access-and-migration-state]] — how a migration is applied here
