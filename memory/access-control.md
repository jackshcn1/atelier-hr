# Access — who may open what

Every feature of the site has a name in one catalogue, and every person holds
a set of them. The owner asked for **each user's access to each of the
different features available across the complete ERP site** to be
controllable, and this is how it is done.

## The three levels

Access is three things, and each lives in exactly one place:

| | what it is | where it lives |
|---|---|---|
| **the blanket** | what **every** employee gets | `access_settings.blanket` — one row |
| **the person's own** | what **one** employee has on top of it | `employee_access.permissions` |
| **the answer in force** | the two of them put together | `profiles.permissions` |

**The person's own layer wins over the blanket, in both directions.** It can
add access and it can take access away. A key nobody has been told about at
either level falls back to the feature's own default.

`mergeAccess(blanket, own)` in `lib/permissions.js` is the one rule for
putting the two together. The route that writes it into the database and the
test that checks it both call that function, so there is one answer and not
two.

**The answer in force is written into `profiles.permissions`**, because that is
what the routes read (`lib/access.js`) and what the database's own row-level
checks read (`has_permission()` and `is_admin()`). The two layers are the
truth; `profiles.permissions` is kept in step with them.

## The catalogue

`lib/permissions.js` holds the whole list, grouped by the module each feature
belongs to:

    Employees & Personal Data   Employee profiles, Sensitive info, Salaries …
    Payroll & Bank Payouts      Payroll calculations, Bank payments …
    Operations                  Assets, Maintenance, Compliance …
    Finance                     Finance overview, Bills, Suppliers …
    Customers                   Customer list, Reviews, Feedback …
    Quotes                      The quote book, Quote settings …
    Calendar                    The calendar …
    Sales & Marketing           Sales analytics, Marketing spends …
    Documents                   Documents, Job descriptions …
    Administration & Security   Settings, User management …

### Read and write are two permissions

A feature is a capability, and it has a **read** half and a **write** half —
"see the bills" is not "mark a bill paid". A feature carries a read key, a
write key, or both:

    { key: 'bills', label: 'Bills', read: 'view_bills', write: 'manage_bills' }

**The permission keys have not changed** — `view_bills` and `manage_bills` are
still the words the database knows. What changed is that the matrix shows
them as the two halves of one feature, so the owner can turn on "see it" and
"change it" separately. The matrix draws **R** and **W** side by side.

Two flags travel with a feature:

- `open` — the levels that are open to everybody until somebody is told
  otherwise. The self-service pages are: my own payslips, my own variable
  pay, the documents, the checklists, the tasks, the calendar, and the
  operations pages the employee navigation always showed.
- `adminOnly` — the power is a super admin's alone and cannot be given away:
  deleting an employee, overriding a locked bank number.

## The answer

`can(profile, key)` is the one place the question is asked:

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

## How an employee signs in, and what that makes them

**Nobody has to make an account for an employee.** The login page sends a
six-digit code to the email address, with `shouldCreateUser: true` — so
Supabase makes the account on the spot the first time an employee asks for a
code. A database trigger, `handle_new_user()`, then finds the employee by
email and writes their `profiles` row: their name, their department, their
role, and **the blanket and their own layer put together**.

So:

- **An active employee with an email on the employee list becomes a user the
  moment they ask for a login code.** Nothing else is needed.
- **An employee with no email on file cannot sign in at all** — the code goes
  by email. Their access can still be set in the matrix, waiting for them.
- **The two super admins are not on the employee list.** They are the owner's
  own accounts, and they may open everything.

## The presets

`PRESETS` in the same file is what the four roles start with. **They are the
access everybody had before the matrix existed** — the employee navigation
showed the finance overview, the customers and the sales figures to everybody,
and those are still in the employee preset. Nothing changes until somebody
changes it, and the matrix is there to change it.

The **blanket** is seeded the same way: it hands over exactly what an
employee could open yesterday — the pages that were open to everybody, plus
the pages the Employee preset opened. Every key is written down, the ones
that are off as well as the ones that are on, so the blanket says what it
means.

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
side, **every active employee** across the top, and the blanket in the first
column. An employee who has never signed in is a column too — what they may
open can be set before they arrive.

The tick is the answer **in force**, not the tick that was set. A cell has
three states, and clicking it moves through them:

| the cell | what it means |
|---|---|
| hollow and grey | follows everyone, and nobody gets it |
| pale accent | follows everyone, and everybody does get it |
| solid accent | set for this person |
| red | taken away from this person |

A tick is saved the moment it is clicked (`app/api/admin/user-access/route.js`),
and the route answers with the new answer in force, so the matrix never asks
twice.

The **Accounts** page beside it (`/settings/users`) adds an account, gives it
a role preset and revokes it again. **A preset is the person's own layer**,
so it goes to the same place the matrix writes and does not disturb the
blanket.

The per-user toggles that used to be on the accounts page are **gone** — the
matrix is the one place access is set, so there is one answer and not two.

## The Settings module

Settings is a module of its own: a card on the home page, and
`/settings?tab=<module>` with a tab for each module whose settings there
are — General, HR, Operations, Finance, Customers, Quotes, Users.
