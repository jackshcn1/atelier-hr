-- =====================================================================
-- Migration: Replace every interview token
-- Created: 2026-12-14
-- =====================================================================
--
-- Every candidate's token was readable by anybody with the public key — the
-- policy that let it was `using (true)` — so **every interview link that has
-- ever been sent out has to be treated as read by somebody.** There is no way
-- to tell which, so they are all replaced.
--
-- The recruiter's page reads the token from the candidate's own row, so the
-- links it copies from now on are the new ones. A link sent out before this
-- will say the record has expired, and it should be sent again.
--
-- **The anon key's access goes in the same push** — the migration that
-- follows takes it away, and it was applied on the live database in the same
-- run. So these tokens are the first ones that are actually private.
--
-- No candidate is scheduled for an interview at the time of writing, so
-- nothing is lost by this.

update public.candidates
   set public_token = gen_random_uuid(),
       updated_at = now();
