# The Recruitment Module

The hiring pipeline: the headcount needed, the applicants against it, the
interview sheet, what the interviewer said, and the offer.

## The tables

| | what it is |
|---|---|
| `job_listings` | one row = one headcount need, with the salary offered for it |
| `candidates` | one row per applicant — name, phone, email, where the application came from, the CV's path, the salary expected and drawn, the hard-reject reason and its notes, the status, and `public_token` |
| `candidate_job_mapping` | an applicant against a listing, with the stage they are at |
| `interview_evaluations` | one per applicant — who interviewed, the five ratings, the score, the recommendation, the notes, and the salary the interviewer was told |
| `offers` | the salary negotiated, with its revision history |

## The link, and who may open it

The recruiter copies the evaluation link from the candidate's card. It is
`/interview/<token>`, and the token is that candidate's `public_token` — a
uuid.

**The token is the whole of the authority.** The sheet goes to an interviewer
who has no account here, so there is no session to check; the token is what is
checked, and it is checked on the server.

**The browser does not read the database.** It asks `/api/interview/<token>`:

- **GET** — the one candidate the token names, and only the columns the sheet
  shows: `id`, `serial`, `first_name`, `last_name`, `source`,
  `interview_date`.
- **POST** — the evaluation. **The candidate is never taken from the request:**
  it comes from the token, the same way the read got it, so an evaluation can
  only be filed against the candidate the link is for.

The answers are checked at the boundary, because the route is open to the
world: the interviewer must say who they are, each of the five ratings must
be between 1 and 5, the recommendation must be one of the four the sheet
offers, and the notes and the salary figures are bounded. The score is worked
out on the server from the ratings.

## What the anon key may not do

**Nothing in the recruitment module.** The anon role may not read a candidate
and may not write an evaluation.

That was not always so. `candidates_anon_read_token` was
`for select to anon using (true)` — one word — and the anon key is a
**public** key: it is in the site's own JavaScript, and anybody on the
internet can read a table the policy lets it read. So from 5 October 2026
anybody could read every candidate in the book: names, email addresses,
phone numbers, the path of each CV, salary expectations, the hard-reject
reason and the notes behind it, and the `public_token` of every candidate,
which is the very secret the link is made of. `interview_evaluations_anon_insert`
let anybody file an evaluation against anybody.

**The three migrations that closed it, and what each one did:**

1. `20261214090000_restrict_public_candidate_reads.sql` — the anon role may
   read only the six columns the sheet shows, and the two `using (true)`
   policies on `company_policies` and `doc_templates` were given to
   `authenticated`, which is what the pages reading them already are. The
   personal details are closed from here on.
2. `20261214095000_rotate_interview_tokens.sql` — **every token was
   replaced.** They had all been readable, so every link that had been sent
   out had to be treated as read by somebody, and there is no way to tell
   which.
3. `20261214100000_close_anon_recruitment_access.sql` — the two anon policies
   and the grants that came with them are dropped, so the anon key may do
   nothing in this module.

**All three were applied to the live database on 14 December 2026** — the last
one in the same push as the rotation, and therefore before the app was live.
The consequence is that the deployed site's interview sheet does not open
until the branch is deployed: the old page cannot read a candidate at all. No
candidate was scheduled for an interview and every token had just been
replaced, so no interview was in flight. The interim state can be put back if
that is wanted — the recipe is in the migration's header.

## The sheet's salary fields

The sheet asks the interviewer for the expected and the current salary. Both
go onto the **evaluation row** — which is where the recruiter reads them from
— and both go onto the **candidate's own record** as well, written by the
server.

That second write never worked before: the old page wrote it from the
browser, where no rule let the anon key update a candidate, and the error was
never checked, so the figures were silently dropped and the recruiter had to
ask again. A blank field is left alone — a blank means "not said", not
"nothing".

## The rest of the module

- The recruiter's page is `/recruitment`, and it reads every candidate, every
  mapping and every evaluation with a signed-in session.
- The stage a candidate is at runs `applied` → `interview_scheduled` →
  `interview_completed` → `offered` → `accepted`, with `talent_pool` and
  `rejected` as the two ways out of the pipeline.
- The CV is uploaded to the Supabase Storage bucket `documents`, under
  `resumes/`. **The bucket is not public** — the anon key is refused a
  download.
