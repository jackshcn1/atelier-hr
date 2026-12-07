-- A quote can be revised, and it can be cancelled.
--
-- **A revision is a new version of the same quote.** The master keeps the
-- number `PI/ATL-054/Dec26`, and each revision takes `-1`, `-2`, ... after the
-- serial: `PI/ATL-054-1/Dec26`. Only the master takes a number from the
-- counter — a revision reuses its master's serial, so a number is never
-- handed out twice.
--
-- **The month and year are locked at creation.** `number_month` is written once,
-- when the quote is raised, and every revision copies it: a quote raised in
-- December 2026 and revised in January 2027 still reads `PI/ATL-054-3/Dec26`.
--
-- **A cancelled quote stays on the book** with its status showing. It is not
-- deleted — a quote that has been sent to a customer must never vanish.

alter table public.quotes
  add column if not exists version integer not null default 0,
  add column if not exists master_id uuid references public.quotes(id) on delete cascade,
  add column if not exists status text not null default 'active',
  add column if not exists number_month text not null default '',
  add column if not exists revised_at timestamptz,
  add column if not exists revised_by text;

comment on column public.quotes.version is
  '0 for the quote itself; 1, 2, ... for each revision of it.';
comment on column public.quotes.master_id is
  'The quote this one revises. Null on the quote itself.';
comment on column public.quotes.status is
  'active or cancelled. A cancelled quote stays on the book.';
comment on column public.quotes.number_month is
  'The month and year the number carries, locked when the quote was raised: Dec26.';

-- The status is one of two words, and the version counts up from the master.
alter table public.quotes drop constraint if exists quotes_status_check;
alter table public.quotes add constraint quotes_status_check check (status in ('active', 'cancelled'));

-- The month and year a quote's number carries, worked out from the day it was
-- raised. It is written once and never changed again.
--
-- The month is written the way `monthTag()` in `lib/quotes.js` writes it —
-- `Dec26`, not `DEC26` — so a number and the month locked beside it always
-- read the same way.
update public.quotes
   set number_month = substr(to_char(quote_date, 'Mon'), 1, 3)
        || right(cast(extract(year from quote_date) as int)::text, 2)
 where number_month = ''
    or number_month <> substr(to_char(quote_date, 'Mon'), 1, 3)
         || right(cast(extract(year from quote_date) as int)::text, 2);

create index if not exists quotes_master_idx on public.quotes (master_id, version);

-- The version the next revision of a quote will carry.
--
-- The number of the revision is the master's serial, the version, and the
-- master's month — so the month never moves, however late the revision is.
create or replace function public.next_quote_version(p_master_id uuid)
returns integer as $$
  select coalesce(max(version), 0) + 1
    from public.quotes
   where id = p_master_id or master_id = p_master_id;
$$ language sql security definer;

comment on function public.next_quote_version(uuid) is
  'The version number the next revision of a quote will carry.';
