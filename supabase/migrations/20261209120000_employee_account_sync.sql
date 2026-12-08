-- The employee's own record decides who may sign in.
--
-- The owner asked for this: **an employee is made a user when their profile is
-- made and marked as still employed**, and **the moment their status says
-- they have left — Exited, Left, Terminated — their access is revoked** — not
-- when somebody remembers to do it.
--
-- **An employee serving notice is still employed here**, so they keep their
-- access. The rule is a shortlist of the statuses that mean "still employed":
--
--     still employed  ->  'active', 'on-notice'
--     gone            ->  everything else
--
-- This file was applied before the owner changed that rule, so it is kept
-- here corrected — a fresh install runs the same rule as production. The live
-- change is in `20261212100000_employment_status_rule.sql`, which adds
-- 'left' and 'terminated' to the status column as well.
--
-- The rule lives here, on the table that holds the truth, so it holds
-- however the row was written: the employee page, the exit-clearance page, the
-- bulk import, the recruitment handover, or a script at three in the
-- morning. The application calls the same rule as well — this one is the
-- guarantee, that one is the convenience.
--
-- What this migration does:
--
--   1. A trigger on `employees` that keeps `profiles.access_status` in step
--      with the employee's status. A leaving status means revoked, and the row
--      is closed the same way the moment it happens.
--   2. The sign-up trigger learns about the employee's status, so an account
--      made for somebody who has already left is closed on the spot.

-- ---------------------------------------------------------------------------
-- The trigger.
--
-- It acts only when the **status** or the **deletion** has changed. An edit
-- that happens to carry the status column without changing it must not undo
-- a deliberate revocation made from the Users page — and a change to the
-- email alone says nothing about whether the person may sign in.
-- ---------------------------------------------------------------------------
create or replace function public.sync_employee_access_status() returns trigger
language plpgsql security definer set search_path = public as $$
BEGIN
  -- Nothing that decides access has changed — leave it alone.
  IF TG_OP = 'UPDATE'
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at THEN
    RETURN NEW;
  END IF;

  -- Still employed — 'active' or 'on-notice' — and not deleted means the
  -- access is open, for an employee who comes back. Anything else has left.
  IF NEW.status in ('active', 'on-notice') AND NEW.deleted_at IS NULL THEN
    UPDATE public.profiles p
    SET access_status = 'active', updated_at = now()
    WHERE (p.employee_id = NEW.employee_id
           OR (NEW.email IS NOT NULL AND lower(p.email) = lower(NEW.email)))
      AND p.access_status IS DISTINCT FROM 'active';
  ELSE
    UPDATE public.profiles p
    SET access_status = 'revoked', updated_at = now()
    WHERE (p.employee_id = NEW.employee_id
           OR (NEW.email IS NOT NULL AND lower(p.email) = lower(NEW.email)))
      AND p.access_status IS DISTINCT FROM 'revoked';
  END IF;

  RETURN NEW;
END;
$$;

drop trigger if exists employees_access_status_sync on public.employees;
create trigger employees_access_status_sync
after insert or update on public.employees
for each row execute function public.sync_employee_access_status();

comment on function public.sync_employee_access_status() is
  'Keeps profiles.access_status in step with the employee record: still employed (active, on-notice) means open, anything else means revoked.';

-- ---------------------------------------------------------------------------
-- The sign-up trigger.
--
-- An account is made for an employee who is still employed, so the trigger
-- writes their profile from the employee record — and if the employee has
-- already left, the account is closed as it is made.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
DECLARE
  matching_emp   record;
  emp_found     boolean := false;
  blanket       jsonb := '{}'::jsonb;
  own           jsonb := '{}'::jsonb;
  subject_key   text;
  emp_status    text;
BEGIN
  SELECT * INTO matching_emp
  FROM public.employees
  WHERE lower(email) = lower(new.email)
    AND deleted_at is null
  LIMIT 1;
  emp_found := FOUND;

  SELECT coalesce(s.blanket, '{}'::jsonb) INTO blanket
  FROM public.access_settings s WHERE s.id = 1;

  IF emp_found THEN
    subject_key := matching_emp.employee_id;
    emp_status := matching_emp.status;
  ELSE
    subject_key := new.id::text;
    emp_status := 'active';
  END IF;

  SELECT coalesce(ea.permissions, '{}'::jsonb) INTO own
  FROM public.employee_access ea WHERE ea.subject = subject_key;

  IF emp_found THEN
    INSERT INTO public.profiles (
      id, employee_id, email, display_name, department, role,
      department_scope, access_status, permissions
    )
    VALUES (
      new.id, matching_emp.employee_id, new.email, matching_emp.name,
      matching_emp.department, 'employee', 'own_department',
      case when emp_status in ('active', 'on-notice') then 'active' else 'revoked' end,
      blanket || own
    )
    ON CONFLICT (id) DO UPDATE
    SET email = new.email,
        employee_id = matching_emp.employee_id,
        display_name = matching_emp.name,
        department = matching_emp.department,
        access_status = case when emp_status in ('active', 'on-notice') then 'active' else 'revoked' end,
        permissions = blanket || own;
  ELSE
    INSERT INTO public.profiles (
      id, email, role, department_scope, access_status, permissions
    )
    VALUES (
      new.id, new.email, 'employee', 'own_department', 'active',
      blanket || own
    )
    ON CONFLICT (id) DO UPDATE
    SET email = new.email,
        permissions = blanket || own;
  END IF;

  RETURN new;
END;
$$;
