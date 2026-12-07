-- Discounts: on a line, or on the bill.
--
-- A discount can be **per item** or **on the total bill** — and it can be
-- written as a **percentage** or as a **value**.
--
-- The two are not the same thing, and the difference matters:
--
--   A **per-item** discount is part of the line's price. It comes off
--   **before the tax**, so the tax is charged on what the customer actually
--   pays for that item. A line carries either a percentage or the price it is
--   being sold at.
--
--   A **discount on the bill** is **after the tax**. It comes off the total,
--   and the GST is charged on the full value. A percentage on the bill is
--   worked out on the **before-tax** amount, and the final total is rounded
--   off — the round-off row says what was added or taken off.
--
-- `quotes.discount_amount` is the discount that was actually applied, so the
-- document prints the figure and not the instruction.

alter table public.quotes
  add column if not exists discount_mode text not null default 'none',
  add column if not exists discount_type text not null default 'value',
  add column if not exists discount_value numeric(14,3),
  add column if not exists discount_amount numeric(14,2) not null default 0;

comment on column public.quotes.discount_mode is
  'none, item or invoice: whether the discount sits on each line or on the bill.';
comment on column public.quotes.discount_type is
  'percent or value: how the discount on the bill is written.';
comment on column public.quotes.discount_value is
  'The percentage, or the amount off the bill.';
comment on column public.quotes.discount_amount is
  'The discount actually applied to the bill, after the tax.';

alter table public.quote_lines
  add column if not exists discount_type text,
  add column if not exists discount_value numeric(14,3);

comment on column public.quote_lines.discount_type is
  'percent or value: how this line''s discount is written.';
comment on column public.quote_lines.discount_value is
  'The percentage, or the price the line is being sold at.';

-- The mode and the type are closed lists, so a typo cannot get into the books.
alter table public.quotes drop constraint if exists quotes_discount_mode_check;
alter table public.quotes add constraint quotes_discount_mode_check
  check (discount_mode in ('none', 'item', 'invoice'));

alter table public.quotes drop constraint if exists quotes_discount_type_check;
alter table public.quotes add constraint quotes_discount_type_check
  check (discount_type in ('percent', 'value'));

alter table public.quote_lines drop constraint if exists quote_lines_discount_type_check;
alter table public.quote_lines add constraint quote_lines_discount_type_check
  check (discount_type is null or discount_type in ('percent', 'value'));
