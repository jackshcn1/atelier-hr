-- The logbook — the record of a day's activity.
--
-- The ERP already records most of what happens in the outlet: the checklists
-- that were done, the tasks that closed, the maintenance that was raised and
-- finished, the feedback given on the floor, the cash in and out of the float.
--
-- **The logbook copies none of that.** It reads it, and lays the day out in
-- one place. What is *new* here is the written part — the entry a person makes
-- during the day about something the books do not already say:
--
--   what happened      the note
--   who logged it      the person who was signed in
--   when it happened   the activity's own time, shown small
--   when it was typed  the time it was entered, shown big
--   who was involved   the POC's name and their contact number
--   what else          comments, and an attachment if there is one
--
-- **There is no sign-off.** The owner asked for a log anybody may write, with
-- no manager closing the day. So the note stays editable by whoever wrote it,
-- and the one power kept back is the deletion of an entry — that is the
-- administrator's alone.

CREATE TABLE IF NOT EXISTS public.logbook_entries (
  id bigint generated always as identity primary key,

  -- The day the entry belongs to.
  log_date date not null,

  -- When the activity happened, and when the entry was made. Two different
  -- times, because an entry written up at closing describes the morning.
  activity_at timestamptz not null default now(),
  entered_at timestamptz not null default now(),

  -- What it was: 'Incident', 'Delivery', 'Visitor', 'Note' and whatever else
  -- the floor uses. Free text, so it is never locked to a list.
  activity_type text not null default 'Note',

  note text,
  comments text,

  -- The point of contact involved, and their number at the time. The name and
  -- the number are kept as they were written, so a later change to the POC
  -- does not rewrite what the day said.
  poc_id text,
  poc_name text,
  poc_contact text,

  -- Who wrote it down.
  logged_by uuid references auth.users(id) on delete set null,
  logged_by_name text,

  -- The attachment, if one was sent with it. The file itself is in Drive; the
  -- link and the kind of file are here.
  attachment_url text,
  attachment_name text,
  attachment_mime text,

  created_at timestamptz not null default now()
);

COMMENT ON TABLE public.logbook_entries IS
  'The written record of a day''s activity. Anyone may write an entry; only an administrator may delete one.';

CREATE INDEX IF NOT EXISTS logbook_entries_log_date_idx
  ON public.logbook_entries (log_date);

CREATE INDEX IF NOT EXISTS logbook_entries_entered_at_idx
  ON public.logbook_entries (entered_at DESC);

ALTER TABLE public.logbook_entries ENABLE ROW LEVEL SECURITY;

-- Anyone signed in may read the day's log.
DROP POLICY IF EXISTS logbook_entries_select ON public.logbook_entries;
CREATE POLICY logbook_entries_select ON public.logbook_entries
  FOR SELECT TO authenticated USING (true);

-- Anyone signed in may write an entry — the owner asked for a log anybody may
-- keep, with no sign-off.
DROP POLICY IF EXISTS logbook_entries_insert ON public.logbook_entries;
CREATE POLICY logbook_entries_insert ON public.logbook_entries
  FOR INSERT TO authenticated WITH CHECK (true);

-- An entry is not edited through the database: the route writes it, and the
-- person who wrote it may change it through that route.

-- The delete is the administrator's alone.
DROP POLICY IF EXISTS logbook_entries_delete_admin ON public.logbook_entries;
CREATE POLICY logbook_entries_delete_admin ON public.logbook_entries
  FOR DELETE TO authenticated USING (is_admin());
