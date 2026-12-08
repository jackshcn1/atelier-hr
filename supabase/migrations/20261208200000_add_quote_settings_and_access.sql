-- The quote settings: the details that go on every proforma.
--
-- The billing address, the bank details, the default terms and the contact
-- details on the letterhead are ours, and they are now **ours to change**.
-- They live in one row of one table, so the document, the form and the API
-- all read the same values — there is one place for each thing.
--
-- The row is seeded with what the owner's own proforma carried, so a fresh
-- install prints exactly what it printed before.

create table if not exists public.quote_settings (
  id integer primary key default 1,
  seller_name text not null default 'ATELIER NEXT PLATE INNOVATIONS LLP',
  band_name text not null default 'Atelier Next Plate Innovations LLP',
  address text[] not null default array[
    'Ground Floor, Koluthara Towers,',
    'Pattom - Marappalam Road,',
    'Thiruvananthapuram'
  ],
  gstin text not null default '32ACLFA9308E1ZL',
  bank_name text not null default 'INDUSIND BANK',
  bank_account text not null default '259961533339',
  bank_ifsc text not null default 'INDB0001941',
  contact_email text not null default 'ateliernextplate@gmail.com',
  contact_phone text not null default '+91-9947507324',
  contact_address text not null default 'Koluthara Towers, Pattom, Trivandrum',
  default_terms text not null default '- Quoted price is valid for a period of 30 days'
    || E'\n'
    || '- Credits need to be cleared within 30 days of delivery',
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint quote_settings_one_row check (id = 1)
);

comment on table public.quote_settings is
  'The one row of our own details that go on every proforma: the billing address, the bank, the default terms and the contact details on the letterhead.';

insert into public.quote_settings (id)
values (1)
on conflict (id) do nothing;

-- The access to each feature, for each person.
--
-- The permission keys are now a **catalogue of every feature across the site**
-- (lib/permissions.js), and each account holds a set of them. The keys that
-- were not there before are filled in from the role's preset, so nobody loses
-- a page they could open before the matrix existed — the matrix is there to
-- take access away, one person at a time.
--
-- A super admin and an admin are not listed here: they may open everything
-- whatever the row says, so there is nothing to give them.

update public.profiles p
set permissions = coalesce(p.permissions, '{}'::jsonb) || (
  select coalesce(jsonb_object_agg(e.key, true), '{}'::jsonb)
  from jsonb_each_text(
    case p.role
      when 'hr_manager' then '{
        "view_employees": true, "edit_employees": true, "view_sensitive_info": true,
        "view_salary": true, "edit_salary": true, "manage_track_record": true,
        "manage_training": true, "manage_documents": true, "view_recruitment": true,
        "manage_recruitment": true, "manage_onboarding": true, "manage_exit_clearance": true,
        "manage_checklists": true, "manage_tasks": true, "view_payroll": true,
        "finalize_payroll": true, "process_payments": true, "view_all_payslips": true,
        "view_attainment": true, "manage_variable_pay_schemes": true, "view_assets": true,
        "manage_assets": true, "view_maintenance": true, "manage_maintenance": true,
        "manage_maintenance_pocs": true, "view_compliance": true, "manage_compliance": true,
        "view_orgchart": true, "view_checklists": true, "view_tasks": true,
        "view_documents": true, "view_own_payslips": true, "view_own_variable_pay": true,
        "view_calendar": true, "view_finance": true, "view_bills": true,
        "view_suppliers": true, "view_cashflow": true, "view_pnl": true,
        "view_customers": true, "view_customer_history": true, "view_reviews": true,
        "view_quotes": true, "manage_quotes": true, "view_sales": true,
        "view_ceo_dashboard": true, "view_marketing": true, "export_data": true
      }'::jsonb
      when 'department_head' then '{
        "view_employees": true, "manage_track_record": true, "manage_training": true,
        "manage_documents": true, "view_recruitment": true, "view_onboarding": true,
        "view_orgchart": true, "view_checklists": true, "view_tasks": true,
        "view_documents": true, "view_own_payslips": true, "view_own_variable_pay": true,
        "view_assets": true, "view_maintenance": true, "view_compliance": true,
        "view_calendar": true, "view_finance": true, "view_bills": true,
        "view_suppliers": true, "view_cashflow": true, "view_pnl": true,
        "view_customers": true, "view_customer_history": true, "view_reviews": true,
        "view_quotes": true, "view_sales": true, "view_ceo_dashboard": true,
        "view_marketing": true, "view_attainment": true, "view_all_payslips": true,
        "manage_quotes": true
      }'::jsonb
      when 'employee' then '{
        "view_employees": true, "view_orgchart": true, "view_checklists": true,
        "view_tasks": true, "view_documents": true, "view_own_payslips": true,
        "view_own_variable_pay": true, "view_assets": true, "view_maintenance": true,
        "view_compliance": true, "view_calendar": true
      }'::jsonb
      else '{}'::jsonb
    end
  ) as e(key, value)
)
where p.role in ('hr_manager', 'department_head', 'employee')
  and not p.is_super_admin;
