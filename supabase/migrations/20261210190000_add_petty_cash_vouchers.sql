-- The petty cash voucher book.
--
-- Every entry in the petty cash float carries a voucher number:
--
--   EXP0001   an expense — money out of the float
--   CAS0001   a cash entry — money into the float
--
-- Two runs of numbers, one for each kind, so the book reads the way a petty
-- cash book does: the expenses are numbered in one run and the money loaded
-- into the float in another.
--
-- The number is **taken by the database**, not worked out by the page, so two
-- people saving at the same moment cannot end up with the same voucher. The
-- same rule the quote numbers follow.
--
-- A voucher number is never changed and never used twice. The serial is
-- handed out by `next_petty_voucher`, and given back by `release_petty_voucher`
-- only when nothing at all was written.

alter table public.petty_cash_ledger
  add column if not exists voucher_no text;

comment on column public.petty_cash_ledger.voucher_no is
  'The voucher number of this petty cash entry: EXP0001 for an expense, CAS0001 for a cash entry. Taken by the database, never changed.';

-- A number is never used twice, so the column carries a unique index.
create unique index if not exists petty_cash_ledger_voucher_no_key
  on public.petty_cash_ledger (voucher_no)
  where voucher_no is not null;

-- The last number handed out, per kind.
create table if not exists public.petty_cash_counters (
  kind text primary key,
  last_serial integer not null default 0,
  updated_at timestamptz not null default now()
);

comment on table public.petty_cash_counters is
  'The last petty cash voucher serial handed out, per kind. A number is never handed out twice.';

-- The serial, handed out safely.
--
-- Two people can save an entry at the same time, so the number cannot be
-- worked out by the page and written in afterwards — it has to be taken by the
-- database, in one step, or two entries can carry the same voucher.
create or replace function public.next_petty_voucher(p_kind text)
returns integer as $$
declare
  v_next integer;
begin
  insert into public.petty_cash_counters (kind, last_serial)
  values (p_kind, 1)
  on conflict (kind) do update
    set last_serial = public.petty_cash_counters.last_serial + 1,
        updated_at = now()
  returning last_serial into v_next;
  return v_next;
end;
$$ language plpgsql security definer;

-- The number given back, when nothing at all was written.
--
-- Only for a failure that left nothing behind. Once the receipt is in Drive
-- under a number, that number is spent and is not given back.
create or replace function public.release_petty_voucher(p_kind text, p_serial integer)
returns boolean as $$
declare
  v_count integer := 0;
begin
  update public.petty_cash_counters
     set last_serial = last_serial - 1, updated_at = now()
   where kind = p_kind and last_serial = p_serial;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$ language plpgsql security definer;

-- Only the server takes a number. A visitor never does.
revoke execute on function public.next_petty_voucher(text) from anon, authenticated;
revoke execute on function public.release_petty_voucher(text, integer) from anon, authenticated;
