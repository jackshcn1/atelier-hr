-- The three fields the details sticker carries.
--
-- The owner (22 Dec 2026): *"Label 2 (optional for ones where we don't have
-- the details in the box) 1. Net Weight (mandatory — pre-set inside petpooja
-- for the product — editable if required) 2. Ingredients (optional — pre-set
-- inside petpooja for the product — editable if required) 3. Nutritional
-- Information (optional — pre-set inside Petpooja for the product — editable if
-- required)"*.
--
-- So the barcode book carries what Petpooja holds about the item, and the page
-- pre-fills the details sticker from it. The employee may still type over any
-- of it.
--
-- The ingredients and the nutrition come from the item's own `nutrition` block
-- in Petpooja. The net weight comes from the pack size in the item's name,
-- because Petpooja's item master keeps no net-weight field of its own.

alter table stock_barcodes
  add column if not exists ingredients text,
  add column if not exists nutrition text,
  add column if not exists net_weight text;
