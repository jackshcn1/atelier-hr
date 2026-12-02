---
name: aws-lambda-sync
description: "The nightly Petpooja pull runs on AWS Lambda — why Lambda, why it costs nothing, how the job is wired, and what is still switched on."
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

And, asked the same day:

> *"I need it to be 100% free and what images are you talking about?"*

## The account: the paid plan, not the free one

Since October 2025 a new AWS account picks one of two plans, and the
difference is not the price — it is **how long the account lasts**.

| | Free plan | Paid plan |
|---|---|---|
| Charges | none while the credits last | pay-as-you-go after them |
| The always-free allowances | included | included |
| Services | a subset | all of them |
| **The end** | **the account closes** after 6 months or when the credits run out | it never closes |

**The paid plan is the right one here**, and the free plan would have been
a trap: it closes the account after six months, so the nightly pull would
stop without warning and, ninety days later, AWS would delete the account
and its contents. That is the opposite of "independent of the office
computer" — it would have been "works for six months, then stops".

The paid plan is still free for this job, because everything the job uses is
inside an always-free allowance, and the budget alarm would say so if that
ever stopped being true.

**The credits are not what pays for this job.** Both plans get the same
money — $100 at sign-up and up to $100 more for trying services out — so
the credits are not a reason to pick one plan over the other. They are a
*cushion* for anything you do in AWS that is not inside a free allowance,
and they expire (AWS's own pages disagree on whether that is 6 or 12
months, so plan for 6).

This job never touches them. Every part of it sits inside an allowance that
does not expire and does not need credits, so the bill is zero whether or
not the credits exist. What the credits *do* give the owner is a second
line of defence: if something ever went wrong, the charge would come out of
the credits before it reached the card — and the one-cent alarm would still
say so.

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

## It costs nothing — and how we know

Every part of it is inside a free allowance that **never expires**:

| | The free allowance | What we use |
|---|---|---|
| **Lambda** (the computing) | 1,000,000 requests and 400,000 GB-seconds a month, for ever | 2 GB for ~340 s a night ≈ **23,600 GB-s** (6%) and ~34 requests |
| **EventBridge Scheduler** (the two clocks) | 14,000,000 invocations a month, for ever | 34 |
| **Parameter Store** (the record) | 10,000 parameters, free | 5 |
| **KMS** (the encryption on the secrets) | 20,000 requests a month free; the `aws/ssm` key AWS creates for us has no monthly fee | about 124 a month (4 written once, 4 read a night) |
| **CloudWatch Logs** | 5 GB a month in, 5 GB kept | about 2 MB |
| **S3** (the bundle) | **nothing is stored** — the bundle is taken out of the bucket once the function has its own copy of the code | 0 bytes |
| **AWS Budgets** (the alarm) | a budget that only sends a mail is free | 1 |
| **ECR** (an image) | **500 MB for one year, then $0.10 a GB** | not used |

**Two guarantees, not one.** The job is inside the free allowances, *and*
there is an alarm set: a budget of one cent a month that mails the owner as
soon as more than a cent is charged. So "it should be free" and "you would
know if it weren't" are both true. (A budget that only sends mail is free —
AWS charges for budgets that *act*, not for budgets that watch.)

The bundle's name in the bucket carries the time it was built, and it is
removed once the function has its own copy — otherwise a new bundle would
look like the old one and the function would keep running the old code.

**What "an image" means.** A Lambda function can be handed over two ways: as
a **zip** of the program, or as a **container image** — a copy of a whole
operating system with the program inside it, kept in AWS's image store. A
browser does not fit in a zip on its own (Chromium alone is 67 MB
compressed), so the image was the first answer.

But the image store is the one part that is **not free**, and it cannot be:
a *public* registry has 50 GB free, but **Lambda cannot read from a public
gallery** — the image has to live in a private repository in your own
account. A private repository gets 500 MB free for the first year and is
charged $0.10 a GB after that, and the image was carrying a whole operating
system, so it was always going to be about 770 MB.

**The fix was the size, not the plan.** The bundle is only what the job
needs, and it is **98 MB packed, 177 MB unpacked** — Lambda's limit is 250 MB
unpacked. Two cuts made it fit, and both are mechanical:

- **The website's own framework** (Next.js and its 210 MB of parts) is out.
  The pull never reads a page: the only file in the project that imports it
  is `lib/sessionUser.js`, which is about who is signed in to the website,
  and nothing the pull reads uses it.
- **Every type definition** is out — 172 MB of them, nearly all of Google's.
  They are the shapes of the code for an editor to check; nothing loads them
  at runtime.

The Google library loads all 338 of its API families when it starts, so the
API folders themselves have to stay; the type definitions inside them are
what goes.

## How the job is wired

- **`lib/nightlyPull.js`** — the pull itself. It is shared by the office
  computer, the Vercel route and Lambda, so the three cannot drift apart.
  The reports, the order they are pulled in, the sheets, the reviews and the
  mail are all in there.
- **`lambda/nightly-sync.mjs`** — the wrapper. It is the only Lambda-shaped
  part: the secrets, the record of what has been pulled, the browser, and the
  mail.
- **`scripts/build-lambda-bundle.sh`** — packs the pull into the bundle the
  function is made of: the code, the libraries, the browser, and **no
  credentials**.
- **`lambda/template.yaml`** — the function, its role and its two clocks.
- **`scripts/setup-aws-lambda.sh`** — one command. It packs the bundle, puts
  it in a bucket, puts the four secrets into Parameter Store, and creates
  the function and the clocks.

### Two jobs, not one

| Job | When | What |
|---|---|---|
| `nightly` | every day at 05:00 IST | the night's six reports, the accountant's sheet, the feedback sheet, the Google reviews |
| `weekly` | Sundays at 05:15 IST | the older half of the customer history, which does not change with the day |

They are separate because a Lambda is allowed to run for fifteen minutes.
The night's own work takes about six. The history pull has been known to
take more than five on its own, and on the hosted run it was cut off at the
five-minute mark and retried — so it gets a run of its own rather than
being crowded out of the night's.

### The secrets

The four true secrets — the database key, the Petpooja password, the mail
password and the Google private key — are **not** in the function's
settings. They are SecureStrings in Parameter Store, and the function's
role may read those four and nothing else. The other settings are not
secret and are ordinary environment variables.

They are uploaded from the office computer by the setup script, and the
upload never puts a value on a command line (a command line is visible to
every other process on the machine).

### The record of what has been pulled

`/atelier/nightly-sync/state` in Parameter Store says what each job has
done today. It is what stops the day's work being done twice — a manual
run and the scheduled run, or a failed run and its retry — and it is what
makes the failure mail go out **once** a day rather than once per attempt.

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
written by the engine and read by **nothing** — `lib/financeForecast.js`
reads `finance_monthly_revenue`, and no page reads those three.

### What was NOT trimmed

The 90-day customer orders and reviews windows were **left alone**. Narrowing
them would change the Customer section's windowed figures — the "our average"
and the order counts — and that is exactly what the owner said must not
happen.

## The state of the deployment

**The code is ready. The deployment is waiting on an AWS account**, which
does not exist yet on this machine (no AWS CLI, no `~/.aws`, no account).
Nothing about the job can be proven until the account is there.

What is proven now, on the office computer, with real runs:

- both trims behave as described above;
- the shared pull runs end to end — **6 reports pulled, 0 failed**, the
  invoice sheet, the feedback sheet and the Google reviews, **"The books are
  up to date"**;
- the whole night takes **339 s** (251 s of reports, 3 s of the invoice
  sheet, 2 s of the feedback sheet, 83 s of the reviews);
- **and the bundle itself pulls the whole night**: the packed bundle was
  unpacked and the pull was run from it, from the bundle's own code and the
  bundle's own trimmed libraries — **6 reports pulled, 0 failed**, in 335 s.
  That is the proof that the bundle has everything the job needs, which is
  the one thing a bundle can be short of.

314 checks pass and the production build is clean.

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
