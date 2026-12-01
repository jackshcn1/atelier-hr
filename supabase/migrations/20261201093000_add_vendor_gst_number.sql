-- A supplier's GST number.
--
-- The supplier list held no GST number at all, so there was nowhere to keep
-- one and nothing to show. The number is a fact about the supplier, so it
-- belongs on the supplier's own row — and it is entered on the Suppliers
-- page, which is where a supplier is added and edited.
--
-- It is optional: most suppliers on the list have never had one typed in, and
-- a blank is better than a made-up number.
ALTER TABLE public.vendors
    ADD COLUMN IF NOT EXISTS gst_number TEXT;

COMMENT ON COLUMN public.vendors.gst_number IS
  'The supplier''s GST registration number, as typed in on the Suppliers page.';
