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

## The position a candidate is against

**The tick boxes in the candidate form used to do nothing on an edit.** They
were read when a candidate was first created and then never read again — so
on an edit they were shown, and whatever was ticked was thrown away. A
candidate added without a position could **never be put into the pipeline at
all**, and the form said otherwise, which is worse than saying nothing.

Seven of the twenty-six candidates were in that state (23 December 2026):
**in the book, against no position**. The one position on the books is
`JL0001 · Head Chef`.

**On the owner's word, all seven were put against Head Chef on 23 December
2026** — the owner confirmed they were Head Chef candidates and that the
only need on the books was Head Chef. All twenty-six candidates are now
against `JL0001`, every one at stage `applied`, and nobody is against no
position.

Now the boxes are read on an edit too: a position newly ticked is put on, and
a position no longer ticked is taken off. A position ticked and unticked in
one go keeps the stage it was at.

**Both "Edit" buttons now prefill the same way.** The card's Edit button and
the profile's "Edit Candidate" button used to differ — one prefilled the
tick boxes with the candidate's positions, the other with none — so the same
candidate showed two different sets of boxes depending on which door you came
through. With the boxes now saving, the wrong prefill would have taken a
position off.

**Every candidate's profile has the same shape.** A candidate against no
position used to get a heading with nothing under it, so their profile looked
like a different kind of page from everybody else's. Every section now says
what is true, in the same words as the others:

| | the section | the empty state |
|---|---|---|
| 1 | CV / Resume | "No file was attached to this candidate." |
| 2 | Shareable Interviewer Evaluation Form | always there |
| 3 | Mapped Headcount Positions | "Not against any position yet." |
| 4 | Interview Evaluations | "No interviewer submissions yet." |
| 5 | Salary Offers & Negotiation Audit Trail | "No offer logged yet." |

The **card** in the pipeline says it too — "Not against a position" — so every
card carries the same line and the list reads the same from top to bottom.

`npm run test:recruitment-pipeline` — thirteen checks, including that the
books are left exactly as they were found.

**The sheet shows the candidate's CV? No — the owner's word, 23 December 2026.**
Asked whether the interviewer sheet should carry the CV as well, the owner
said to keep it as it is: **the sheet is about the interview, and the token is
the whole of its authority.** So the CV stays out of it, and the sheet keeps
showing only the name, the number, the source and the date. A future agent
should not propose it again without a good reason — and if they do, this is
the answer they will get.

## The rest of the module

- The recruiter's page is `/recruitment`, and it reads every candidate, every
  mapping and every evaluation with a signed-in session.
- The stage a candidate is at runs `applied` → `interview_scheduled` →
  `interview_completed` → `offered` → `accepted`, with `talent_pool` and
  `rejected` as the two ways out of the pipeline.
## The CV, and how it is opened

The CV is uploaded to the Supabase Storage bucket `documents`, under
`resumes/`. **The bucket is not public** — the anon key is refused a
download.

**The path is written onto the candidate's row as `cv_url`, and for months
that was the end of it.** The file was uploaded, kept, and had **no way of
being opened**: the Recruitment page had no control that served it, so a
recruiter looking at the Head Chef pipeline could see that a candidate had
a CV and could not get at it. The files were there all along — all 26 of
them, every one matching the row it belonged to.

**The site serves it back, the way it serves a petty cash receipt from the
restaurant's Drive.** `/api/recruitment/cv/<candidate id>`:

- **The path is never taken from the request.** The request names a
  candidate and nothing else; the path is read from that candidate's own
  row, so the route cannot be used as a way to read anything else in the
  bucket. The path is also checked to be one of the site's own
  `resumes/…` paths before it is read, because the bucket holds more than
  CVs.
- **The gate is `view_recruitment`** — the same read permission the
  pipeline itself is behind.
- **The file goes out named after the candidate**, not after itself. The
  upload stored it under a name of its own making
  (`resumes/1793257152769_47bd2.pdf`) and the original name of the file was
  never kept, so a CV that downloaded as `1793257152769_47bd2.pdf` was not a
  document anybody could file. It goes out as
  `CAN0023-Rakesh-Kunwar.pdf`.
- A candidate with no CV, and a candidate who is not in the book, are both
  told so; an id that names nobody is refused.

**The page shows it in three places:** a **View CV →** on every card of the
pipeline, a **CV / Resume** panel in the candidate's own profile modal
(which says plainly when there is no file), and a **CV** column in the
Talent Pool and Rejected tables.

`npm run test:recruitment-cv` holds this to its word — eight checks,
including that the bytes served are the bytes the candidate's own row
points at.

**A note for whoever writes the next test in this module:** the service key
the server holds **cannot write to `candidates`** — the row-level rules on
that table are written for `authenticated`, and the key is refused by them.
A candidate is entered by a signed-in person in the browser, so a test that
needs one signs in as the browser does (the anon key and a session) rather
than through the service client.

