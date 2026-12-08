# Access — who may open what

Every feature of the site has a name in one catalogue, and every person holds
a set of them. The owner asked for **each user's access to each of the
different features available across the complete ERP site** to be
controllable, and this is how it is done.

## The catalogue

`lib/permissions.js` holds the whole list, grouped by the module each feature
belongs to:

    Employees & Personal Data   view_employees, edit_employees, view_salary …
    Payroll & Bank Payouts      view_payroll, finalize_payroll …
    Operations                  view_assets, manage_maintenance …
    Finance                     view_finance, enter_bills, view_bills …
    Customers                   view_customers, view_reviews …
    Quotes                      view_quotes, manage_quotes …
    Calendar                    view_calendar …
    Sales & Marketing           view_sales, view_marketing …
    Documents                   view_documents …
    Administration & Security   manage_settings, manage_users …

Each entry carries its label, what it is for, and two flags:

- `open: true` — the feature is open to everybody until somebody is told
  otherwise. The self-service pages are: my own payslips, my own variable
  pay, the documents, the checklists, the tasks, the calendar, and the
  operations pages the employee navigation always showed.
- `adminOnly: true` — the power is a super admin's alone and cannot be given
  away: deleting an employee, overriding a locked bank number.

## The answer

`can(profile, key)` is the one place the question is answered:

1. A **super admin** or an **admin** may open everything.
2. A key that is **not in the catalogue** is allowed — a feature nobody has
   catalogued is never locked away by accident.
3. A key somebody **was told about** is answered by what they were told:
   `true` or `false`, written into `profiles.permissions`.
4. A key **nobody was told about** falls back to the feature's own default:
   open for the self-service pages, shut for everything else.
5. A key that is **`adminOnly`** is refused to everybody but a super admin,
   whatever the row says.

A key may also **carry** another (`implies`): `manage_quotes` carries
`view_quotes`, and `manage_quote_settings` carries it too — somebody who may
raise a quote may read the book it goes in.

## The presets

`PRESETS` in the same file is what the four roles start with. **They are the
access everybody had before the matrix existed** — the employee navigation
showed the finance overview, the customers and the sales figures to everybody,
and those are still in the employee preset. Nothing changes until somebody
changes it, and the matrix is there to change it.

The presets are also written into the database by the migration
`supabase/migrations/20261208200000_add_quote_settings_and_access.sql`, which
fills the new keys into the accounts that already exist.

## Where the answer is asked

- **The navigation** (`app/components/Navbar.js`) — every link carries the
  permission it needs (`perm`), and a link the person may not open is not
  offered. A group left with no links is not offered either.
- **The routes** — `lib/access.js` gives every route one line:
  ```js
  const { error: denied } = await requirePermission(req, 'view_bills');
  if (denied) return denied;
  ```
  The answer is called **denied**, not `error`: a route already calls its own
  database error `error`, and two `const { error }` in one function is a syntax
  error rather than a mistake.

  The guard reads **the bearer token or the session cookie**, because a page
  in the browser often sends no `Authorization` header at all and lets the
  cookie speak.

The routes that are **not** guarded on purpose: `/api/sync` and
`/api/sync-petpooja` (the scheduler and the office computer call them with a
shared secret, not a person), `/api/google-drive/*` (the browser and Google's
callback), `/api/admin/create-user` and the variable pay snapshot (they carry
their own administrator check).

## The matrix

The **Settings module → Users tab** holds the matrix: every feature down the
side, every person across the top, a tick each. The tick is the answer **in
force**, not the tick that was set — so an open tick means open, whether it
was granted or is open to everybody. A tick is saved the moment it is
clicked (`app/api/admin/user-access/route.js`).

**An administrator's column is locked.** A super admin and an admin may open
everything whatever the matrix says, so there is nothing to set for them —
the matrix shows their ticks and refuses to let them be taken away, and the
route refuses the change as well. A tick that could be unticked but would not
take effect would be a lie.

The per-user toggles that used to be on the users page are **gone** — the
matrix is the one place access is set, so there is one answer and not two.

## The Settings module

Settings is a module of its own: a card on the home page, and
`/settings?tab=<module>` with a tab for each module whose settings there
are — General, HR, Operations, Finance, Customers, Quotes, Users.
