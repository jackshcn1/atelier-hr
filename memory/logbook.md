# The Logbook — the record of a day

**Where it lives:** `/operations/logbook`, in the Operations module, and a card in
the Tools toolbox. The way back is the toolbox, like every other tool.

**What the owner asked for (8 Dec 2026):** *"a logbook … insights into all the key
activities that went on in the outlet on a certain day … mostly for records and later
reference purposes."* And then, when asked what it should hold: *"Timeline, note for
activities (if any), record of which user logged the activity, attachments if any,
timestamp of entry (small) and timestamp entered by the user (bigger), POC involved
name and contact number, comments."* And on who may write it: *"Anyone writes, no
sign-off. Admin should have capability to delete a log if required."*

## The one idea the whole thing rests on

**The logbook reads the books. It copies none of them.**

The ERP already records most of a day: the checklists that were done, the tasks that
closed, the maintenance that was raised and finished, the feedback written on the
floor, the cash in and out of the float, the assets that moved. All of it carries the
time and the person's name.

A logbook that asked people to write all that down again would be a second place
where the same day is recorded — and the two versions would disagree. So the logbook
is a **reading**: pick a day, and it lays out what the books already hold.

**What is new is the written entry** — the one thing the books do not say. A person
writes down what happened: the note, who was involved, a comment, a photograph of the
day's paper.

## A day is made of two kinds of line

| | where it comes from | what it carries |
|---|---|---|
| **A thing that happened** | read from the books | who did it, and when |
| **A written entry** | typed by a person | the note, the POC, the file, and **two times** |

## The two times on an entry

The owner asked for both, and they are not the same:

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

## The revenue it shows is the gross

The order ledger holds what the customer paid, bill for bill — **gross**. The Finance
pages show net sales. The two answer different questions, so they are never added
together and never swapped, and a page that shows revenue says which one it is. See
`memory/revenue-reconciliation.md`.

The day's trade is worked out by Postgres itself, through the `exec_sql_select` RPC —
the ledger runs to tens of thousands of rows and the database refuses to aggregate it
through the normal API. Cancelled bills are left out, the way the report leaves them
out.

## Access

| power | who |
|---|---|
| `view_logbook` | everyone — it is a record of the outlet's day |
| `write_logbook` | everyone — "anyone writes, no sign-off" |
| `delete_logbook` | **administrators only** (`adminOnly`) — the one power kept back |

The cash of the day is the money, so the cash lines are shown **only to those who may
enter bills** (`enter_bills`). The float is not everybody's business.

## The files

| file | what it holds |
|---|---|
| `lib/logbook.js` | the rules: the day window, the timeline, the figures, who was involved |
| `app/api/logbook/route.js` | reading the day, writing an entry, the administrator's delete |
| `app/operations/logbook/page.js` | the page: the day's figures, the form, the day |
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

Some of the day's tables are closed to the ordinary reader by their own row-level
rules — the audit trail is the administrator's, and the feedback and the order ledger
have no public policy at all. **The route is the gate, and it has already asked the
person for the permission**, so the read goes through the service role. Reading through
the user's own token would quietly trim the day to what one policy lets through.

## The attachment rules live in one place

`lib/attachments.js` — what kind of file is allowed (a page or a photograph), how big
it may be (ten megabytes), and what it is called in Drive. The petty cash receipt and
the logbook attachment both use it, so the two rules cannot drift apart.

## What the logbook found

The first run of the logbook showed **every checklist twice** on the day — and the
cause was a race in the checklist scheduler, not in the logbook. That is fixed in its
own right (PR #166): the database holds the guarantee with a unique index on
`(template_id, due_at)`. See the Operations entry in `CLAUDE.md`.
