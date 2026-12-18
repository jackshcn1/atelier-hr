-- The ask, left for the office machine.
--
-- **The machines can only be read from India.** Their own API does not answer
-- from the region the hosted site runs in — the connection times out. So the
-- site cannot read them itself, and a check is asked for here instead: the
-- office machine looks for what was asked for, reads the machines, and writes
-- the answer into the books.
--
-- A request is a small thing: which day, who asked, and whether it has been
-- done. The check that comes out of it is in `day_closing_edc_checks`.

create table if not exists public.day_closing_edc_requests (
  id uuid primary key default gen_random_uuid(),

  -- The day the check is about.
  closing_id uuid not null references public.day_closings(id) on delete cascade,

  -- When it was asked for.
  requested_at timestamptz not null default now(),

  -- Who asked.
  asked_by uuid references auth.users(id) on delete set null,
  asked_by_name text,

  -- When it was done, and what went wrong if it did not work.
  done_at timestamptz,
  error text
);

comment on table public.day_closing_edc_requests is
  'A check of the card machines, asked for on the site and done on the office machine.';

create index if not exists day_closing_edc_requests_open_idx
  on public.day_closing_edc_requests (requested_at)
  where done_at is null;

-- ── The row-level security ─────────────────────────────────────────────────
--
-- **Everybody who may open a day may read the requests** — a day that is
-- waiting for its check says so. **Only an administrator may ask for one.**
alter table public.day_closing_edc_requests enable row level security;

drop policy if exists day_closing_edc_requests_select on public.day_closing_edc_requests;
create policy day_closing_edc_requests_select on public.day_closing_edc_requests
  for select to authenticated
  using (is_admin() or has_permission('view_day_closing'));

drop policy if exists day_closing_edc_requests_insert on public.day_closing_edc_requests;
create policy day_closing_edc_requests_insert on public.day_closing_edc_requests
  for insert to authenticated
  with check (is_admin() or has_permission('check_edc_machines'));

-- **The office machine answers a request with the service key**, which does
-- not go through these rules at all.
revoke insert, update, delete on public.day_closing_edc_requests from authenticated;

notify pgrst, 'reload schema';
