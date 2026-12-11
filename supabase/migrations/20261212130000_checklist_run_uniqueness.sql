-- One checklist for one shift — never two.
--
-- The checklist runs were being created twice for the same shift. The cause
-- was a race, not a mistake: the scheduler runs when the Checklists page is
-- opened **and** when the Tasks page is opened, and two overlapping runs
-- could both find "nothing for this template yet" and both write a row.
--
-- **The database holds the guarantee.** A run is one checklist for one shift,
-- so `(template_id, due_at)` is unique — and two people opening the page at
-- the same moment cannot leave two rows behind.
--
-- The rows already doubled up are cleaned up first. Where a pair exists, the
-- one that was **acted on** is the one that is kept — a checklist somebody
-- submitted is the real one — and otherwise the earlier of the two.

DELETE FROM public.checklist_runs
WHERE id IN (
  SELECT id FROM (
    SELECT r.id,
           row_number() OVER (
             PARTITION BY r.template_id, r.due_at
             ORDER BY
               (CASE WHEN coalesce(r.submitted_at, r.approved_at) IS NOT NULL THEN 0 ELSE 1 END),
               r.id
           ) AS rn
    FROM public.checklist_runs r
  ) ranked
  WHERE ranked.rn > 1
);

CREATE UNIQUE INDEX IF NOT EXISTS checklist_runs_template_due_uniq
  ON public.checklist_runs (template_id, due_at);

COMMENT ON INDEX public.checklist_runs_template_due_uniq IS
  'One checklist for one shift. The scheduler and the page both write runs, so the database is what stops a second one.';
