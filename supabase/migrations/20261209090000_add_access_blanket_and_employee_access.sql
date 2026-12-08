-- The blanket, and what each person has on top of it.
--
-- Until now there was one answer per person: `profiles.permissions`. The owner
-- asked for two more levels — **a blanket rule open to all employees**, and a
-- **per-user rule** for one specific employee — and for **Read and Write to be
-- enabled separately**.
--
-- So access is now three things:
--
--   access_settings.blanket      what EVERY employee gets
--   employee_access.permissions  what ONE person has on top of the blanket
--   profiles.permissions         the two of them put together — the answer in
--                                force, which is what the routes and the
--                                database's own checks read
--
-- The permission keys are unchanged. `view_bills` and `manage_bills` are still
-- the words the database knows; the matrix now shows them as the read and the
-- write half of one feature.

-- ---------------------------------------------------------------------------
-- The blanket: one row, and it is the same for everybody.
-- ---------------------------------------------------------------------------
create table if not exists public.access_settings (
  id          int primary key default 1 check (id = 1),
  blanket     jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

comment on table public.access_settings is
  'One row. The blanket: what every employee may open, until the owner says otherwise.';

-- ---------------------------------------------------------------------------
-- What one person has on top of the blanket.
--
-- `subject` is the employee_id for an employee, and the profile id for
-- somebody who is not on the employee list at all. It is written here even
-- for an employee who has never signed in, so the access can be set before
-- they arrive.
-- ---------------------------------------------------------------------------
create table if not exists public.employee_access (
  subject       text primary key,
  kind          text not null default 'employee' check (kind in ('employee','account')),
  permissions   jsonb not null default '{}'::jsonb,
  updated_at    timestamptz not null default now()
);

comment on table public.employee_access is
  'What one person has on top of the blanket, keyed by employee_id (or profile id).';

create index if not exists employee_access_kind_idx on public.employee_access (kind);

-- ---------------------------------------------------------------------------
-- The blanket is seeded with what an employee could open yesterday: the pages
-- that were open to everybody, plus the pages the Employee preset opened.
-- Nothing changes until the owner changes it.
-- ---------------------------------------------------------------------------
insert into public.access_settings (id, blanket)
values (1, '{
  "view_employees": true,
  "view_orgchart": true,
  "view_checklists": true,
  "view_tasks": true,
  "view_own_payslips": true,
  "view_own_variable_pay": true,
  "view_operations": true,
  "view_assets": true,
  "view_maintenance": true,
  "view_maintenance_pocs": true,
  "view_compliance": true,
  "view_finance": true,
  "view_customers": true,
  "view_customer_history": true,
  "view_reviews": true,
  "manage_feedback": true,
  "record_feedback": true,
  "view_calendar": true,
  "view_sales": true,
  "view_ceo_dashboard": true,
  "view_marketing": true,
  "view_documents": true,
  "edit_employees": false,
  "view_sensitive_info": false,
  "view_salary": false,
  "edit_salary": false,
  "manage_track_record": false,
  "manage_training": false,
  "manage_documents": false,
  "view_recruitment": false,
  "manage_recruitment": false,
  "view_onboarding": false,
  "manage_onboarding": false,
  "manage_exit_clearance": false,
  "manage_checklists": false,
  "manage_tasks": false,
  "view_payroll": false,
  "finalize_payroll": false,
  "process_payments": false,
  "view_all_payslips": false,
  "view_attainment": false,
  "manage_variable_pay_schemes": false,
  "manage_assets": false,
  "manage_maintenance": false,
  "manage_maintenance_pocs": false,
  "manage_compliance": false,
  "manage_operation_vendors": false,
  "enter_bills": false,
  "view_bills": false,
  "manage_bills": false,
  "view_suppliers": false,
  "manage_suppliers": false,
  "manage_standing_costs": false,
  "view_cashflow": false,
  "view_pnl": false,
  "manage_customer_google": false,
  "view_quotes": false,
  "manage_quotes": false,
  "manage_quote_settings": false,
  "schedule_from_calendar": false,
  "manage_document_templates": false,
  "manage_job_descriptions": false,
  "manage_settings": false,
  "export_data": false,
  "manage_users": false,
  "manage_user_access": false,
  "delete_employee": false,
  "reactivate_user": false,
  "edit_locked_bank_details": false
}'::jsonb)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Move what each account already had into `employee_access` — that is the
-- person's own layer — and write the two layers back together.
--
-- An administrator is left exactly as it was: they may open everything
-- whatever the matrix says, so their row is not the blanket's business.
-- ---------------------------------------------------------------------------
insert into public.employee_access (subject, kind, permissions)
select
  case when p.employee_id is not null then p.employee_id else p.id::text end,
  case when p.employee_id is not null then 'employee' else 'account' end,
  coalesce(p.permissions, '{}'::jsonb)
from public.profiles p
where p.is_super_admin is not true
  and p.role not in ('super_admin', 'admin')
on conflict (subject) do update set permissions = excluded.permissions;

update public.profiles p
set permissions = (
      select coalesce(s.blanket, '{}'::jsonb)
      from public.access_settings s where s.id = 1
    ) || coalesce((
      select ea.permissions
      from public.employee_access ea
      where ea.subject = case when p.employee_id is not null then p.employee_id else p.id::text end
    ), '{}'::jsonb)
where p.is_super_admin is not true
  and p.role not in ('super_admin', 'admin');

-- ---------------------------------------------------------------------------
-- The sign-up trigger.
--
-- An employee signs in with a code sent to their email, and **the account is
-- made on the spot** — so the trigger is where an employee becomes a user.
-- It now writes the blanket and the person's own layer together, so a new
-- employee starts with the same access as everybody else.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
DECLARE
  matching_emp   record;
  emp_found     boolean := false;
  blanket       jsonb := '{}'::jsonb;
  own           jsonb := '{}'::jsonb;
  subject_key   text;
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
  ELSE
    subject_key := new.id::text;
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
      matching_emp.department, 'employee', 'own_department', 'active',
      blanket || own
    )
    ON CONFLICT (id) DO UPDATE
    SET email = new.email,
        employee_id = matching_emp.employee_id,
        display_name = matching_emp.name,
        department = matching_emp.department,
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
-- Who may read and write the two new tables. The same answer as everywhere
-- else: an administrator, or somebody holding the power to change what others
-- may open.
-- ---------------------------------------------------------------------------
alter table public.access_settings enable row level security;
alter table public.employee_access enable row level security;

drop policy if exists access_settings_read on public.access_settings;
create policy access_settings_read on public.access_settings
  for select to public using (is_admin() or has_permission('manage_user_access'::text));

drop policy if exists access_settings_write on public.access_settings;
create policy access_settings_write on public.access_settings
  for all to public using (is_admin() or has_permission('manage_user_access'::text));

drop policy if exists employee_access_read on public.employee_access;
create policy employee_access_read on public.employee_access
  for select to public using (is_admin() or has_permission('manage_user_access'::text));

drop policy if exists employee_access_write on public.employee_access;
create policy employee_access_write on public.employee_access
  for all to public using (is_admin() or has_permission('manage_user_access'::text));
