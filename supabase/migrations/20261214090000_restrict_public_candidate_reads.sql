-- =====================================================================
-- Migration: Take the applicants' personal details off the public key
-- Created: 2026-12-14
-- =====================================================================
--
-- The interview sheet goes to an interviewer who has no account, so the
-- browser that opens it carries the **public anon key** and asks Supabase
-- for the candidate itself. The rule that let it do so was written like
-- this:
--
--   -- 1. Anonymous users can read basic candidate info using the unique public_token
--   create policy "candidates_anon_read_token" on public.candidates for select to anon using (true);
--
-- The comment says the token decides the row, and the code says so too —
-- the sheet asks for one candidate by token. **`using (true)` says every
-- row and every column.** So the anon key read the whole candidate book:
-- names, email addresses, phone numbers, the path of each CV, interview
-- dates, salary expectations, the hard-reject reason and the notes behind
-- it, the status of each application — and the `public_token` of every
-- candidate, which is the secret the interview link is made of.
--
-- The anon key is a public key. It is in the site's own JavaScript, and
-- anyone on the internet can read a table the policy lets it read.
--
-- **This migration takes the personal details away and leaves the sheet
-- working.** The anon role may read only the columns the sheet itself
-- shows, so an interview link already sent out keeps opening, while the
-- phone numbers, the email addresses, the CVs and the notes are closed to
-- everybody who is not signed in. The set of rows is still open to the anon
-- key, and that is closed by the migration that follows, once the browser
-- is out of the data path and the sheet reads through the server.
--
-- The `authenticated` role is not touched: the recruiter's own page reads
-- every one of these columns with a signed-in session.

revoke select on public.candidates from anon;

grant select (id, serial, first_name, last_name, source, interview_date, public_token)
  on public.candidates to anon;

-- Two more policies were the same shape — `to public using (true)` — and
-- both held content that nobody outside the restaurant should read:
--
--   company_policies_read   the company guidelines, the leave policy and
--                            the notice period — whatever has been typed
--                            there, and the moment something is typed there
--                            it is public
--   doc_templates_read      the document templates
--
-- The pages that read them are signed-in pages — the employee's onboarding
-- checklist and the document-template settings — so the read is given to
-- `authenticated` and to nobody else.

drop policy if exists "company_policies_read" on public.company_policies;
create policy "company_policies_read" on public.company_policies
  for select to authenticated using (true);

drop policy if exists "doc_templates_read" on public.doc_templates;
create policy "doc_templates_read" on public.doc_templates
  for select to authenticated using (true);

notify pgrst, 'reload schema';
