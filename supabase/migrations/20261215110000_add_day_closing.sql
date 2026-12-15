-- The day closing — what the outlet closed on, and what was left over.
--
-- The employee closes the day in Petpooja: they open the till with the
-- opening float, and at the end of the day they count the notes and type the
-- card total. Petpooja then says what the system expected against what was
-- counted, and names the difference. **That page is the record** — so this
-- table is a read-back of it, not a second closing done elsewhere.
--
-- Three tables:
--
--   day_closings               one row per closed day
--   day_closing_notes         the thread on a day — what a biller saw, and
--                              what it accounts for
--   owner_complimentary_bills the owner's own bills, which close under Cash
--                              in Petpooja even though nobody paid for them
--
-- **Two closings can fall on the same date.** The outlet was closing twice a
-- day for a few days while the habit was being learned, so the date is a
-- label and Petpooja's own number for the day is the key.
--
-- **The gap is never netted away silently.** The gross gap, the owner's
-- complimentary line and the gap that is left over are three separate
-- numbers, and all three are kept — because a day that looks tidy only
-- because the money was quietly written off is not a tidy day.

create table if not exists public.day_closings (
  id uuid primary key default gen_random_uuid(),

  -- Petpooja's own number for the closing. It is the key, because the date
  -- is only a label: the outlet closed twice on 11 December 2026.
  petpooja_id text not null unique,

  -- The day the till was closed, as the outlet writes it.
  closing_date date not null,

  -- When the day was opened and when it was closed.
  day_start_at timestamptz,
  day_end_at timestamptz,

  -- Who opened it and who closed it.
  opened_by text,
  closed_by text,

  -- **The cash.** What the system says should be in the drawer against what
  -- was counted, and the float the drawer was opened with.
  opening_cash numeric(12,2),
  expected_cash numeric(12,2),
  actual_cash numeric(12,2),

  -- **The card.** The system says it took this much on card; the count says
  -- this much was there.
  expected_card numeric(12,2),
  actual_card numeric(12,2),

  -- **The UPI.** What the system took by UPI, read from the day's own detail
  -- because the closing screen does not carry it — and what the owner says
  -- came in, which is the one figure the system cannot know.
  system_upi numeric(12,2),
  actual_upi numeric(12,2),

  -- What the day took, by tender, as Petpooja's detail records it.
  cash_sales numeric(12,2),
  other_cash numeric(12,2),
  card_sales numeric(12,2),
  online_sales numeric(12,2),
  grand_total numeric(12,2),

  -- The bills the day covered.
  invoice_range text,

  -- The notes that were counted: [{note: 500, qty: 9, total: 4500}].
  denominations jsonb not null default '[]'::jsonb,

  -- What Petpooja itself says about the bills the owner gave away. It is
  -- kept so the two can be compared, not so it can be assumed.
  petpooja_complimentary jsonb not null default '{"count":0,"total":0}'::jsonb,

  -- When this row was last read from Petpooja.
  pulled_at timestamptz not null default now(),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.day_closings is
  'One row per day the outlet closed in Petpooja: the cash, card and UPI the system expected against what was counted.';

create index if not exists day_closings_date_idx
  on public.day_closings (closing_date desc);

create index if not exists day_closings_pulled_idx
  on public.day_closings (pulled_at desc);

-- The thread on a day.
--
-- **Anyone may write a note.** The billers are the ones who see the drawer
-- and know what happened, so a note is not a management act — it is the
-- person who was on the floor saying what they saw.
--
-- A note with a kind of 'correction' and an amount says how much of the gap
-- it accounts for, and for which tender. A note without either is simply
-- what somebody saw.
create table if not exists public.day_closing_notes (
  id uuid primary key default gen_random_uuid(),

  closing_id uuid not null references public.day_closings(id) on delete cascade,

  -- 'note' or 'correction'.
  kind text not null default 'note' check (kind in ('note', 'correction')),

  -- The tender a correction is about: 'cash', 'card' or 'upi'. A plain note
  -- has no tender — it is an observation, not an amount.
  tender text check (tender in ('cash', 'card', 'upi')),

  -- What was written down.
  body text not null,

  -- How much of the gap a correction accounts for.
  amount numeric(12,2),

  -- Who wrote it down.
  author_id uuid references auth.users(id) on delete set null,
  author_name text,

  created_at timestamptz not null default now(),

  -- A correction that moves a number must say which number, and by how much.
  constraint day_closing_notes_correction_shape check (
    (kind = 'correction' and tender is not null and amount is not null)
    or (kind = 'note')
  )
);

comment on table public.day_closing_notes is
  'The thread on a closed day: what the billers saw, and what each correction accounts for.';

create index if not exists day_closing_notes_closing_idx
  on public.day_closing_notes (closing_id, created_at desc);

-- The owner's own bills.
--
-- **A bill the owner gives away closes under Cash in Petpooja.** The system
-- says cash came in and the drawer never had it, so the day looks short by
-- exactly that amount. These bills are registered here, and the gap they
-- explain comes off the gap — and the gross gap is still shown, so nothing is
-- quietly written off.
create table if not exists public.owner_complimentary_bills (
  id uuid primary key default gen_random_uuid(),

  -- The bill's own number, as it is on the paper.
  bill_no text not null,

  -- The day the bill belongs to. The day's total is the sum of the bills
  -- dated on it.
  bill_date date not null,

  amount numeric(12,2) not null check (amount > 0),

  note text,

  -- The signed copy. It is a picture of the bill, kept on file in Drive; the
  -- link and the kind of file are here, and the file itself is never named
  -- by the browser.
  receipt_url text,
  receipt_file_id text,
  receipt_mime text,

  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

comment on table public.owner_complimentary_bills is
  'The bills the owner gave away: registered so the day''s cash gap can be read against them.';

create index if not exists owner_complimentary_bills_date_idx
  on public.owner_complimentary_bills (bill_date desc);

create index if not exists owner_complimentary_bills_bill_no_idx
  on public.owner_complimentary_bills (bill_no);

-- The row-level security.
--
-- The day closing is money, so it is not open to everybody: it is the
-- finance pages' own two powers — to look at a day, and to write on it.
alter table public.day_closings enable row level security;
alter table public.day_closing_notes enable row level security;
alter table public.owner_complimentary_bills enable row level security;

drop policy if exists day_closings_select on public.day_closings;
create policy day_closings_select on public.day_closings
  for select to authenticated
  using (is_admin() or has_permission('view_day_closing'));

drop policy if exists day_closings_write on public.day_closings;
create policy day_closings_write on public.day_closings
  for all to authenticated
  using (is_admin() or has_permission('record_day_closing'))
  with check (is_admin() or has_permission('record_day_closing'));

drop policy if exists day_closing_notes_select on public.day_closing_notes;
create policy day_closing_notes_select on public.day_closing_notes
  for select to authenticated
  using (is_admin() or has_permission('view_day_closing'));

drop policy if exists day_closing_notes_insert on public.day_closing_notes;
create policy day_closing_notes_insert on public.day_closing_notes
  for insert to authenticated
  with check (is_admin() or has_permission('record_day_closing'));

drop policy if exists day_closing_notes_update on public.day_closing_notes;
create policy day_closing_notes_update on public.day_closing_notes
  for update to authenticated
  using (is_admin() or has_permission('record_day_closing'))
  with check (is_admin() or has_permission('record_day_closing'));

drop policy if exists day_closing_notes_delete on public.day_closing_notes;
create policy day_closing_notes_delete on public.day_closing_notes
  for delete to authenticated
  using (is_admin() or has_permission('record_day_closing'));

drop policy if exists owner_complimentary_select on public.owner_complimentary_bills;
create policy owner_complimentary_select on public.owner_complimentary_bills
  for select to authenticated
  using (is_admin() or has_permission('view_owner_complimentary'));

drop policy if exists owner_complimentary_insert on public.owner_complimentary_bills;
create policy owner_complimentary_insert on public.owner_complimentary_bills
  for insert to authenticated
  with check (is_admin() or has_permission('manage_owner_complimentary'));

drop policy if exists owner_complimentary_update on public.owner_complimentary_bills;
create policy owner_complimentary_update on public.owner_complimentary_bills
  for update to authenticated
  using (is_admin() or has_permission('manage_owner_complimentary'))
  with check (is_admin() or has_permission('manage_owner_complimentary'));

drop policy if exists owner_complimentary_delete on public.owner_complimentary_bills;
create policy owner_complimentary_delete on public.owner_complimentary_bills
  for delete to authenticated
  using (is_admin() or has_permission('manage_owner_complimentary'));
