-- A photograph of the thing itself.
--
-- The file lives in the restaurant's own Google Drive, in a folder of its own
-- ("Atelier - Asset photos") — not among the bills, and not among the
-- photographs of finished repair work. The asset keeps the link to it, and the
-- site serves the picture back, so nobody needs a Google account to see it.
--
-- The invoice keeps using `invoice_url`, which was already there.

alter table assets
  add column if not exists photo_url text;
