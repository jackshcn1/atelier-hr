-- =====================================================================
-- Migration: The anon key no longer reaches the recruitment module
-- Created: 2026-12-14
-- =====================================================================
--
-- **This migration must not be applied until the sheet is being served by
-- the server.** The browser used to read and write the candidates itself,
-- with the public anon key; it now asks `/api/interview/<token>`, which
-- checks the token on the server and hands over the one candidate it names.
-- An interview link opened by the *old* page needs the anon key, so
-- applying this before the new code is live breaks a link that has already
-- been sent out.
--
-- Once the sheet is served by the server, the anon key is not needed for
-- the recruitment module at all — and it was never safe:
--
--   candidates_anon_read_token     read every candidate in the book, every
--                                   column, and the token of each of them
--   interview_evaluations_anon_insert
--                                   file an evaluation against anybody,
--                                   whoever's link was never asked for
--
-- The sheet's own link is the authority now, and it is checked on the
-- server. So the two policies go, and the grants that came with them go
-- with them: the anon role may not read a candidate, and may not write an
-- evaluation.
--
-- The `authenticated` role is untouched — the recruiter's own page reads
-- and writes all of this with a signed-in session.

drop policy if exists "candidates_anon_read_token" on public.candidates;

revoke select on public.candidates from anon;

drop policy if exists "interview_evaluations_anon_insert" on public.interview_evaluations;

revoke insert on public.interview_evaluations from anon;

notify pgrst, 'reload schema';
