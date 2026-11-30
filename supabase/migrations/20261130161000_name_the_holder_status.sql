-- "Employee-assigned" was a name that existed on one page and nowhere else.
--
-- The form that closes a maintenance job offered it as an asset status; the
-- register had never heard of it, so an asset closed that way came back as a
-- status the register's own list did not contain.
--
-- There is **one list** now (`lib/assets.js`), and the status a thing is held
-- under is called "With Employee". Anything left over from the old name is
-- put right, so no asset is left speaking a language the register does not
-- know.

update assets
  set status = 'With Employee'
  where status = 'Employee-assigned';
