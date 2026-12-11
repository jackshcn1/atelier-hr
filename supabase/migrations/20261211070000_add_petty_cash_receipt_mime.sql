-- What kind of file a petty cash receipt is.
--
-- The receipt is a photograph or a PDF, and the printable voucher shows the
-- receipt on the sheet — which it can only do if it knows which of the two it
-- is. So the kind of file is written down when it is uploaded, and read back
-- when the voucher is printed.

alter table public.petty_cash_ledger
  add column if not exists receipt_mime text;

comment on column public.petty_cash_ledger.receipt_mime is
  'What kind of file the receipt is — image/jpeg, image/png or application/pdf. Written when the receipt is uploaded.';
