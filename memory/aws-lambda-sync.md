---
name: aws-lambda-sync
description: "The nightly Petpooja pull runs on AWS Lambda — why Lambda and not the office computer, how the job is wired, what it costs, and what is still switched on."
metadata:
  node_type: memory
  type: project
  modified: 2026-12-02T00:00:00.000Z
---

# The nightly pull runs on AWS Lambda

## What the owner asked for

On 2 December 2026, after the pull had been moved to the office computer:

> *"Set up an AWS Lambda job for the daily Petpooja sync so it runs
> independently of the office computer. Also trim the hosted pulls if you feel
> they are unnecessary or repetitive, as long as they don't impact any of the
> current reports."*

Two things in that sentence: the job moves off the computer, and the waste is
cut **without changing what any report contains**.

## Why Lambda is the right host — and why it is the only one that is

The gate on moving this job is **Petpooja's IP policy, not the price**.

Petpooja's edge turns away most datacentres with a bare nginx 403 — the
request never reaches the application:

| Host | Its addresses are | Petpooja answers? |
|---|---|---|
| GitHub Actions (Azure) | datacenter | **no** — raw nginx 403, verified 19 Nov 2026 |
| Vercel (AWS) | datacenter | yes — it worked every night for a month |
| The office computer (a home line) | ordinary | yes |
| **AWS Lambda (AWS)** | datacenter | yes — the same kind of address Vercel used |

So a free host is only usable if Petpooja answers it, and AWS is the one
candidate whose addresses are **already known to work**. That is the whole
reason this is Lambda and not something else free.

The other reason is the one the owner gave: **a function is always switched
on**. The computer has to be awake, plugged in and online, and when it is
not, the books are a day behind and nobody is told. A computer that is off
also cannot send the failure email — the noon checkpoint covers *"on but shut
in the morning"*, never *"never switched on"*.

## What it costs

The free tier includes a million requests and 400,000 GB-seconds a month.
This job is 2 GB for about 340 seconds, once a day, plus the weekly history:

| | |
|---|---|
| The nightly job | 2 GB × ~340 s × 30 = **~20,400 GB-s** |
| The weekly history | 2 GB × ~400 s × 4 = ~3,200 GB-s |
| **Total** | **~23,600 GB-s of 400,000** — about 6% |

The schedules (EventBridge Scheduler), the record of what has been pulled
(Parameter Store) and the logs (CloudWatch) are free. **ECR storage is not**:
the image is about 1.5 GB, which is a few cents a month above the free tier.
That is the honest number to say — it is not zero, and it is not a trap.

## How the job is wired

- **`lib/nightlyPull.js`** — the pull itself. It is shared by the office
  computer, the Vercel route and Lambda, so the three cannot drift apart.
  The reports, the order they are pulled in, the sheets, the reviews and the
  mail are all in there.
- **`lambda/nightly-sync.mjs`** — the wrapper. It is the only Lambda-shaped
  part: the secrets, the record of what has been pulled, the browser, and the
  mail.
- **`lambda/Dockerfile`** — the image. A Lambda **layer** holds 50MB and
  Chromium alone is 67MB compressed, so the browser cannot travel as a zip
  and the job needs a container image.
- **`lambda/template.yaml`** — the function, its role and its two clocks.
- **`scripts/setup-aws-lambda.sh`** — one command. It builds the image **in
  AWS** (so nobody has to install Docker on the office computer), puts the
  four secrets into Parameter Store, and creates the function and the clocks.

### Two jobs, not one

| Job | When | What |
|---|---|---|
| `nightly` | every day at 05:00 IST | the six reports, the accountant's sheet, the feedback sheet, the Google reviews |
| `weekly` | Sundays at 05:15 IST | the older half of the customer history |

They are separate because **a Lambda may run for fifteen minutes**. The
night's own work takes about six. The history pull has been known to take more
than five on its own, and on the hosted run it was cut off at the five-minute
mark and retried — so it gets a run of its own rather than being crowded out
of the night's.

### The secrets

The four true secrets — the database key, the Petpooja password, the mail
password and the Google private key — are **SecureStrings in Parameter
Store**, not environment variables, and the function's role may read those
four and nothing else. They are uploaded from the office computer by the
setup script, and the upload never puts a value on a command line (a command
line is visible to every other process on the machine).

### The record of what has been pulled

`/atelier/nightly-sync/state` in Parameter Store says what each job has done
today. It is what keeps the day to **one pull and one login** — a manual run
and the scheduled run, or a failed run and its retry, do not both reach
Petpooja — and it is what makes the failure mail go out **once** a day rather
than once per attempt.

## The trims, and what each one is allowed to touch

The owner said: trim the hosted pulls *"as long as they don't impact any of
the current reports"*. So the rule was **the books must read exactly the
same afterwards**.

### Trim 1 — the Executive Sales Summary was downloaded three times a night

`scripts/petpooja-sync.mjs`, `syncCalendarMonthRevenue()`. The retry loop
allowed a second attempt for a report that did not take the date range — and
that case `continue`s before it reaches the end of the loop. But when the
write **succeeded**, the loop went round again anyway, and the report was
downloaded a **second time with the same date range** — the same file, byte
for byte.

Measured, the morning run and the afternoon run of 2 December 2026:

| | Downloads of the Executive report | Bytes |
|---|---|---|
| before | **3** — the pay-cycle one, the calendar month, and the calendar month again | 22,477 + 18,928 + 18,928 |
| after | **1** — the calendar month | 18,935 |

The figure moved (40,327.84 → 46,436.03) because the **day** moved — more
orders by the afternoon — not because of the trim.

### Trim 2 — the pay-cycle revenue split was downloaded to write nothing

The pay-cycle half of the Executive report feeds **variable pay only**: its
three figures go into the variable-pay metric rows, and a finance-only run
writes nothing to those rows because the metric writer stops at the door.

So the nightly run was fetching a report spread over seventeen sheets and
writing **nothing at all**, every night. It is now skipped in a finance-only
run, and the group is counted on the calendar-month pull instead — which is
what the finance pages read (`finance_monthly_revenue`).

Checked before cutting: `rev_dine_in`, `rev_pick_up` and `rev_delivery` are
written by the engine and read by **nothing** — `lib/financeForecast.js` reads
`finance_monthly_revenue`, and no page reads those three.

### What was NOT trimmed

The 90-day customer orders and reviews windows were **left alone**. Narrowing
them would change the Customer section's windowed figures — the "our average"
and the order counts — and that is exactly what the owner said must not
happen.

## The state of the deployment

**The code is ready. The deployment is waiting on an AWS account**, which
does not exist yet on this machine (no AWS CLI, no `~/.aws`, no account).
Nothing about the job can be proven until the account is there.

What is proven now, on the office computer, with a real run:

- both trims behave as described above;
- the shared pull runs end to end — **6 reports pulled, 0 failed**, the
  invoice sheet, the feedback sheet and the Google reviews, **"The books are
  up to date"**;
- the whole night takes **339 s** (251 s of reports, 3 s of the invoice
  sheet, 2 s of the feedback sheet, 83 s of the reviews) — about the same as
  before the trims, because the customer orders dominate.

## What is still switched on, and must be switched off by hand

**One pull, one login.** Two hosts pulling the same night is how Petpooja
turns away the second login — that is the 16 November *"the password box
never appeared"* failure.

So, **once the Lambda job has worked for a night**:

1. the GitHub job (`.github/workflows/petpooja-sync.yml`) — comment the
   schedule out;
2. the launchd job on the office computer —
   `launchctl bootout "gui/$(id -u)/com.atelier.nightly-sync"`.

The Vercel route stays: it is still the way the backfills and the 90-day
purchase refresh are asked for.

## The other free host, and why it was not chosen

**Oracle Cloud Always Free** is the runner-up: 2 ARM OCPU and 12 GB, free
for ever. It was not chosen because its free instances are scarce (they are
often unavailable), a card is required, and — the same gate as everything
else — **Oracle's addresses may be turned away by Petpooja**, which is a
question no amount of reading the price list answers.
