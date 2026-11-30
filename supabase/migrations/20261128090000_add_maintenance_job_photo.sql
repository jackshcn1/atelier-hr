-- A photograph of the finished work.
--
-- When a maintenance job is completed, the person can attach a picture of the
-- repair — the part that was replaced, the plate that was welded, the machine
-- working again. The picture itself lives in the restaurant's own Google Drive
-- (a service account cannot store files, so the account connected to the site
-- owns it), and the job keeps the link to it.
--
-- The link sits on the job, beside the record it belongs to, so the photo is
-- found by reading the job — not by asking Drive a question about a folder.

alter table maintenance_jobs
  add column if not exists completion_image text;
