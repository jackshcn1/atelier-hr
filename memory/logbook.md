# The Logbook — the record of the things that are not routine

**Where it lives:** `/operations/logbook`, in the Operations module, and a card in
the Tools toolbox. The way back is the toolbox, like every other tool.

**What the owner asked for (8 Dec 2026):** *"a logbook … insights into all the key
activities that went on in the outlet on a certain day … mostly for records and later
reference purposes."* And then, when asked what it should hold: *"Timeline, note for
activities (if any), record of which user logged the activity, attachments if any,
timestamp of entry (small) and timestamp entered by the user (bigger), POC involved
name and contact number, comments."* And on who may write it: *"Anyone writes, no
sign-off. Admin should have capability to delete a log if required."*

## The scope was narrowed on 11 Dec 2026 — read this first

The first version read the **whole day** off the books: the checklists, the tasks,
the task log, the feedback, the float, the maintenance's every move, and the day's
trade. The owner turned that down:

> "No, I don't want you to record checlists and tasks and so on. These are repetitive
> tasks and I want those tracked seperately. This logbook will have things that are
> not done on a recurring bases (eg. cleaned oil trap, kitchen deep cleaning, met with
> HDFC bank etc). The only other module that I see updates coming from that's relevant
> here is Assets and Maintenance. I want to log when a new asset comes in and when a
> maintenance is completed on an asset (don't need to record all updates in the
> maintenance page like quote received, maintenance approved by admin etc)."

**So the logbook is not a reading of the whole day any more. It is the record of the
things that are *not* part of the routine** — and the recurring work stays where it
already is:

| what | where it lives instead |
|---|---|
| the checklists | the Checklists page |
| the tasks and their log | the Tasks page |
| the feedback | the Feedback page |
| the float | the Petty Cash page in Finance |
| the day's trade | the Sales pages, and Finance for the money |

**The one idea the whole thing rests on** is still true, and it is now sharper: **the
logbook reads the books; it copies none of them.** A logbook that asked people to
write the checklists down again would be a second place where the same day is
recorded — and the two versions would disagree.

## A day is made of three kinds of line

| | where it comes from | what it carries |
|---|---|---|
| **The written entry** | typed by a person | the note, the POC, the file, and **two times** |
| **An asset came in** | the asset register | the asset, its number, its brand, where it sits |
| **A maintenance was completed** | the maintenance audit trail | the asset, the work, who did it |

**A maintenance is here only when it was completed.** The job that was raised, the
estimate that was approved or rejected, the POC that was assigned, the stage changes
— those are the maintenance page's own story, and the owner was explicit that the
logbook does not repeat them. The completion moment is read from
`maintenance_audit_logs` where `action = 'completed'`; `maintenance_jobs` has no
`completed_at` column of its own.

**The two times on an entry** — the owner asked for both, and they are not the same:

- **`activity_at` — when it happened.** Shown **small**. The line sits in the
  timeline at this time.
- **`entered_at` — when it was written down.** Shown **big**. An entry written up at
  closing describes the morning.

## The day is the outlet's day

Midnight to midnight **in IST** (UTC+5:30). A trade finished at one in the morning
belongs to the previous evening. `istDayWindow()` in `lib/logbook.js` is the one place
that works it out, and `isoDay()` refuses anything that is not a whole day — so what
reaches a query is a date and never a fragment of somebody's typing.

## A day's logbook can be named in the address

`/operations/logbook?date=2026-12-08` opens that day, and the address always carries
the day, so any day's record can be sent to somebody or kept as a link.

**The address is read on the client, once, and not while the page is being drawn.**
The server has no address to read, so if the day were read during the first render
the two would draw different days and React would tear the page down trying to make
them agree. So the day starts as today on both sides, and the address has its say
before the day is loaded — which also means the day is fetched **once**, not twice.

## Access

| power | who |
|---|---|
| `view_logbook` | everyone — it is a record of the outlet's day |
| `write_logbook` | everyone — "anyone writes, no sign-off" |
| `delete_logbook` | **administrators only** (`adminOnly`) — the one power kept back |

**Each line is shown to the people who may read the page it comes from.** The asset
lines need `view_assets` and the maintenance lines need `view_maintenance` — the
logbook does not hand out what those pages would not. Everybody has both today, so
the two permissions are a guard rather than a wall.

## The files

| file | what it holds |
|---|---|
| `lib/logbook.js` | the rules: the day window, the timeline, the figures, who was involved |
| `app/api/logbook/route.js` | reading the day, writing an entry, the administrator's delete |
| `app/operations/logbook/page.js` | the page: the day's counts, the form, the day |
| `supabase/migrations/20261212120000_add_logbook.sql` | the `logbook_entries` table |
| `tests/logbook-verify.mjs` | the suite (`npm run test:logbook`) |

### The table

`logbook_entries` — the day, the two times, the kind, the note, the comments, the POC
(id, name and contact number **as they were written**), who logged it, and the
attachment (the link and the kind of file; the file itself is in Drive, in a folder of
its own — `Atelier - Logbook attachments`).

The RLS is: anyone signed in may read and may write; **only an administrator may
delete**. There is no update policy — an entry is changed through the route, not
through the database.

### The read is done with the service role

The maintenance audit trail and the asset register are closed to the ordinary reader
by their own row-level rules. **The route is the gate, and it has already asked the
person for the permission**, so the read goes through the service role. Reading
through the user's own token would quietly trim the day to what one policy lets
through.

**The completion is joined to its job** in the same read — `maintenance_audit_logs`
left-joined to `maintenance_jobs` — so the line can name the asset and the work. The
POCs who did the work are resolved from `maintenance_pocs`: `completed_poc_ids`
first, and the POC on the job when nobody was recorded as having done it.

## The attachment rules live in one place

`lib/attachments.js` — what kind of file is allowed (a page or a photograph), how big
it may be (ten megabytes), and what it is called in Drive. The petty cash receipt and
the logbook attachment both use it, so the two rules cannot drift apart.

## What the logbook found

The first run of the logbook showed **every checklist twice** on the day — and the
cause was a race in the checklist scheduler, not in the logbook. That is fixed in its
own right (PR #166): the database holds the guarantee with a unique index on
`(template_id, due_at)`. See the Operations entry in `CLAUDE.md`.
