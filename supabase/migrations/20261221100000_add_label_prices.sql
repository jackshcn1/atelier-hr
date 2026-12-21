-- The two prices a label carries.
--
-- Petpooja prices every item more than once: once for the outlet, and again
-- for the delivery apps — and the apps' number is the higher one, because the
-- MRP is set high for them. So a label needs both:
--
--   outlet_price — what the outlet charges. Petpooja's base price.
--   mrp          — the price on Swiggy and Zomato. What the item is listed at
--                  elsewhere, and what the owner sells below.
--
-- Both live on the barcode book, because the book is already "the code and
-- what it stands for" — and the code and the prices are the same row of
-- Petpooja's menu.
--
-- The category is here too: the search that finds an item offers it under
-- its category, which is how the person finds the right one.
--
-- The columns are added with a default of NULL so that a code that has not
-- been re-read from Petpooja keeps whatever it had. **Nothing is overwritten
-- with a blank.**
ALTER TABLE public.stock_barcodes
  ADD COLUMN IF NOT EXISTS outlet_price numeric,
  ADD COLUMN IF NOT EXISTS mrp numeric,
  ADD COLUMN IF NOT EXISTS menu_category text;

COMMENT ON COLUMN public.stock_barcodes.outlet_price IS
  'What the outlet charges for this item — Petpooja''s base price.';
COMMENT ON COLUMN public.stock_barcodes.mrp IS
  'The price the item is listed at on the delivery apps, which is set higher. Shown as the MRP on a label.';
COMMENT ON COLUMN public.stock_barcodes.menu_category IS
  'The Petpooja menu category the item sits in — Plain Cakes, Quick Bites and so on.';
