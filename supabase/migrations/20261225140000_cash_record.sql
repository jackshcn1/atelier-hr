-- The cash record: the balance the owner reads off his bank statement.
--
-- **One row per month, one number.** The owner reads the closing balance off
-- the statement for the month and writes it here — the statement itself stays
-- out of the app, and this is the only bank-side figure that is kept.
--
-- The record's opening balance for a month is the balance written for the
-- month before it, so the months chain: the closing balance of one month is
-- the opening balance of the next. A month whose opening is not on file says
-- so rather than guessing one.
--
-- The owner's own lines — the money the books cannot know about, such as a
-- platform payout or a transfer — live in `cashflow_transactions`, which was
-- already there and was empty.

create table if not exists public.cash_balances (
  id uuid primary key default gen_random_uuid(),
  -- The month the balance is the balance at the end of, as 'YYYY-MM'.
  month text not null,
  -- The balance in the bank accounts at the end of that month.
  balance numeric(14, 2) not null,
  -- Anything the owner wants to remember about the figure.
  note text,
  entered_by uuid references auth.users (id) on delete set null,
  entered_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cash_balances_month_key unique (month)
);

comment on table public.cash_balances is
  'The bank balance the owner enters for each month, one number per month. The statement itself is never imported.';

create index if not exists cash_balances_month_idx on public.cash_balances (month);

-- The page the old one redirects to, and the permissions it reads.
--
-- `view_cashflow` becomes `view_cash_record`: the feature is the Cash record
-- now, and the key is the word the database knows. **Everybody who could open
-- the cashflow page can open this one** — the grant is carried over, not
-- given again.
--
-- The blanket is carried over the same way. It is what every employee starts
-- from, so a new employee would otherwise be created without the answer the
-- old page gave them.
update public.profiles
set permissions = coalesce(permissions, '{}'::jsonb)
  || jsonb_build_object('view_cash_record', coalesce((permissions -> 'view_cashflow')::boolean, false))
where permissions is not null
  and permissions ? 'view_cashflow';

update public.access_settings
set blanket = coalesce(blanket, '{}'::jsonb)
  || jsonb_build_object(
       'view_cash_record', coalesce((blanket -> 'view_cashflow')::boolean, false),
       -- The write side is new, so nobody holds it but the administrators,
       -- who may open everything anyway. The owner grants it from the matrix,
       -- one person at a time, the same way every other power is granted.
       'manage_cash_record', false
     )
where blanket is not null
  and blanket ? 'view_cashflow';
