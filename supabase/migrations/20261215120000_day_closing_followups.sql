-- The day closing, taken further: the flag can be lifted, and a variance can
-- be reduced by hand.
--
-- Three things come with this:
--
--   the administrator's mark   a super admin can say a day has been looked at
--                              and accepted — *"give the super admin the option
--                              to lift the flag. We can mark that status as
--                              Admin verified."* **It changes no number.**
--   the hand adjustment       an administrator can reduce a variance by hand,
--                              with a reason, and only after pressing Save
--   the locked-down row       a signed-in employee may write on a closed day
--                              in one place only: the actual UPI
--
-- **The variance is never netted away silently.** The gross variance, what
-- explains it and the variance left over are three separate numbers, and the
-- administrator's mark does not touch any of them — it lifts the flag, not the
-- money.

-- ── The administrator's mark ───────────────────────────────────────────────
--
-- Four columns on the closing itself: when it was marked, by whom, and why.
--
-- **The figures are untouched.** A day that is verified and still says the
-- drawer is short is a day somebody should be able to read the reason for, so
-- the numbers stay exactly as they were.
alter table public.day_closings
  add column if not exists verified_at timestamptz,
  add column if not exists verified_by uuid references auth.users(id) on delete set null,
  add column if not exists verified_by_name text,
  add column if not exists verified_note text;

comment on column public.day_closings.verified_at is
  'When a super administrator looked at this day and lifted the flag.';
comment on column public.day_closings.verified_note is
  'Why the day was accepted, in the administrator''s own words.';

-- ── The hand adjustment ────────────────────────────────────────────────────
--
-- **One row per closing and tender** — the administrator's own figure for
-- that tender. It is a *row*, not a running list, so the amount on it is
-- always the amount in force, and replacing it replaces it.
--
-- The reason is kept with it, because *"if an employee provides a good reason
-- (a bill entered in error or something)"* is the whole point: an
-- adjustment without a reason is a number nobody can read later.
create table if not exists public.day_closing_adjustments (
  id uuid primary key default gen_random_uuid(),

  -- The day the adjustment is about.
  closing_id uuid not null references public.day_closings(id) on delete cascade,

  -- Which tender: 'cash', 'card' or 'upi'.
  tender text not null check (tender in ('cash', 'card', 'upi')),

  -- How much of the variance it accounts for.
  amount numeric(12,2) not null check (amount >= 0),

  -- Why. A number on its own is not an explanation.
  note text,

  -- Who wrote it down.
  created_by uuid references auth.users(id) on delete set null,
  created_by_name text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- One figure per tender per day: the administrator's own amount, and the
  -- amount in force.
  constraint day_closing_adjustments_one_per_tender unique (closing_id, tender)
);

comment on table public.day_closing_adjustments is
  'What an administrator wrote down by hand to reduce a variance, and why.';

create index if not exists day_closing_adjustments_closing_idx
  on public.day_closing_adjustments (closing_id);

-- ── The row-level security ─────────────────────────────────────────────────
--
-- **Everybody who may open a day may read the adjustments** — they are part
-- of what the day is saying. **Only an administrator may write one**: the
-- adjustment is the administrator's own hand, and the owner's rule is that
-- the variance is reduced by somebody who is allowed to.
alter table public.day_closing_adjustments enable row level security;

drop policy if exists day_closing_adjustments_select on public.day_closing_adjustments;
create policy day_closing_adjustments_select on public.day_closing_adjustments
  for select to authenticated
  using (is_admin() or has_permission('view_day_closing'));

drop policy if exists day_closing_adjustments_insert on public.day_closing_adjustments;
create policy day_closing_adjustments_insert on public.day_closing_adjustments
  for insert to authenticated
  with check (is_admin());

drop policy if exists day_closing_adjustments_update on public.day_closing_adjustments;
create policy day_closing_adjustments_update on public.day_closing_adjustments
  for update to authenticated
  using (is_admin())
  with check (is_admin());

drop policy if exists day_closing_adjustments_delete on public.day_closing_adjustments;
create policy day_closing_adjustments_delete on public.day_closing_adjustments
  for delete to authenticated
  using (is_admin());

-- **The adjustments are written by the server, on the administrator's behalf.**
revoke insert, update, delete on public.day_closing_adjustments from authenticated;

-- ── The closed day is the books' own row ───────────────────────────────────
--
-- **A signed-in employee may write on a closed day in one place only: the
-- actual UPI.** That is the figure the system cannot know, and the owner's
-- own: *"Offer the option to enter UPI from the summary view itself… Once
-- entered, only give admin the right to edit or change."*
--
-- Everything else on the row — what the system expected, what was counted, and
-- the administrator's mark — is written by the server or by an administrator,
-- and the column grants say so. The route checks the person as well; these
-- grants are what stop a person writing past the route.
revoke insert, update, delete on public.day_closings from authenticated;
grant update (actual_upi) on public.day_closings to authenticated;

notify pgrst, 'reload schema';
