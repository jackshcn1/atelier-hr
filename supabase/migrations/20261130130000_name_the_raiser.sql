-- Who raised the job.
--
-- One job was raised from the asset page before the page learned to name the
-- person, so it says **where** it was raised from instead of **who** raised
-- it: "Signed in from the asset page". The job and its first history line
-- carried that phrase.
--
-- The job was raised on the owner's own account — every other change to that
-- job on that day was made by the same person — so the record is put right
-- with their name. Only rows carrying that old phrase are touched; nothing
-- else is changed, and a row that already names somebody is left alone.

update maintenance_jobs
   set requested_by = 'ateliernextplate@gmail.com'
 where requested_by = 'Signed in from the asset page';

update maintenance_audit_logs
   set user_name = 'ateliernextplate@gmail.com'
 where user_name = 'Signed in from the asset page';
