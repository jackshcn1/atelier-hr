-- Migration: An employee on notice is still employed here
-- Created: 2026-12-12
--
-- The owner asked for this: **an employee serving notice keeps everything a
-- regular employee has** — their access, their payslips, their variable pay.
-- **Their access is revoked the moment their status says they have left** —
-- Exited, Left, Terminated, or any other status that means they are no
-- longer employed here.
--
-- The rule is a **shortlist of the statuses that mean "still employed"**:
--
--     still employed  ->  'active', 'on-notice'
--     gone            ->  everything else
--
-- Shortlist on purpose. A status nobody has thought of yet is treated as a
-- leaving status, so the safe answer is the one that closes the door rather
-- than the one that opens it.
--
-- The application calls the same rule — `lib/employmentStatus.js` — so the two
-- cannot drift apart. **When one changes, the other changes with it.**
--
-- What this migration does:
--
--   1. The status column learns two more words — 'left' and 'terminated' —
--      so the owner can say it as they mean it.
--   2. The trigger that keeps `profiles.access_status` in step uses the
--      employed list, not "off Active".
--   3. The sign-up trigger learns the same rule.
--   4. Soft-deleting somebody who is still employed records them as exited,
--      and restoring them brings them back as active.
--   5. The constraints that tie the status to the leaving date are widened to
--      cover the two new words.

-- ---------------------------------------------------------------------------
-- 1. The words themselves.
--
-- 'left' and 'terminated' join 'exited'. 'active' and 'on-notice' stay as
-- they are — an employee serving notice is still employed here.
-- ---------------------------------------------------------------------------
alter table public.employees
  drop constraint if exists employees_status_check;
alter table public.employees
  add constraint employees_status_check
  check (status in ('active', 'on-notice', 'exited', 'left', 'terminated'));

-- A leaving date always implies the person has left.
alter table public.employees
  drop constraint if exists employees_leaving_implies_exited;
alter table public.employees
  add constraint employees_leaving_implies_exited
  check (date_of_leaving is null or status in ('exited', 'left', 'terminated'));

-- And every status that means they have gone records the day they went.
alter table public.employees
  drop constraint if exists employees_exited_has_leaving_date;
alter table public.employees
  add constraint employees_exited_has_leaving_date
  check (status not in ('exited', 'left', 'terminated') or date_of_leaving is not null);

-- A record that has been removed is not still employed, whatever it says.
alter table public.employees
  drop constraint if exists employees_deleted_implies_not_active;
alter table public.employees
  add constraint employees_deleted_implies_not_active
  check (deleted_at is null or status not in ('active', 'on-notice'));

-- ---------------------------------------------------------------------------
-- 2. The trigger.
--
-- It acts only when the **status** or the **deletion** has changed. An edit
-- that happens to carry the status column without changing it must not undo
-- a deliberate revocation made from the Users page — and a change to the
-- email alone says nothing about whether the person may sign in.
--
-- **Still employed means 'active' or 'on-notice'.** Everything else has left.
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

  -- Still employed — and not deleted — means the access is open, for an
  -- employee who comes back.
  IF NEW.status in ('active', 'on-notice') AND NEW.deleted_at IS NULL THEN
    UPDATE public.profiles p
    SET access_status = 'active', updated_at = now()
    WHERE (p.employee_id = NEW.employee_id
           OR (NEW.email IS NOT NULL AND lower(p.email) = lower(NEW.email)))
      AND p.access_status IS DISTINCT FROM 'active';
  ELSE
    -- Has left, or the record is gone. The door is shut.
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
-- 3. The sign-up trigger.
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

-- ---------------------------------------------------------------------------
-- 4. Soft-delete and restore.
--
-- Three separate screens write `deleted_at` (delete, restore, bulk import) and
-- none of them touched `status`. Rather than patch each caller, the trigger
-- derives the status change from the soft-delete flag — so a record that is
-- removed is recorded as somebody who has left, whoever removed it.
--
-- The old rule only caught `active`. An employee serving notice who is
-- removed is still somebody who has left.
-- ---------------------------------------------------------------------------
create or replace function public.sync_employee_status_with_delete() returns trigger as $$
begin
  -- Soft-deleted: the person is no longer employed here. Preserve an existing
  -- leaving date; otherwise derive it from when the record was removed.
  if new.deleted_at is not null and old.deleted_at is null then
    if new.status in ('active', 'on-notice') then
      new.status := 'exited';
    end if;
    new.date_of_leaving := coalesce(new.date_of_leaving, new.deleted_at::date);
  end if;

  -- Restored: bring them back as active unless somebody deliberately marked
  -- them on-notice, and drop the leaving date that the removal set.
  if new.deleted_at is null and old.deleted_at is not null then
    if new.status in ('exited', 'left', 'terminated') then
      new.status := 'active';
    end if;
    new.date_of_leaving := null;
  end if;

  return new;
end;
$$ language plpgsql;

-- ---------------------------------------------------------------------------
-- 5. The old rule's damage, repaired.
--
-- Under the rule this migration replaces, an employee serving notice was
-- treated as gone — so their profile was shut. Anyone who was put on notice
-- while that rule stood gets their access back.
-- ---------------------------------------------------------------------------
update public.profiles p
set access_status = 'active', updated_at = now()
from public.employees e
where e.employee_id = p.employee_id
  and e.status = 'on-notice'
  and e.deleted_at is null
  and p.access_status = 'revoked';

notify pgrst, 'reload schema';
