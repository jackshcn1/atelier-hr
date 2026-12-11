# The Logbook — the record of the things that are not routine

**Where it lives:** `/operations/logbook`, in the Operations module, and a card in
the Tools toolbox. The way back is the toolbox, like every other tool.

## What the owner asked for, in three messages (all 11 Dec 2026)

**One.** *"a logbook … insights into all the key activities that went on in the outlet
on a certain day … mostly for records and later reference purposes."* And when asked what
it should hold: *"Timeline, note for activities (if any), record of which user logged
the activity, attachments if any, timestamp of entry (small) and timestamp entered by the
user (bigger), POC involved name and contact number, comments."* And on who may write it:
*"Anyone writes, no sign-off. Admin should have capability to delete a log if required."*

**Two — the scope.** *"No, I don't want you to record checlists and tasks and so on. These
are repetitive tasks and I want those tracked seperately. This logbook will have things
that are not done on a recurring bases (eg. cleaned oil trap, kitchen deep cleaning, met
with HDFC bank etc). The only other module that I see updates coming from that's relevant
here is Assets and Maintenance. I want to log when a new asset comes in and when a
maintenance is completed on an asset (don't need to record all updates in the maintenance
page like quote received, maintenance approved by admin etc)."*

**Three — how it is read.** *"In the log book, 'What kind' should keep auto-suggesting
based on what was already entered in the past, with the option to Add New. With this, I
want filters at the bottom in the log book — based on dates and based on 'What kind'. Keep
Who was involved (POC) separate from maintenance POC table. No auto-suggestion required
here. For assets, also update when a status changes. The log should by default show the
latest on top and the full record with no date filtered (by default). Should about 10
records per page, with the option to select to show more if required."*

## What a day holds — four kinds of record

| | where it comes from | what it carries |
|---|---|---|
| **The written entry** | typed by a person | the note, the POC, the file, and **two times** |
| **An asset came in** | the asset register | the asset, its number, its brand, where it sits |
| **A status moved** | the asset register's change history | the asset, the status it was, the status it became |
| **A maintenance was completed** | the maintenance audit trail | the asset, the work, who did it |

**A maintenance is here only when it was completed.** The job that was raised, the
estimate that was approved or rejected, the POC that was assigned, the stage changes —
those are the maintenance page's own story, and the owner was explicit that the logbook
does not repeat them. The completion moment is read from `maintenance_audit_logs` where
`action = 'completed'`; `maintenance_jobs` has no `completed_at` column of its own.

**The recurring work is not here at all** — the checklists, the tasks and their log, the
feedback, the float and the day's trade each stay where they are already tracked. **The
logbook reads the books; it copies none of them.**

## It is a running record, not a day at a time

- **The whole log by default** — no date filtered.
- **The latest on top** — and *latest* means the latest that **happened**. The owner was
  asked and answered: a line sits at the moment the thing happened. An entry written
  today about something that happened last month appears in last month's place, and the
  line still carries the time it was written down, so both are on it.
- **About ten records to a page**, and a **select** to show more: 10, 25, 50 or 100.
  Only those four — a visitor cannot ask for a million to a page.
- **The filters are at the bottom of the page**: the dates (From and To, either end may
  be left open) and the kind. Plus Today / This month / Last 90 days / All time.
- **"Who was involved" covers everything the filter matches** — the owner's choice — so
  it does not change as the page is turned. The top twelve names are shown, then a count
  of the rest.

## "What kind" suggests what has been used before

The suggestions on the form are **the kinds that have been entered in the past, most used
first**, with the built-in list (`ACTIVITY_TYPES`) underneath for the days before
anything has been entered. **"Add New"** clears the field and takes the focus, so a kind
the list has not got can be typed — and once it is written down it is suggested from then
on, because the suggestions are read from the entries themselves.

**One kind is one kind, however it is spelled.** "Note" and "note" are one thing, and the
spelling shown is the one written most often — the same rule the dish names in Sales
follow. `foldKinds()` does it.

The **filter** by kind offers **only the kinds that are actually in the log** — a filter
offering a kind that would show nothing is a filter that lies.

## "Who was involved" is kept apart from the Maintenance POC table

The entry's POC field is **free text**. It is not a list, and it is not the Maintenance
POCs: the person who was involved is not always somebody the outlet calls — a bank
manager, a visitor, a plumber somebody found. **No auto-suggestion there.**

(The technician on a *completed maintenance* line is a different thing: that is the
maintenance job's own POC, named from the maintenance module.)

## An asset's status change is a record of its own

The asset register writes a **change history** — who changed what, and when. It used to
carry only a *note*, which was the field's label **unless the person typed a note of
their own**, and then the field was lost. So a change to the status could not be told
apart from a change to the brand.

**Migration `20261212140000_asset_audit_field.sql` added a `field` column** to
`public.asset_audit_log`, and `app/api/assets/route.js` writes it. The note stays the
note; the field is the fact, kept beside it. The log reads the rows where
`field = 'status'`.

## The two times on an entry

- **`activity_at` — when it happened.** Shown **small**. The line sits in the log at this
  time, and the entry is filed under **this day**.
- **`entered_at` — when it was written down.** Shown **big**. An entry written up at
  closing describes the morning.

## The day is the outlet's day

Every day is an **IST** day (UTC+5:30). `istDay()` works out the day a moment falls on,
and `isoDay()` refuses anything that is not a whole day — so what reaches a query is a
date and never a fragment of somebody's typing.

## A view of the log can be named in the address

`/operations/logbook?from=&to=&kind=&page=&size=` opens that view, and the address
always carries it, so any view of the log can be sent to somebody or kept as a link.
`?date=2026-12-08` still names one day, the way it always did.

**The address is read on the client, once, and not while the page is being drawn.** The
server has no address to read, so if the day were read during the first render the two
would draw different views and React would tear the page down trying to make them agree.
So the page starts on the whole record on both sides, and the address has its say before
the log is loaded — which also means the log is fetched **once**, not twice.

## Access

| power | who |
|---|---|
| `view_logbook` | everyone — it is a record of the outlet's day |
| `write_logbook` | everyone — "anyone writes, no sign-off" |
| `delete_logbook` | **administrators only** (`adminOnly`) — the one power kept back |

**Each line is shown to the people who may read the page it comes from.** The asset
lines need `view_assets` and the maintenance lines need `view_maintenance` — the logbook
does not hand out what those pages would not. Everybody has both today, so the two
permissions are a guard rather than a wall.

## The files

| file | what it holds |
|---|---|
| `lib/logbook.js` | the rules: the day, the record list, the filters, the paging, the suggestions |
| `app/api/logbook/route.js` | reading the log, writing an entry, the administrator's delete |
| `app/operations/logbook/page.js` | the page: the counts, the form, the log, the filters |
| `supabase/migrations/20261212120000_add_logbook.sql` | the `logbook_entries` table |
| `supabase/migrations/20261212140000_asset_audit_field.sql` | the `field` column on the asset change history |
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

The maintenance audit trail and the asset register are closed to the ordinary reader by
their own row-level rules. **The route is the gate, and it has already asked the person
for the permission**, so the read goes through the service role. Reading through the
user's own token would quietly trim the log to what one policy lets through.

**The completion is joined to its job** in the same read — `maintenance_audit_logs`
left-joined to `maintenance_jobs` — so the line can name the asset and the work. The
POCs who did the work are resolved from `maintenance_pocs`: `completed_poc_ids` first,
and the POC on the job when nobody was recorded as having done it.

## The attachment rules live in one place

`lib/attachments.js` — what kind of file is allowed (a page or a photograph), how big
it may be (ten megabytes), and what it is called in Drive. The petty cash receipt and
the logbook attachment both use it, so the two rules cannot drift apart.

## What the logbook found

The first run of the logbook showed **every checklist twice** on the day — and the
cause was a race in the checklist scheduler, not in the logbook. That is fixed in its
own right (PR #166): the database holds the guarantee with a unique index on
`(template_id, due_at)`. See the Operations entry in `CLAUDE.md`.
