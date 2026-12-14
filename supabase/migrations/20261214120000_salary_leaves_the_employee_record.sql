-- =====================================================================
-- Migration: The salary leaves the employee's own record
-- Created: 2026-12-14
-- =====================================================================
--
-- **A salary is not a directory field.** The employee's row is read by the
-- employee list, the org chart and the task sheet, and it carried
-- `current_fixed_salary` and `current_variable_salary` with it. The rule
-- that let it says a super admin may read every row, a manager with
-- `view_employees` may read every row, and anybody may read the rows of
-- their own department — and the row comes back **whole**, salary and all.
--
-- It was not only in the API. An employee with `view_employees` opened a
-- colleague's page and saw their compensation: the name, the number, the
-- fixed and the variable, on the screen.
--
-- So the salary moves to a table of its own, with a rule of its own:
--
--   the super admin        every salary
--   the person signed in   their own, and nobody else's
--
-- and the employee's row keeps what the directory is for.
--
-- **The old columns stay on `employees` and keep holding the figures** until
-- the app that reads the salary from the new table is live. The pages that
-- show money — the payroll sheet, the offer letter, the exit settlement —
-- read the old column, and taking the figures away before they have moved
-- would show a zero. They are dropped by the migration that follows the
-- deploy, and the drop is written there rather than here.
--
-- The salary history is tightened here and now. It carries the same figures
-- with the dates against them, and it used to be readable by anybody in the
-- same department — the same hole in a different table.

-- A super admin, as the app understands one: the flag, or the role.
-- `is_admin()` is broader than that — it counts a department head who may
-- edit employees — and the salary is not theirs to see.
create or replace function public.is_super_admin() returns boolean as $$
  select exists (
    select 1 from public.profiles
     where id = auth.uid()
       and (is_super_admin = true or role in ('super_admin', 'admin'))
       and (access_status is null or access_status = 'active')
  );
$$ language sql security definer;

create table if not exists public.employee_salary (
  employee_id text primary key references public.employees(employee_id) on delete cascade,
  current_fixed_salary numeric not null default 0,
  current_variable_salary numeric not null default 0,
  updated_at timestamptz not null default now()
);

comment on table public.employee_salary is
  'What each employee is paid. Read by a super admin, and by the person whose salary it is.';

alter table public.employee_salary enable row level security;

-- Everybody still with us gets a row, even a zero one, so that the app can
-- count on the row being there.
insert into public.employee_salary (employee_id, current_fixed_salary, current_variable_salary)
select employee_id, coalesce(current_fixed_salary, 0), coalesce(current_variable_salary, 0)
  from public.employees
 where deleted_at is null
on conflict (employee_id) do update
   set current_fixed_salary = excluded.current_fixed_salary,
       current_variable_salary = excluded.current_variable_salary;

-- **The rule.** A super admin reads every salary. Everybody else reads their
-- own, and nobody else's.
drop policy if exists "employee_salary_read" on public.employee_salary;
create policy "employee_salary_read" on public.employee_salary for select to authenticated
  using (public.is_super_admin() or employee_id = public.my_employee_id());

-- Writing a salary is the same power it always was: `edit_salary`, which
-- the guard on the old columns has been enforcing since 5 October 2026.
drop policy if exists "employee_salary_write" on public.employee_salary;
create policy "employee_salary_write" on public.employee_salary for all to authenticated
  using (public.has_permission('edit_salary'))
  with check (public.has_permission('edit_salary'));

-- The salary history: a super admin, and the person whose history it is.
drop policy if exists "salary_history_read" on public.salary_history;
create policy "salary_history_read" on public.salary_history for select to authenticated
  using (public.is_super_admin() or employee_id = public.my_employee_id());

notify pgrst, 'reload schema';
