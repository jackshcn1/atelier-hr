-- Atelier HR Tool — Database Schema
-- Paste this whole file into Supabase → SQL Editor → New Query → Run.
-- Safe to run once on a fresh project.

-- 1. Departments -------------------------------------------------
create table departments (
  name text primary key,
  head_employee_id text,
  description text,
  created_at timestamptz default now()
);

-- 1b. Designations ------------------------------------------------
create table designations (
  id bigint generated always as identity primary key,
  name text not null unique,
  department text references departments(name) on update cascade on delete set null,
  description text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 2. Employees -----------------------------------------------------
create table employees (
  employee_id text primary key,
  standard_hours_per_day numeric not null default 10,
  deleted_at timestamptz,
  name text not null,
  phone text,
  email text,
  emergency_contact_name text,
  emergency_contact_phone text,
  dob date,
  blood_group text,
  id_proof_type text,
  passport_photo_url text,
  gender text,
  address text,
  previous_work_history text,
  education_history text,
  designation text,
  department text references departments(name) on update cascade on delete set null,
  reporting_manager_id text references employees(employee_id) on update cascade,
  employment_type text check (employment_type in ('full-time','part-time','contract','probation')),
  date_of_joining date,
  probation_end_date date,
  date_of_leaving date,
  exit_reason text check (exit_reason in ('resigned','absconding','terminated_disciplinary','terminated_admin')),
  status text default 'active' check (status in ('active','on-notice','exited','left','terminated')),
  pf_applicable boolean default false,
  esi_applicable boolean default false,
  accommodation_provided boolean default false,
  uniform_deposit_applicable text,
  current_fixed_salary numeric default 0,
  current_variable_salary numeric default 0,
  variable_pay_scheme text,
  leave_balance numeric,
  notes text,
  recruitment_cost numeric default 0,
  created_at timestamptz default now()
);

-- 2b. Employee salary -------------------------------------------------
-- What each employee is paid, on a table of its own.
--
-- The salary used to ride on the employee's own record, and the rule that
-- let a colleague's row be read let the salary be read with it — in the page
-- and through the API. Here it has a rule of its own: a super admin reads
-- every salary, and everybody else reads their own and nobody else's.
--
-- The two columns on `employees` are still there and still hold the figures,
-- so that an app which reads them keeps working; they are dropped by the
-- migration that follows the deploy. Until then the two are kept in step by
-- the trigger below.
create table employee_salary (
  employee_id text primary key references employees(employee_id) on delete cascade,
  current_fixed_salary numeric not null default 0,
  current_variable_salary numeric not null default 0,
  updated_at timestamptz not null default now()
);

comment on table employee_salary is
  'What each employee is paid. Read by a super admin, and by the person whose salary it is.';

-- 3. Salary history -------------------------------------------------
create table salary_history (
  id bigint generated always as identity primary key,
  employee_id text references employees(employee_id) on update cascade on delete cascade,
  fixed numeric not null,
  variable numeric not null,
  basic_da numeric,        -- snapshotted split, computed at time of entry
  hra numeric,             -- snapshotted split, computed at time of entry
  other_allowances numeric,-- snapshotted split, computed at time of entry
  effective_from date not null,
  changed_by text,
  reason text,
  created_at timestamptz default now()
);

-- 4. Track record (notes / warnings / merits) ------------------------
create table track_record (
  id bigint generated always as identity primary key,
  employee_id text references employees(employee_id) on update cascade on delete cascade,
  date date not null default current_date,
  type text check (type in ('note','warning','merit')),
  author text,
  text text,
  created_at timestamptz default now()
);

-- 5. Documents (metadata only — files live in Supabase Storage) -----
create table documents (
  id bigint generated always as identity primary key,
  employee_id text references employees(employee_id) on update cascade on delete cascade,
  doc_type text,
  status text check (status in ('pending','signed','on-file')) default 'pending',
  file_url text,
  date_added date default current_date
);

-- 6. Document templates (onboarding packets per department) ---------
create table doc_templates (
  id bigint generated always as identity primary key,
  department text references departments(name) on update cascade on delete set null,
  doc_name text,
  description text,
  required boolean default true
);

-- 6b. Company Documents, Training Materials & SOPs ------------------
create table company_documents (
  id bigint generated always as identity primary key,
  title text not null,
  category text not null check (category in ('sop', 'policy', 'training', 'food_safety', 'targets', 'other')),
  department text references departments(name) on update cascade on delete set null,
  doc_type text not null default 'pdf' check (doc_type in ('pdf', 'article')),
  file_url text,
  file_name text,
  content_html text,
  description text,
  created_by text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 6c. Interactive Checklists & Operational Routine Runs -------------
create table checklist_templates (
  id bigint generated always as identity primary key,
  title text not null,
  description text,
  department text references departments(name) on update cascade on delete set null,
  cadence text not null check (cadence in ('daily_once', 'daily_multiple', 'weekly', 'monthly')),
  schedule_times jsonb default '["23:00"]'::jsonb,
  rollover_if_missed boolean default true,
  assigned_type text default 'department' check (assigned_type in ('individual', 'group', 'department', 'all_staff')),
  assigned_employee_id text references employees(employee_id) on update cascade on delete set null,
  assigned_employee_ids jsonb default '[]'::jsonb,
  assigned_department text references departments(name) on update cascade on delete set null,
  requires_approval boolean default false,
  approver_role text default 'manager',
  approver_employee_id text references employees(employee_id) on update cascade on delete set null,
  items jsonb not null default '[]'::jsonb,
  is_active boolean default true,
  created_by text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table checklist_runs (
  id bigint generated always as identity primary key,
  template_id bigint references checklist_templates(id) on delete cascade,
  title text not null,
  department text,
  due_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'overdue', 'pending_approval', 'completed', 'missed', 'recheck_requested')),
  submitted_by text,
  submitted_by_name text,
  submitted_at timestamptz,
  approved_by text,
  approved_by_name text,
  approved_at timestamptz,
  recheck_notes text,
  is_overdue boolean default false,
  delay_seconds numeric default 0,
  responses jsonb default '{}'::jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table checklist_notifications_dismissed (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete cascade,
  run_id bigint references checklist_runs(id) on delete cascade,
  dismissed_at timestamptz default now(),
  unique (user_id, run_id)
);

-- 6d. Delegated Tasks, Subtasks & Accountability --------------------
create table tasks (
  id bigint generated always as identity primary key,
  title text not null,
  description text,
  priority text default 'normal' check (priority in ('urgent', 'high', 'normal', 'low')),
  cadence text default 'adhoc' check (cadence in ('adhoc', 'daily', 'weekly', 'monthly')),
  cadence_details jsonb default '{}'::jsonb,
  due_date date not null,
  due_time time default '23:59:00',
  status text default 'assigned' check (status in ('assigned', 'in_progress', 'completed', 'overdue', 'reopened')),
  assigned_type text default 'individual' check (assigned_type in ('individual', 'group', 'department', 'all_staff')),
  assigned_employee_id text references employees(employee_id) on update cascade on delete set null,
  assigned_employee_ids jsonb default '[]'::jsonb,
  assigned_department text references departments(name) on update cascade on delete set null,
  subtasks jsonb default '[]'::jsonb,
  mandatory_proofs jsonb default '[]'::jsonb,
  completed_at timestamptz,
  completed_by text,
  completed_by_name text,
  delay_seconds numeric default 0,
  is_overdue boolean default false,
  created_by text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table task_comments (
  id bigint generated always as identity primary key,
  task_id bigint references tasks(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  author_name text not null,
  author_role text,
  message text not null,
  attachment_url text,
  created_at timestamptz default now()
);

create table task_audit_logs (
  id bigint generated always as identity primary key,
  task_id bigint references tasks(id) on delete cascade,
  actor_name text not null,
  action text not null,
  details text,
  created_at timestamptz default now()
);

-- 7. Training records -------------------------------------------------
create table training_records (
  id bigint generated always as identity primary key,
  employee_id text references employees(employee_id) on update cascade on delete cascade,
  training_name text,
  status text check (status in ('not-started','in-progress','completed')) default 'not-started',
  completed_date date
);

-- 8. Payroll ------------------------------------------------------------
create table payroll_runs (
  id bigint generated always as identity primary key,
  period text not null, -- e.g. '2026-09'
  period_start date,
  period_end date,
  run_type text default 'regular' check (run_type in ('regular', 'adhoc', 'exit')),
  status text default 'finalized',
  total_amount numeric,
  notes text,
  imported_attendance jsonb,
  calculation_logic_version text,
  generated_on timestamptz default now()
);

create table payroll_line_items (
  id bigint generated always as identity primary key,
  payroll_run_id bigint references payroll_runs(id) on delete cascade,
  employee_id text references employees(employee_id) on update cascade,
  days_present numeric,
  days_absent numeric,
  expected_hours numeric,
  actual_hours numeric,
  effective_days numeric,
  offs_paid numeric,
  total_paid_days numeric,
  per_day_salary numeric,
  fixed_pay numeric,
  variable_target numeric,
  variable_percent numeric,
  variable_pay numeric default 0,
  variable_breakdown jsonb default '[]'::jsonb,
  bonus_pay numeric default 0,
  bonus_description text,
  deduction_amount numeric default 0,
  deduction_reason text,
  prior_payouts_deduction numeric default 0,
  prior_payouts_notes text,
  gross_pay numeric,
  deductions numeric,
  net_pay numeric,
  total_pay numeric,
  payment_status text default 'pending' check (payment_status in ('pending', 'processed')),
  salary_paid_date date,
  bank_reference_number text,
  payslip_number text,
  processed_at timestamptz,
  processed_by text
);

-- 9. Exit records ---------------------------------------------------------
create table exit_records (
  employee_id text primary key references employees(employee_id) on update cascade on delete cascade,
  assets_issued jsonb,
  assets_returned jsonb,
  uniform_returned boolean default false,
  clearance_status text default 'pending',
  exit_date date
);

-- 10. Audit log -------------------------------------------------------------
create table audit_log (
  id bigint generated always as identity primary key,
  date timestamptz default now(),
  actor text,
  action text,
  record_affected text
);

-- 11. Company policies — text shown on the onboarding acknowledgment doc ---
-- Single-row settings, admin-editable. Read-only for everyone logged in
-- so any department head reviewing an onboarding document sees current text.
create table company_policies (
  id int primary key default 1,
  guidelines_text text default 'Company guidelines go here — edit in Settings.',
  leave_policy_text text default 'Leave policy goes here — edit in Settings.',
  notice_period_text text default 'Notice period terms go here — edit in Settings.',
  updated_at timestamptz default now(),
  constraint single_row check (id = 1)
);
insert into company_policies (id) values (1);

-- 12. Deposit settings — current uniform/accommodation deposit amounts -----
-- Editing this only affects deposits recorded for employees added or
-- updated from now on; existing employees keep their snapshotted amount
-- in employee_deposits below.
create table deposit_settings (
  id int primary key default 1,
  uniform_deposit_amount numeric not null default 0,
  accommodation_deposit_amount numeric not null default 0,
  updated_at timestamptz default now(),
  constraint single_row check (id = 1)
);
insert into deposit_settings (id) values (1);

-- 13. Employee deposits — actual amount snapshotted per employee ------------
create table employee_deposits (
  id bigint generated always as identity primary key,
  employee_id text references employees(employee_id) on update cascade on delete cascade,
  deposit_type text check (deposit_type in ('uniform','accommodation')),
  amount numeric not null,
  date_recorded date default current_date
);

-- 14. Profiles — links a Supabase Auth login to a role + department -----
-- One row per person who can log in (you, department heads). Create their
-- login in Supabase Authentication tab first, then add a matching row here.
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text check (role in ('admin','department_head')) not null default 'department_head',
  department text references departments(name) on update cascade on delete set null,
  display_name text
);

-- 15. Employee sensitive info — admin-only, separate from the main record
-- so department heads (who can see everything else about their team) don't
-- automatically get bank details, ID numbers, or ID scans.
create table employee_sensitive_info (
  employee_id text primary key references employees(employee_id) on update cascade on delete cascade,
  id_proof_number text,
  id_proof_front_url text,
  id_proof_back_url text,
  pf_number text,
  esi_number text,
  bank_account_holder_name text,
  bank_ifsc_code text,
  bank_name text,
  bank_account_number text
);

-- 12. Payroll settings — the basic+DA/HRA/other split rule ------------------
-- Single-row settings table. basic_da_floor: fixed salary up to this amount
-- is entirely basic+DA (Kerala minimum wage floor). Anything above it is
-- split between HRA and other allowances using hra_split_percent.
-- Editing this only affects NEW salary entries going forward — past
-- salary_history rows keep their already-computed split, so history never
-- silently changes.
create table payroll_settings (
  id int primary key default 1,
  basic_da_floor numeric not null default 18000,
  hra_split_percent numeric not null default 50, -- % of the amount above the floor
  updated_at timestamptz default now(),
  constraint single_row check (id = 1)
);
insert into payroll_settings (id) values (1);

-- =====================================================================
-- Row Level Security — admins see everything, department heads see only
-- their own department's employees.
-- =====================================================================

alter table employees enable row level security;
alter table employee_salary enable row level security;
alter table salary_history enable row level security;
alter table track_record enable row level security;
alter table documents enable row level security;
alter table training_records enable row level security;
alter table departments enable row level security;
alter table doc_templates enable row level security;
alter table payroll_runs enable row level security;
alter table payroll_line_items enable row level security;
alter table exit_records enable row level security;
alter table profiles enable row level security;
alter table audit_log enable row level security;
alter table payroll_settings enable row level security;
alter table employee_sensitive_info enable row level security;
alter table company_policies enable row level security;
alter table deposit_settings enable row level security;
alter table employee_deposits enable row level security;

-- helper: is the logged-in user an admin?
create or replace function is_admin() returns boolean as $$
  select exists (
    select 1 from profiles where id = auth.uid() and role = 'admin'
  );
$$ language sql security definer;

-- helper: logged-in user's own department
create or replace function my_department() returns text as $$
  select department from profiles where id = auth.uid();
$$ language sql security definer;

-- helper: is the logged-in user a super admin? The salary is theirs alone.
--
-- **This file is the simplified shape** — a fresh project with one admin and
-- a set of department heads. There is no super-admin flag and no permission
-- map here, so the admin is the super admin. The live project draws the
-- line differently (a flag, or the role, and not `edit_employees`); see
-- `supabase/migrations/20261214120000_salary_leaves_the_employee_record.sql`.
create or replace function is_super_admin() returns boolean as $$
  select exists (
    select 1 from profiles
     where id = auth.uid() and role = 'admin'
  );
$$ language sql security definer;

-- helper: the employee id of the person signed in
create or replace function my_employee_id() returns text as $$
  select e.employee_id
    from employees e
   where lower(e.email) = lower(auth.jwt() ->> 'email')
     and e.deleted_at is null
   limit 1;
$$ language sql stable security definer;

-- Employees: admins see all, department heads see their department
create policy "employees_select" on employees for select
  using (is_admin() or department = my_department());
create policy "employees_write" on employees for insert with check (is_admin() or department = my_department());
create policy "employees_update" on employees for update
  using (is_admin() or department = my_department());
create policy "employees_delete" on employees for delete using (is_admin());

-- Extra safety net: even though soft-deleting is just an UPDATE (covered by
-- employees_update above, which department heads can also use for normal
-- edits), only an admin may actually toggle deleted_at itself.
create or replace function guard_employee_delete_toggle() returns trigger as $$
begin
  if NEW.deleted_at is distinct from OLD.deleted_at and not is_admin() then
    raise exception 'Only admins can delete or restore an employee';
  end if;
  return NEW;
end;
$$ language plpgsql security definer;

create trigger employees_delete_guard
before update on employees
for each row execute function guard_employee_delete_toggle();

-- Salary history / track record / documents / training: scoped by the
-- employee's department, admins see all
--
-- **The salary history is not department-scoped any more.** It carries the
-- same figures with the dates against them, and a super admin and the person
-- whose history it is are the only two who may read it.
create policy "salary_history_all" on salary_history for all
  using (is_super_admin() or employee_id = my_employee_id());

-- **The salary itself.** A super admin reads every salary; everybody else
-- reads their own, and nobody else's.
create policy "employee_salary_read" on employee_salary for select
  using (is_super_admin() or employee_id = my_employee_id());
create policy "employee_salary_write" on employee_salary for all
  using (is_admin())
  with check (is_admin());

-- **The two copies are kept in step by the database**, in both directions:
-- the old app writes the employee's own record and this table follows, and
-- the new app writes this table and the old columns follow. Each side is
-- only written when the figure there is different, so the second pass finds
-- nothing to change and the chain stops.
create or replace function sync_employee_salary() returns trigger as $$
declare
  target_id text;
  fixed_amount numeric;
  variable_amount numeric;
begin
  target_id := NEW.employee_id;
  fixed_amount := coalesce(NEW.current_fixed_salary, 0);
  variable_amount := coalesce(NEW.current_variable_salary, 0);

  insert into employee_salary as es
         (employee_id, current_fixed_salary, current_variable_salary, updated_at)
  values (target_id, fixed_amount, variable_amount, now())
  on conflict (employee_id) do update
     set current_fixed_salary = excluded.current_fixed_salary,
         current_variable_salary = excluded.current_variable_salary,
         updated_at = now()
   where es.current_fixed_salary is distinct from excluded.current_fixed_salary
      or es.current_variable_salary is distinct from excluded.current_variable_salary;

  perform set_config('app.salary_sync', 'on', true);
  update employees
     set current_fixed_salary = fixed_amount,
         current_variable_salary = variable_amount
   where employee_id = target_id
     and (current_fixed_salary is distinct from fixed_amount
       or current_variable_salary is distinct from variable_amount);
  perform set_config('app.salary_sync', 'off', true);

  return NEW;
end;
$$ language plpgsql security definer;

create trigger employees_salary_sync
  after insert or update of current_fixed_salary, current_variable_salary
  on employees
  for each row execute function sync_employee_salary();

create trigger employee_salary_sync
  after insert or update on employee_salary
  for each row execute function sync_employee_salary();

-- The guard on the old columns, with the one way past it. The sync is not
-- a person changing a salary — it is the database carrying one change to
-- the other side of the same fact — so it must not be stopped by the guard
-- that is there to stop a person. The flag is set by the sync alone.
create or replace function guard_salary_columns() returns trigger as $$
begin
  if coalesce(current_setting('app.salary_sync', true), '') = 'on' then
    return NEW;
  end if;

  if (
    NEW.current_fixed_salary   is distinct from OLD.current_fixed_salary or
    NEW.current_variable_salary is distinct from OLD.current_variable_salary or
    NEW.variable_pay_scheme    is distinct from OLD.variable_pay_scheme
  ) and not is_admin() then
    raise exception 'Only the owner or a payroll admin can change salary details';
  end if;
  return NEW;
end;
$$ language plpgsql security definer;

create trigger employees_salary_guard
  before update on employees
  for each row execute function guard_salary_columns();

create policy "track_record_all" on track_record for all
  using (is_admin() or exists (
    select 1 from employees e where e.employee_id = track_record.employee_id
    and e.department = my_department()
  ));

create policy "documents_all" on documents for all
  using (is_admin() or exists (
    select 1 from employees e where e.employee_id = documents.employee_id
    and e.department = my_department()
  ));

create policy "training_all" on training_records for all
  using (is_admin() or exists (
    select 1 from employees e where e.employee_id = training_records.employee_id
    and e.department = my_department()
  ));

-- Departments and templates: everyone logged in can read, only admin edits
create policy "departments_read" on departments for select using (true);
create policy "departments_write" on departments for all using (is_admin());
create policy "doc_templates_read" on doc_templates for select to authenticated using (true);
create policy "doc_templates_write" on doc_templates for all using (is_admin());

-- Payroll and exit records: admin only (sensitive company-wide data)
create policy "payroll_runs_admin" on payroll_runs for all using (is_admin());
create policy "payroll_runs_employee_select" on payroll_runs for select
  using (
    is_admin() or
    exists (
      select 1 from payroll_line_items pli
      join employees e on e.employee_id = pli.employee_id
      where pli.payroll_run_id = payroll_runs.id
      and (lower(e.email) = lower(auth.jwt() ->> 'email') or e.phone = auth.jwt() ->> 'phone')
    )
  );

create policy "payroll_line_items_admin" on payroll_line_items for all using (is_admin());
create policy "payroll_line_items_employee_select" on payroll_line_items for select
  using (
    is_admin() or
    exists (
      select 1 from employees e
      where e.employee_id = payroll_line_items.employee_id
      and (lower(e.email) = lower(auth.jwt() ->> 'email') or e.phone = auth.jwt() ->> 'phone')
    )
  );
create policy "exit_records_admin" on exit_records for all using (is_admin());

-- Profiles: you can read your own profile; admins can read/manage all
create policy "profiles_self" on profiles for select using (id = auth.uid() or is_admin());
create policy "profiles_admin_write" on profiles for all using (is_admin());

-- =====================================================================
-- Storage bucket for uploaded documents (resignation letters, signed
-- forms, ID proofs, photos, etc). Admin-only for now, across the board —
-- department head access to specific document types is a deliberate
-- later refinement, not yet defined.
-- =====================================================================
insert into storage.buckets (id, name, public) values ('documents', 'documents', false)
on conflict (id) do nothing;

create policy "documents_bucket_insert" on storage.objects for insert
  to authenticated with check (bucket_id = 'documents' and is_admin());
create policy "documents_bucket_select" on storage.objects for select
  to authenticated using (bucket_id = 'documents' and is_admin());
create policy "documents_bucket_update" on storage.objects for update
  to authenticated using (bucket_id = 'documents' and is_admin());
create policy "documents_bucket_delete" on storage.objects for delete
  to authenticated using (bucket_id = 'documents' and is_admin());

-- Audit log: admin only
create policy "audit_log_admin" on audit_log for all using (is_admin());

-- Payroll settings: admin only
create policy "payroll_settings_admin" on payroll_settings for all using (is_admin());
create policy "payroll_settings_read_all" on payroll_settings for select using (auth.role() = 'authenticated');

-- Employee sensitive info: admin only, no department exception
create policy "employee_sensitive_info_admin" on employee_sensitive_info for all using (is_admin());

-- Company policies: everyone logged in can read (for onboarding docs), admin writes
create policy "company_policies_read" on company_policies for select to authenticated using (true);
create policy "company_policies_write" on company_policies for all using (is_admin());

-- Deposit settings: admin only
create policy "deposit_settings_admin" on deposit_settings for all using (is_admin());

-- Employee deposits: scoped like other employee-linked tables
create policy "employee_deposits_all" on employee_deposits for all
  using (is_admin() or exists (
    select 1 from employees e where e.employee_id = employee_deposits.employee_id
    and e.department = my_department()
  ));

-- =====================================================================
-- 18. Recruitment Module
-- =====================================================================

create table if not exists job_listings (
  id bigint generated always as identity primary key,
  serial text not null unique,
  department text references departments(name) on update cascade on delete set null,
  designation text,
  job_description_title text,
  job_description_text text,
  offered_fixed_salary numeric not null default 0,
  offered_variable_salary numeric not null default 0,
  max_fixed_salary numeric not null default 0,
  max_variable_salary numeric not null default 0,
  platforms_tagged jsonb not null default '[]'::jsonb,
  listing_date date not null default current_date,
  status text not null default 'open' check (status in ('open', 'filled', 'inactive')),
  hired_date date,
  inactive_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists candidates (
  id bigint generated always as identity primary key,
  serial text not null unique,
  first_name text not null,
  last_name text,
  phone text,
  email text,
  source text not null default 'Indeed' check (source in ('Indeed', 'OLX', 'Referral', 'Walk-in', 'LinkedIn', 'Other')),
  source_details text,
  interview_date date,
  cv_url text,
  expected_fixed_salary numeric,
  expected_variable_salary numeric,
  current_salary numeric,
  status text not null default 'active' check (status in ('active', 'talent_pool', 'rejected', 'hired')),
  hard_reject_reason text check (hard_reject_reason in ('Language', 'No-show', 'Not Competent', 'Salary Mismatch', 'Other')),
  hard_reject_notes text,
  public_token uuid not null default gen_random_uuid() unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists candidate_job_mapping (
  id bigint generated always as identity primary key,
  candidate_id bigint not null references candidates(id) on delete cascade,
  job_listing_id bigint not null references job_listings(id) on delete cascade,
  stage text not null default 'applied' check (stage in ('applied', 'interview_scheduled', 'interview_completed', 'offered', 'accepted', 'talent_pool', 'rejected')),
  stage_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (candidate_id, job_listing_id)
);

create table if not exists interview_evaluations (
  id bigint generated always as identity primary key,
  candidate_id bigint not null references candidates(id) on delete cascade,
  interviewer_name text not null,
  ratings jsonb not null default '{}'::jsonb,
  overall_score numeric not null default 0,
  expected_salary numeric,
  current_salary numeric,
  recommendation text check (recommendation in ('strongly_hire', 'hire', 'talent_pool', 'reject')),
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists offers (
  id bigint generated always as identity primary key,
  candidate_id bigint not null references candidates(id) on delete cascade,
  job_listing_id bigint not null references job_listings(id) on delete cascade,
  offered_fixed_salary numeric not null default 0,
  offered_variable_salary numeric not null default 0,
  revision_history jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'sent', 'negotiating', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table job_listings enable row level security;
alter table candidates enable row level security;
alter table candidate_job_mapping enable row level security;
alter table interview_evaluations enable row level security;
alter table offers enable row level security;

create policy "job_listings_read" on job_listings for select to authenticated using (true);
create policy "job_listings_write" on job_listings for all to authenticated using (is_admin());

create policy "candidates_read" on candidates for select to authenticated using (true);
create policy "candidates_write" on candidates for all to authenticated using (is_admin());

create policy "candidate_job_mapping_read" on candidate_job_mapping for select to authenticated using (true);
create policy "candidate_job_mapping_write" on candidate_job_mapping for all to authenticated using (is_admin());

create policy "interview_evaluations_read" on interview_evaluations for select to authenticated using (true);
create policy "interview_evaluations_write" on interview_evaluations for all to authenticated using (is_admin());

create policy "offers_read" on offers for select to authenticated using (true);
create policy "offers_write" on offers for all to authenticated using (is_admin());

-- The interview sheet is served by the server: /api/interview/<token> checks
-- the token and hands over the one candidate it names, with the service key.
-- The anon role has nothing here.
--
-- It used to have the lot. The policy was written `using (true)` while its
-- own comment said the token decided the row, so anybody with the public
-- anon key could read every candidate in the book - names, emails, phone
-- numbers, the CV paths, the salary expectations, the rejection notes - and
-- the token of every candidate, which is the secret the interview link is
-- made of. Do not give anon a rule on this module.

-- =====================================================================
-- 19. Marketing Spend Tracking
-- =====================================================================
create table if not exists marketing_spend (
  id bigint generated always as identity primary key,
  job_listing_id bigint not null references job_listings(id) on delete cascade,
  platform text not null check (platform in ('Indeed', 'OLX', 'LinkedIn', 'Instagram', 'Newspaper', 'Other')),
  amount numeric not null default 0,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);


-- =====================================================================
-- 20. Maintenance Module (Maintenance POCs, Jobs, Quotes, Audit)
-- =====================================================================

create table maintenance_pocs (
  id bigint generated always as identity primary key,
  name text not null,
  speciality text not null,
  contact_primary text,
  contact_alternate text,
  reference text,
  notes text,
  star_rating int default 5 check (star_rating between 1 and 5),
  attachment_url text,
  created_at timestamptz default now()
);

create table maintenance_jobs (
  id text primary key,
  asset_serial text,
  service_type text,
  priority text default 'normal',
  status text default 'pending_approval' check (status in ('pending_approval', 'approved', 'assigned', 'awaiting_poc', 'in_repair', 'awaiting_quote', 'completed')),
  issues jsonb default '[]'::jsonb,
  comments text,
  requested_by text,
  requested_at timestamptz default now(),
  assigned_poc_id bigint references maintenance_pocs(id) on update cascade on delete set null,
  completion_note text,
  completion_cost numeric,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table job_quotes (
  id bigint generated always as identity primary key,
  job_id text references maintenance_jobs(id) on delete cascade,
  vendor_name text,
  quote_type text check (quote_type in ('material', 'parts', 'labour', 'overall')),
  cost numeric,
  estimated_delivery text,
  status text default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz default now()
);

create table maintenance_audit_logs (
  id bigint generated always as identity primary key,
  job_id text references maintenance_jobs(id) on delete cascade,
  actor_name text,
  action text,
  details text,
  created_at timestamptz default now()
);

alter table maintenance_pocs enable row level security;
alter table maintenance_jobs enable row level security;
alter table job_quotes enable row level security;
alter table maintenance_audit_logs enable row level security;

create policy "maintenance_pocs_admin" on maintenance_pocs for all using (is_admin());
create policy "maintenance_pocs_read" on maintenance_pocs for select using (true);

create policy "maintenance_jobs_admin" on maintenance_jobs for all using (is_admin());
create policy "maintenance_jobs_read" on maintenance_jobs for select using (true);

create policy "job_quotes_admin" on job_quotes for all using (is_admin());

create policy "maintenance_audit_admin" on maintenance_audit_logs for all using (is_admin());
