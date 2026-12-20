---
name: nightly-sync-on-the-computer
description: "The nightly pull runs on the office computer, not on Vercel — why the free tier forced the move, how the job is wired, and how to move it to another machine."
metadata:
  node_type: memory
  type: project
  modified: 2026-12-02T00:00:00.000Z
---

# The nightly pull runs on the computer

## Why it moved off Vercel

On 1 December 2026 Vercel emailed: the free team had used **75% of the four
hours** of Fluid Active CPU it includes each month.

Vercel's Hobby plan has no overage billing. Going past the allowance means
Vercel **pauses the whole team**, and every deployment answers
`503 DEPLOYMENT_PAUSED` — the books, payroll and rosters included — until the
rolling window clears **and** Vercel is asked to unpause it by hand. The team
does not come back on its own.

So the risk was never a bill. It was the restaurant's ERP being down for days.

## Where the hours actually went

Vercel's own usage breakdown is not readable on a free plan: `vercel usage`
answers *"no active subscription"*, request logs need Observability Plus, and
runtime logs are not kept past 12 hours.

The measurement came from somewhere else — **the scheduled workflow's own
logs**, where every serverless invocation reports its own `durationMs`.
Summing those across a month:

| Job | How often | Time on Vercel |
|---|---|---|
| The nightly Petpooja sync | every night | ~8.7 min — about **4.3 h a month** |
| The Google reviews pull | every night | ~1 min |
| The 90-day purchase refresh | Mon + Thu | ~2 min |
| The compliance reminders | every night | 5 seconds |
| The app's own pages | whenever it is used | small |

The nightly sync alone was **over the allowance**. It is the only thing that
runs a real headless Chromium inside a Vercel function, once per report
group, and a browser burns CPU for the whole time it is alive.

Two things had piled on top of it: on **16 November** the sync was run 17
times in one day while a failure was debugged (~2.8 h in a single day), and
every night the Executive Sales Summary is downloaded **three times** when two
of them are the same file with the same date range — one of them is a retry
the engine itself asks for.

## The job on the computer

- `scripts/nightly-sync.mjs` — the pull. It does the Petpooja reports
  (finance-only: variable pay is paused and stays untouched), the
  accountant's invoice sheet, the customer feedback sheet and the Google
  reviews.
- `scripts/setup-nightly-sync.sh` — installs it. **One command, and it works
  on any Mac**, so moving it to the office computer is: copy the folder,
  copy `scripts/petpooja-config.json`, `scripts/google-service-account.json`
  and `~/.atelier-smtp-pass`, run the setup script there.
- The **launchd** job runs it at every sign-in (`RunAtLoad`) and again at
  **12:00 and 18:00**. The job skips itself when the books were already
  pulled that day, so the extra times cost nothing.

Petpooja blocks datacenter IP addresses, which is why the browser could not
run on a GitHub runner. A computer in the office has an ordinary address, and
Petpooja answers it — the same reason the platform ratings already pull on
the office computer.

### The state file is the machine's, not the project's

`~/Library/Application Support/Atelier/nightly-sync-state.json`.

It is **not** the engine's `scripts/last-successful-sync.json`. The engine
writes that file after every run, whether or not every report came through,
so a run of one report would look like a whole day's pull. The nightly keeps
its own record, and only writes it when the whole pull finished with nothing
failed.

### One mail a day, not several

The engine sends its own failure mail when a report fails. The nightly
switches that off (`SYNC_FAILURE_EMAIL=off`) and sends **one** mail a day
itself, because a failed morning plus a noon retry would otherwise be two
mails for the same thing.

**The mail reports what actually happened.** It is decided in
`lib/nightlyPull.js` (`pullMailOutcome`), after the pull, not before:

- the pull finished → the mail says **the books are up to date**;
- the pull did not finish → the mail says the books were not pulled, and
  says what failed;
- the pull finished on time → no mail at all.

It used to be wrong in a way that mattered. The mail went out *before* the
pull, so it could only ever describe the moment before it: it said the books
were missed even on a day when the noon pull went on to finish and put
everything right. Worse, because that mail marked the day as "already told",
the mail that reports an **actual failure** never went out at all — a real
failure was reported as a missed morning pull.

The mail needs a Gmail **app password** in `~/.atelier-smtp-pass`. Without
it the pull still works and only the mail is skipped.

A Gmail app password is **16 characters**, and it must be the 16 — a password
of any other length is refused by the mail server with a message about a
login, which says nothing about the real cause. The run checks the length
when it reads the password, so a wrong one is said out loud rather than
failing quietly every day.

Google shows the password as four groups of four — "abcd efgh ijkl mnop" —
and the spaces are pasted along with it. They are **not** part of the
password. The computer's pull strips them, the way `setup-smtp-alerts.sh`
strips them for the server; without that, the password is 19 characters long
and every mail is refused.

**A secret on the server cannot be read back.** Vercel keeps a secret
environment variable's value forever hidden — the API returns a placeholder
for it, a build never receives it, and the dashboard says "Secret" with
nothing to reveal. So the copy of the app password on the server is gone
for good if it is lost: the only way to put a working one there is to make
a new app password and **replace** it, which needs no knowledge of the old
value.

**Who sends and who receives (16 Dec 2026):** the sending account is
**`apirishab@gmail.com`** — the account the project moved to — and the mail
lands at **`ateliernextplate@gmail.com`**. The sender and the receiver are
two separate settings (`SMTP_USER` and `NOTIFICATION_EMAIL`).

**On this computer (16 Dec 2026):** the password file held the password
pasted with its spaces, so every mail since 11 December was refused. A new
app password for `apirishab@gmail.com` is what is needed — see
https://myaccount.google.com/apppasswords.

## What still runs on Vercel, and when to switch it off

- The **compliance reminders** stay there. They touch neither Petpooja nor a
  browser, they take five seconds, and the paperwork must not wait for a
  laptop to be switched on.
- The **hosted nightly** (`.github/workflows/petpooja-sync.yml`) was left
  running while the computer job proved itself. Switching it off is the
  thing that actually frees the Vercel hours — it is one line in that
  workflow, and it should not be done until the computer job has run cleanly
  for a few days.
- The **purchase refresh** (the 90-day look back at Monday and Thursday) and
  the backfill route are still hosted.

## This job is not moving anywhere

On 2 December 2026 the owner asked for the pull to run *"independently of the
office computer"*, and a third runner was built for it — **AWS Lambda**. On 10
December 2026 the owner said *"I don't want to go the AWS route, cause it sounds
like I need to pay for it or atleast provide my card on file"*, and **that path
was removed**.

**The hosted pull was already there and it is free.** GitHub Actions wakes the
Vercel route at 05:00 IST and asks for one report group at a time; the
repository is public, so its minutes are free, and Vercel is the app that is
already there. **No card, nothing to pay, and it runs whether or not the
computer is switched on** — which is what the Lambda was built for.

**So there are two runners, and both stay:**

| | when | what it is |
|---|---|---|
| **the hosted pull** | 05:00 IST, every day | GitHub Actions → the Vercel route |
| **the computer's job** | at sign-in, 12:00 and 18:00 | the launchd job, on any Mac |

**One pull, one login:** the computer's job skips itself when the books were
already pulled that day, so whichever runs first does the work and the other
steps aside.

**What this file is still for:** the record of the computer's own day (the
state file and the noon checkpoint), which is the computer's own business.

## The one thing a computer cannot do

A machine that is switched off cannot send a mail. If the office computer is
off for a day, nothing says so — the books are simply a day behind. The noon
run covers a computer that is on but was shut in the morning: it does the
morning's work and says the books are up to date. It does not cover a
machine that is never switched on at all. That is the trade this design
makes, and it is the owner's to know.

**How to apply:** when the owner asks why the books are a day behind, check
the launchd log (`~/Library/Logs/Atelier/nightly-sync.log`) and the state
file before looking anywhere else. If the computer was off, the **hosted
pull's own run** is the first place to look — the GitHub Actions run
(`gh run list --workflow petpooja-sync.yml`) and the log lines it collects
from the Vercel route.

**A run can also fail on a machine that is on.** On **20 Dec 2026** the
office Mac woke at 05:00 without a network: every report failed with
`getaddrinfo ENOTFOUND billing.petpooja.com` and `oauth2.googleapis.com`,
and the pull ended *"0 of 6 reports could be fetched"*. The hosted pull
failed the same morning, on **group 9 (HTTP 500)**.

Both leave the same symptom — bills Petpooja has and the books do not — so
the first question is always **which runner failed**, and the lines to look
for are `ENOTFOUND` (the machine had no network) and `Report group 9 failed
with HTTP 500` (the hosted side). A wider purchase refresh
(`gh workflow run petpooja-refresh.yml -f days=120`) brings the bills
current without waiting for the next nightly run.
