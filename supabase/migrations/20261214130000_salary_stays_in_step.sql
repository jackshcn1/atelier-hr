-- =====================================================================
-- Migration: The salary stays in step
-- Created: 2026-12-14
-- =====================================================================
--
-- The salary now lives in `employee_salary`, and the app reads it from
-- there. The old columns on `employees` are still there too, and they still
-- hold the figures, because the deployed app is still reading them — a
-- salary that is on one table and not the other is a salary two pages
-- disagree about.
--
-- So the two are kept in step **by the database**, in both directions:
--
--   the old app writes `employees`  →  `employee_salary` follows
--   the new app writes `employee_salary`  →  the old columns follow
--
-- The first direction is what keeps the new table honest while the old app
-- is still the one being used. The second is what keeps a rollback working:
-- if the new app is rolled back to the old one, the old columns hold what
-- the new app last wrote, not what was there before it.
--
-- **Both copies are dropped together**, by the migration that follows the
-- deploy. That migration drops these triggers first, because the function
-- below names the columns.
--
-- **The loop is cut by the arithmetic, not by a flag.** Each side is only
-- written when the value there is actually different, so the second pass
-- finds nothing to change and the chain stops. There is no recursion
-- beyond the second pass, and no session state to get wrong.

-- One function, two tables. It writes the salary to whichever side is
-- behind, and only when that side is behind.
create or replace function public.sync_employee_salary() returns trigger as $$
declare
  target_id text;
  fixed_amount numeric;
  variable_amount numeric;
begin
  target_id := NEW.employee_id;
  fixed_amount := coalesce(NEW.current_fixed_salary, 0);
  variable_amount := coalesce(NEW.current_variable_salary, 0);

  -- **The new table.** Written only when the figure there differs, so the
  -- second pass of the chain has nothing to do.
  insert into public.employee_salary as es
         (employee_id, current_fixed_salary, current_variable_salary, updated_at)
  values (target_id, fixed_amount, variable_amount, now())
  on conflict (employee_id) do update
     set current_fixed_salary = excluded.current_fixed_salary,
         current_variable_salary = excluded.current_variable_salary,
         updated_at = now()
   where es.current_fixed_salary is distinct from excluded.current_fixed_salary
      or es.current_variable_salary is distinct from excluded.current_variable_salary;

  -- **The old columns.** While they are still there.
  --
  -- The flag is what lets this write past the guard on those columns. It
  -- is set here and nowhere else, and it is set for this statement only.
  perform set_config('app.salary_sync', 'on', true);
  update public.employees
     set current_fixed_salary = fixed_amount,
         current_variable_salary = variable_amount
   where employee_id = target_id
     and (current_fixed_salary is distinct from fixed_amount
       or current_variable_salary is distinct from variable_amount);
  perform set_config('app.salary_sync', 'off', true);

  return NEW;
end;
$$ language plpgsql security definer;

-- The employee's own record: a new employee arrives with a salary, and a
-- salary that changes is written there by the deployed app.
drop trigger if exists employees_salary_sync on public.employees;
create trigger employees_salary_sync
  after insert or update of current_fixed_salary, current_variable_salary
  on public.employees
  for each row execute function public.sync_employee_salary();

-- The salary's own table: where the app writes from now on.
drop trigger if exists employee_salary_sync on public.employee_salary;
create trigger employee_salary_sync
  after insert or update on public.employee_salary
  for each row execute function public.sync_employee_salary();

-- **Everybody gets a row, including the ones who have left.** The backfill
-- that made this table skipped the departed, and a row that is not there
-- cannot be told apart from a salary the reader is not allowed to see. The
-- people who have gone are on file, they are simply not here any more.
insert into public.employee_salary (employee_id, current_fixed_salary, current_variable_salary)
select employee_id, coalesce(current_fixed_salary, 0), coalesce(current_variable_salary, 0)
  from public.employees
on conflict (employee_id) do update
   set current_fixed_salary = excluded.current_fixed_salary,
       current_variable_salary = excluded.current_variable_salary;

comment on function public.sync_employee_salary() is
  'Keeps the salary on the employee''s own record and in employee_salary in step, until the old columns are dropped.';

-- =====================================================================
-- The guard on the old columns, and the one way past it
-- =====================================================================
--
-- The guard on `employees` asks for the `edit_salary` power: a salary is
-- changed by the owner or a payroll admin, and by nobody else. That guard
-- is left exactly as it was — except for one case.
--
-- **The sync is not a person changing a salary.** It is the database
-- carrying one change to the other side of the same fact, and it must not
-- be stopped by the guard that is there to stop a person. Without this, a
-- salary written to `employee_salary` would be refused on its way to the
-- old columns, and the two copies would drift apart.
--
-- The flag is set by the sync function alone. Nobody can set it from the
-- app: a signed-in person reaches the database through PostgREST, which
-- exposes tables, not SQL. It lasts only as long as the statement that
-- set it.
create or replace function public.guard_salary_columns() returns trigger as $$
begin
  if coalesce(current_setting('app.salary_sync', true), '') = 'on' then
    return NEW;
  end if;

  if (
    NEW.current_fixed_salary   is distinct from OLD.current_fixed_salary or
    NEW.current_variable_salary is distinct from OLD.current_variable_salary or
    NEW.variable_pay_scheme    is distinct from OLD.variable_pay_scheme
  ) and not has_permission('edit_salary') then
    raise exception 'Only the owner or a payroll admin can change salary details';
  end if;
  return NEW;
end;
$$ language plpgsql security definer;

notify pgrst, 'reload schema';
