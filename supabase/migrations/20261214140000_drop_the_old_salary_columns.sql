-- =====================================================================
-- Migration: The old salary columns are dropped
-- Created: 2026-12-14
-- =====================================================================
--
-- **This migration must not be applied before the app that reads the salary
-- from `employee_salary` is the one being served.** The four places the
-- deployed app reads these columns — the payroll sheet, the documents page,
-- the master variable-pay policy and the variable-pay sheet — would come up
-- empty, and the employee pages would show a salary of zero. Wait for the
-- deploy, then run this.
--
-- The salary was moved out of the employee's own record on 14 December 2026.
-- The reason is in `20261214120000_salary_leaves_the_employee_record.sql`:
-- the rule that let a colleague's record be read let the salary be read with
-- it, so anybody who could see a person could see what they were paid — on
-- the screen and through the API.
--
-- While the two copies were both live, the database kept them in step
-- (`20261214130000_salary_stays_in_step.sql`). Now that the app reads the
-- salary from the table of its own, the copy on the employee's record has
-- nothing left to do, and it is the last place the salary is readable by
-- anybody who may read an employee.
--
-- **Three things go, in this order:**
--
--   1. The snapshot function reads the pool from `employee_salary` now, so
--      the attainment snapshot is unchanged by the drop.
--   2. The two triggers and the function that kept the copies in step —
--      they name the columns.
--   3. The guard on the columns — it guarded columns that are no longer
--      there. Writing a salary is `edit_salary`, and the table of its own
--      asks for that power.
--
-- The columns themselves go last, and after them the employee's own record
-- carries no salary at all.

-- ---------------------------------------------------------------------
-- 1. The attainment snapshot reads the pool from the table of its own
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_variable_pay_snapshot(p_period_id bigint, p_generated_by text DEFAULT 'system'::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
declare
  v_period public.variable_pay_periods;
  v_emp record;
  v_metric jsonb;
  v_inputs jsonb;
  v_rows integer := 0;
  v_period_start date;
  v_period_end date;
  v_actual numeric;
  v_target numeric := 0;
  v_floor numeric;
  v_ceiling numeric;
  v_weight numeric;
  v_type text;
  v_direction text;
  v_attainment numeric := 0;
  v_weight_frac numeric := 0;
  v_payout numeric := 0;
  v_pool numeric;
  v_source_type text;
  v_source_filename text;
  v_source_detail jsonb;
begin
  select * into v_period from public.variable_pay_periods where id = p_period_id;
  if v_period is null then
    raise exception 'Period % not found', p_period_id;
  end if;

  v_period_start := v_period.period_start;
  v_period_end := v_period.period_end;

  -- Clear any previous snapshot for this period so this is a clean rebuild.
  delete from public.variable_pay_snapshot where period_id = p_period_id;

  -- One pass per employee who has a scheme. Employees with no variable salary
  -- pool are included on purpose: their attainment percentages are still
  -- meaningful, and excluding them would hide them from the admin dashboard
  -- and drop them out of any closed cycle's history.
  for v_emp in
    select e.employee_id,
           e.name,
           e.variable_pay_scheme,
           coalesce(s.current_variable_salary, 0) as pool
    from public.employees e
    left join public.employee_salary s on s.employee_id = e.employee_id
    where e.deleted_at is null
      and e.variable_pay_scheme is not null
    order by e.employee_id
  loop
    for v_metric in
      select m
      from public.variable_pay_schemes s,
           lateral jsonb_array_elements(s.metrics) m
      where s.name = v_emp.variable_pay_scheme
        and s.is_active = true
    loop
      v_weight    := coalesce((v_metric->>'weight')::numeric, 0);
      v_target    := coalesce((v_metric->>'target')::numeric, 0);
      v_floor     := nullif(v_metric->>'floor', '')::numeric;
      v_ceiling   := nullif(v_metric->>'ceiling', '')::numeric;
      v_type      := coalesce(v_metric->>'type', 'binary');
      v_direction := coalesce(v_metric->>'direction', 'higher');
      v_pool      := v_emp.pool;
      v_actual    := 0;
      v_attainment := 0;
      v_payout    := 0;
      v_source_type := null;
      v_source_filename := null;
      v_source_detail := '{}'::jsonb;

      -- Individual metrics prefer this employee's own row; team metrics
      -- (employee_id is null) are the fallback for everyone on the scheme.
      -- These must be scalar targets — selecting several columns into one
      -- jsonb variable silently yields nulls.
      select mi.actual_value, mi.source_type, mi.source_filename, mi.source_detail
        into v_actual, v_source_type, v_source_filename, v_source_detail
      from public.variable_metric_inputs mi
      where mi.period_id = p_period_id
        and mi.metric_id = v_metric->>'id'
        and (mi.employee_id = v_emp.employee_id or mi.employee_id is null)
      order by (mi.employee_id is not null) desc
      limit 1;

      if not found then
        v_actual := 0;
        v_source_type := null;
        v_source_filename := null;
        v_source_detail := '{}'::jsonb;
      else
        v_actual := coalesce(v_actual, 0);
        v_source_detail := coalesce(v_source_detail, '{}'::jsonb);
      end if;

      -- Attainment mirrors lib/variablePayCalculator.js exactly.
      if v_type = 'binary' then
        if v_direction = 'higher' then
          v_attainment := case when v_actual >= v_target then 1.0 else 0.0 end;
        else
          v_attainment := case when v_actual <= v_target then 1.0 else 0.0 end;
        end if;
      else
        if v_direction = 'higher' then
          if v_floor is not null and v_actual < v_floor then
            v_attainment := 0.0;
          else
            v_attainment := case
              when v_ceiling is not null and v_actual > v_ceiling then v_ceiling / nullif(v_target, 0)
              else v_actual / nullif(v_target, 0)
            end;
          end if;
        else
          if v_floor is not null and v_actual > v_floor then
            v_attainment := 0.0;
          else
            v_attainment := case
              when v_ceiling is not null and v_actual < v_ceiling then v_target / nullif(v_ceiling, 0)
              else case when v_actual > 0 then v_target / v_actual else 1.0 end
            end;
          end if;
        end if;
      end if;

      -- Mirror lib/variablePayCalculator.js exactly, including its two-step
      -- rounding: attainment to 4dp, then earned-weight-fraction to 4dp, and
      -- only then multiplied by the pool. Rounding in one step instead would
      -- drift by a rupee against the live dashboard.
      v_attainment := round(v_attainment * 10000) / 10000;
      v_weight_frac := round(v_attainment * v_weight * 10000) / 10000;
      v_payout := round(v_weight_frac * v_pool);

      insert into public.variable_pay_snapshot (
        period_id, employee_id, scheme_name, scheme_display_name,
        metric_id, metric_name, metric_type, metric_direction, metric_scope, metric_unit,
        weight, target_value, floor_value, ceiling_value,
        actual_value, attainment_rate, attainment_pct, payout_amount, variable_pool,
        source_type, source_filename, source_detail, generated_by
      ) values (
        p_period_id, v_emp.employee_id, v_emp.variable_pay_scheme,
        (select s.display_name from public.variable_pay_schemes s where s.name = v_emp.variable_pay_scheme),
        v_metric->>'id', v_metric->>'name', v_type, v_direction, v_metric->>'scope', v_metric->>'unit',
        v_weight, v_target, v_floor, v_ceiling,
        v_actual, v_attainment, round(v_attainment * 1000) / 10, v_payout, v_pool,
        v_source_type, v_source_filename, v_source_detail, p_generated_by
      );
      v_rows := v_rows + 1;
    end loop;
  end loop;

  update public.variable_pay_periods
    set snapshot_at = now(),
        snapshot_generated_by = p_generated_by
    where id = p_period_id;

  return v_rows;
end;
$function$;

-- ---------------------------------------------------------------------
-- 2. The two copies are no longer kept in step — they are one copy now
-- ---------------------------------------------------------------------
drop trigger if exists employee_salary_sync on public.employee_salary;
drop trigger if exists employees_salary_sync on public.employees;
drop function if exists public.sync_employee_salary();

-- ---------------------------------------------------------------------
-- 3. The guard on the columns goes with the columns
-- ---------------------------------------------------------------------
drop trigger if exists employees_salary_guard on public.employees;
drop function if exists public.guard_salary_columns();

-- ---------------------------------------------------------------------
-- 4. The columns themselves
-- ---------------------------------------------------------------------
alter table public.employees drop column if exists current_fixed_salary;
alter table public.employees drop column if exists current_variable_salary;

comment on table public.employee_salary is
  'What each employee is paid. Read by a super admin, and by the person whose salary it is.';

notify pgrst, 'reload schema';
