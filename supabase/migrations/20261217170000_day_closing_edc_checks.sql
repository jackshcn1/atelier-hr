-- The card machines, and what they said about a day.
--
-- The two EDC machines at the counter keep their own list of the payments they
-- took. That list is the only place the money that really came in by card or
-- UPI is written down — Petpooja has no UPI column at all, and the card total
-- in Petpooja is what the cashier typed at day end.
--
-- The owner's instruction:
--
--   *"The total of Card from machine 1 and 2 will attribute to actual card and
--    total of UPI from machine 1 and 2 to UPI. Card will already be populated by
--    the cashier at day end so just verify and flag if there is a mismatch."*
--
-- So a check writes down:
--
--   what the machines took   the card and the UPI of both machines, added up
--   what the cashier wrote   the card figure as it was at day end, kept
--   the difference           the two against each other, so a mismatch is seen
--                            rather than discovered later
--
-- **The cashier's figure is kept, and never overwritten.** A check writes the
-- machines' card total as the day's actual card — that is the money that came
-- in — and the figure the cashier typed is kept beside it, so the day can say
-- that the two disagree and by how much.
--
-- **A check is a row, not a running list.** Each press of the button leaves a
-- row, so the history of what the machines said is there to be read; the day
-- shows the latest one.

create table if not exists public.day_closing_edc_checks (
  id uuid primary key default gen_random_uuid(),

  -- The day the check is about.
  closing_id uuid not null references public.day_closings(id) on delete cascade,

  -- When the machines were read.
  checked_at timestamptz not null default now(),

  -- What the two machines took between them, that day.
  card_total numeric(12,2) not null default 0,
  upi_total numeric(12,2) not null default 0,

  -- Money taken some other way — a prepaid wallet, say. It is counted on its
  -- own and shown, and it is never folded into the card or the UPI.
  other_total numeric(12,2) not null default 0,

  -- What the cashier wrote down for the card at day end, kept as it was.
  cashier_card numeric(12,2),

  -- The two against each other. A difference is a difference.
  card_difference numeric(12,2),

  -- What each machine said, so a day can be read machine by machine.
  machines jsonb not null default '[]'::jsonb,

  -- The payments that were neither card nor UPI, so nothing is quietly lost.
  others jsonb not null default '[]'::jsonb,

  -- Who pressed the button.
  created_by uuid references auth.users(id) on delete set null,
  created_by_name text,

  created_at timestamptz not null default now()
);

comment on table public.day_closing_edc_checks is
  'What the two card machines took on a day, and the cashier''s own card figure beside it.';

comment on column public.day_closing_edc_checks.cashier_card is
  'The card total the cashier wrote down at day end, kept as it was.';

create index if not exists day_closing_edc_checks_closing_idx
  on public.day_closing_edc_checks (closing_id, checked_at desc);

-- ── The row-level security ─────────────────────────────────────────────────
--
-- **Everybody who may open a day may read the checks** — they are part of what
-- the day is saying. **Only an administrator may write one**: the check reads
-- the machines and writes the day's money figures, and that is a
-- administrator's power.
alter table public.day_closing_edc_checks enable row level security;

drop policy if exists day_closing_edc_checks_select on public.day_closing_edc_checks;
create policy day_closing_edc_checks_select on public.day_closing_edc_checks
  for select to authenticated
  using (is_admin() or has_permission('view_day_closing'));

drop policy if exists day_closing_edc_checks_insert on public.day_closing_edc_checks;
create policy day_closing_edc_checks_insert on public.day_closing_edc_checks
  for insert to authenticated
  with check (is_admin());

drop policy if exists day_closing_edc_checks_update on public.day_closing_edc_checks;
create policy day_closing_edc_checks_update on public.day_closing_edc_checks
  for update to authenticated
  using (is_admin())
  with check (is_admin());

drop policy if exists day_closing_edc_checks_delete on public.day_closing_edc_checks;
create policy day_closing_edc_checks_delete on public.day_closing_edc_checks
  for delete to authenticated
  using (is_admin());

-- **The checks are written by the server, on the administrator's behalf.**
revoke insert, update, delete on public.day_closing_edc_checks from authenticated;

-- ── The day's own figures ──────────────────────────────────────────────────
--
-- **The actual card and the actual UPI are written by the check.** The card is
-- what the machines took — the money that came in — and the UPI is the figure
-- the system could not give, and now it can. The cashier's card figure is kept
-- in the check, so it is never lost when the row's own figure moves.
revoke insert, update, delete on public.day_closings from authenticated;
grant update (actual_upi, actual_card) on public.day_closings to authenticated;

notify pgrst, 'reload schema';
