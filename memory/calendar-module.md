# The Calendar

The calendar is one reading of three sets of dates that are already on the
books. It is its own main module in the navbar and its own card on the home
page.

  a routine service   an asset with a service schedule — the AC that is
                      serviced every six months
  a compliance date   a licence that expires, a duty that comes round again
  a warranty          the last day of the maker's cover

## What may be written

- `assets.maintenance_cadence` — `monthly`, `quarterly`, `half_yearly`,
  `annual`, or **null**. Null means no schedule, and an asset with no
  schedule does not come up on the calendar at all. Most assets have none.
- `assets.maintenance_task` — what is done ("Cleaning", "Filter change"). The
  thing being serviced and the work being done are two different things: a
  "gas burner" is the asset, "cleaning" is what is done to it.
- `assets.maintenance_since` — the day the cycle runs from. The next service
  is a cadence after this day.

The migration is `supabase/migrations/20261130150000_add_asset_maintenance_cadence.sql`.

## The rules

- **The cycle runs from the day the schedule was set**, not from the day the
  thing was bought. A schedule given to an old machine is due a cadence from
  now — not years ago, which would put it on the calendar as overdue before
  anybody had a chance to do anything about it.
- **If the books already say when it was last serviced**, the cycle runs from
  that day (`assets.last_maintenance_date`), so the date is honest rather
  than merely safe.
- **The window is 90 days**, the same one the reminder mail uses
  (`lib/complianceReminders.js` `REMINDER_WINDOW_DAYS`). The month grid shows
  every date, whatever month it falls in; only the "Coming up" list is cut to
  the window.
- **Nothing is created on its own.** A routine that comes due is something
  the owner schedules from the page. "Schedule the job" raises a real
  maintenance job against the asset (service type "Routine Service", status
  `pending_approval`); "Mark serviced" says the work was done, so the next
  one is a cadence later.
- **A routine with a job already open says so** (`markOpenJobs`), so the same
  work is not raised twice.
- **A finished routine job moves the asset's cycle on** — the service happened
  on the day it was finished, so `maintenance_since` and `last_maintenance_date`
  both become that day. This happens in the jobs route, where the change
  happens, not on the page.

## Where the planning lives

`lib/calendar.js` holds the pure planning, apart from the pages and the
routes, so every reader says the same thing about the same row:

- `CADENCES`, `cadenceLabel()` — how often a thing is serviced
- `nextServiceDue(asset)` — when an asset's next service is due
- `routineEntries()`, `complianceEntries()`, `warrantyEntries()` — the three
  kinds of date
- `calendarEntries()`, `calendarFigures()` — everything, soonest first, and
  the four figures
- `monthGrid(year, month)` — the days of a month, padded to whole weeks,
  Monday first
- `markOpenJobs(entries, jobs)` — the routines that already have a job open

It reads `daysUntil` / `dueDateOf` / `nextDueFrom` from `lib/compliance.js`
and `warrantyTill` from `lib/assets.js`, so the calendar, the compliance
register and the asset register cannot disagree about a date.

## The proof

`npm run test:calendar` — the rules (no database) and the real books (the
routes, a real signed-in session, a real browser), cleaning up after itself.
