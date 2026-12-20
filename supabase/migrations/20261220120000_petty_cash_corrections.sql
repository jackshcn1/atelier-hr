-- The corrections to the petty cash float.
--
-- The float is the cash in the drawer, and a mistake in it is corrected by an
-- administrator: the amount, the date, who it was paid to, what it was for,
-- the category, how it was paid and the receipt reference.
--
-- **Every correction is written down here**, and so is every entry that was
-- taken out of the float. A removed entry has no row left in the ledger to
-- carry the note, so the record of it lives here — which is what lets the
-- drawer be counted against the float and the two agree.
--
-- The correction says what was changed, who changed it and why. The name is
-- on the row, so it reads the same way in a year as it does today.

create table if not exists public.petty_cash_corrections (
  id uuid primary key default gen_random_uuid(),

  -- The entry it was about. **A removed entry is gone from the ledger**, so
  -- this is a pointer and not a foreign key that holds it there.
  entry_id uuid,

  -- The voucher the entry carried, kept so the record reads on its own.
  voucher_no text,

  -- What was done: 'corrected' or 'removed'.
  action text not null,

  -- Which field changed, and what it was before and what it is now.
  -- A removal has no field and carries the entry's own figures instead.
  field text,
  old_value text,
  new_value text,

  -- The entry as it was, for a removal — what was taken out of the float.
  removed_amount numeric,
  removed_date date,
  removed_description text,
  removed_vendor_name text,

  -- Why it was done. The reason a removal carries is asked for; a correction
  -- may leave it empty.
  reason text,

  -- Who did it, and when.
  created_by uuid references auth.users(id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now()
);

comment on table public.petty_cash_corrections is
  'Every correction to the petty cash float, and every entry taken out of it.';

create index if not exists petty_cash_corrections_entry_idx
  on public.petty_cash_corrections (entry_id);

create index if not exists petty_cash_corrections_created_idx
  on public.petty_cash_corrections (created_at desc);

-- ── The row-level security ─────────────────────────────────────────────────
--
-- **Everybody who may open the petty cash page may read the record** — the
-- corrections are on the ledger, and the removed entries are on it too.
-- **Only an administrator may write one.**
alter table public.petty_cash_corrections enable row level security;

drop policy if exists petty_cash_corrections_select on public.petty_cash_corrections;
create policy petty_cash_corrections_select on public.petty_cash_corrections
  for select to authenticated
  using (is_admin() or has_permission('enter_bills'));

drop policy if exists petty_cash_corrections_insert on public.petty_cash_corrections;
create policy petty_cash_corrections_insert on public.petty_cash_corrections
  for insert to authenticated
  with check (is_admin());

-- **A correction is not taken back.** The record of what was done stays.
revoke update, delete on public.petty_cash_corrections from authenticated;

notify pgrst, 'reload schema';
