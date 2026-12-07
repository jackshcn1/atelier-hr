-- The GST rate moves onto the line.
--
-- The rate belongs to the line, not to the quote: a quote of bakery at 5% and
-- canned juice at 12% carries two rates, and the tax at the bottom breaks out
-- by rate. The owner knows a product's price as an MRP — tax included — and
-- the tax type of the product; the rate before the tax is worked out from the
-- two.
--
-- So `quote_lines` gains a rate of its own, and the rate on the quote row
-- goes: one place for each thing.

alter table public.quote_lines
  add column if not exists tax_rate numeric(6,3) not null default 5;

comment on column public.quote_lines.tax_rate is
  'The GST rate this line is charged at, as a percentage (5 for 5%). The rate before the tax is worked out from the MRP and this.';

alter table public.quotes drop column if exists tax_rate;

-- The tax on the quote row is now the sum over the rates on its lines.
comment on column public.quotes.cgst is
  'The CGST on the whole quote — the sum of every rate''s half. The lines carry the breakdown.';
comment on column public.quotes.sgst is
  'The SGST on the whole quote — the sum of every rate''s half. The lines carry the breakdown.';
