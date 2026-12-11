-- 20261212140000_asset_audit_field.sql
--
-- **Which field changed, in words the database can be asked about.**
--
-- The asset register's change history used to carry only a *note*: the field's
-- label, unless the person typed a note of their own — and then the field was
-- lost entirely. So a change to the status could not be told apart from a
-- change to the brand, and the logbook could not say when an asset's status
-- changed.
--
-- The field's own name is now written down beside the note. **The note stays
-- the note** — it is the person's own words — and the field is the fact, kept
-- beside it.
--
-- Nothing is backfilled: the register's history was empty, and a row written
-- before this column existed cannot honestly be given a field it never
-- recorded.

alter table public.asset_audit_log
  add column if not exists field text;

comment on column public.asset_audit_log.field is
  'The name of the field that changed (status, brand, location, …). Null when the row records something other than a field change.';
