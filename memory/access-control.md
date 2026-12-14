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

## The person's own layer is an override, not a copy

**A key is in the person's own layer only when it is doing something.**

Until 14 Dec 2026 every row in `employee_access` carried **a full copy of every
key in the catalogue** — sixty-six to seventy a person, almost all of them
saying exactly what the blanket already said. They were never a decision: the
migration that made the blanket copied each profile's whole map across, so a
row that repeated the blanket was made at that moment and has meant nothing
since.

It had one consequence that mattered: **the blanket could not reach anybody.**
A key the own layer carried was the answer, whatever the blanket said — so
changing the blanket changed nobody, and the check *"the blanket itself can be
changed and put back"* had been failing because of it.

So a key is kept only when:

1. **the person was told otherwise** — their answer differs from the blanket's,
   whether they have something everybody does not or are shut out of something
   everybody has; or
2. **the key is holding a door shut** — a power carries what it needs to be
   used (`manage_quotes` carries `view_quotes`), and a person told *not* to
   read the book keeps that refusal even when the blanket says nothing about
   the book.

**A key that merely equals the blanket can still be doing work**, so this is
worked out against the real merge and never by comparing keys.

The rule is in `lib/accessTrim.js` (`trimOwnLayer()`), and it calls the same
`mergeAccess()` the site uses, so the two cannot disagree. **The database has
the same rule** — `access_merge()` and `access_trim()`, left in place by
`supabase/migrations/20261214170000_trim_redundant_permission_keys.sql` — and
the check holds the two to the same answer, so a re-run of the migration would
do the same work.

**The write paths keep it that way**: a role preset and a new account are
trimmed against the blanket before they are stored (`app/api/admin/user-access/route.js`,
`app/api/admin/create-user/route.js`). The answer in force is the same either
way — only the wording is shorter.

**The migration refused to run unless nothing moved.** For each person it
worked out the answer in force, the answer the database already holds in
`profiles.permissions`, and the answer after the trim, and stopped if they did
not agree. It took **757 stored keys down to 33**, and every one of the
thirteen people could open exactly the same seventy-three keys afterwards.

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

**The employee's own record decides who may sign in.** Not the accounts table,
and not who happens to have signed in — those are consequences of it.

- **An employee is made a user when their profile is made and they are marked
  as still employed.** The account is there before they arrive, so their access
  can be set before they arrive too. It is made by `lib/employeeAccounts.js`,
  called from the employee page, the bulk import, the recruitment handover and
  the exit clearance.
- **Only an employee who is still employed, with a registered email, may ask for
  a login code.** The login page asks `/api/auth/login-code` first; anybody else
  is told they are **not a member of the organisation**. The account is never
  made from the login page — so nobody can get in by typing an email address.
- **An employee with no email on file cannot sign in at all** — the code goes
  by email. Their access can still be set in the matrix, waiting for them.
- **The two super admins are not on the employee list.** They are the owner's
  own accounts, they may open everything, and the employee's rule never
  touches them.

### The code is sent by our own mailer

**The free tier's sign-in mail carries a link and no code**, and the email
templates cannot be changed on a free project — the platform refuses them.
So the code is made on the server (`admin.generateLink`, the same mechanism
the sign-in service uses) and **sent by the project's own SMTP**, the same
Gmail account the nightly pull uses. It costs nothing extra.

The page asks the server how many digits the code is, so it never guesses:
this project issues **8-digit** codes (`mailer_otp_length`), and the old page
said "6" and stopped the input at six — so an employee could never have typed
their code.

**If our mail cannot go out, the employee is not locked out.** The server says
so and the browser asks the sign-in service for a link instead, which does not
depend on our mail working. Being locked out is not an option.

The code is verified by the ordinary `verifyOtp` with the public key, so it is
not a shortcut round the gate — the code only exists for an address the gate
has already said yes to.

### Access is revoked the moment they have left

The owner's words: *"an employee on notice needs to retain all the same access
as a regular employee, until their status is moved to LEFT or TERMINATED or any
other status that indicates they are no longer employed here."*

So the rule is a **shortlist of the statuses that mean "still employed"**:

```js
export const EMPLOYED_STATUSES = ['active', 'on-notice'];   // lib/employmentStatus.js
export const LEFT_STATUSES = ['exited', 'left', 'terminated'];
```

**An employee serving notice keeps everything a regular employee has** — their
access, their payslips, their variable pay, and their place on the team lists
(payroll, tasks, checklists, assets, compliance, the feedback form's waiter
picker). `left` and `terminated` are **real status values**, so the owner can
say it as they mean it; `exited` stays as it was.

**Shortlist on purpose.** Anything not on the employed list has left — so a
status nobody has thought of yet **shuts the door**, and the safe answer is
the one that closes it.

The rule lives in **two** places, which agree:

1. **A trigger on `employees`** (`sync_employee_access_status()`) keeps
   `profiles.access_status` in step with the record, however the row was
   written — the employee page, the exit clearance, the bulk import, or a
   script at three in the morning. It only acts when the **status** or the
   **deletion** has changed, so an unrelated edit never undoes a deliberate
   revocation.
2. **The application** (`lib/employeeAccounts.js`) also makes the account,
   writes the answer in force, and **ends the sessions**.

**`lib/employmentStatus.js` is the pure module both of them read** — no server,
no database, no secrets — so the pages and the routes can ask the same
question. `tests/access-verify.mjs` holds the database's trigger to the same
list, so the two cannot drift apart.

**The one line to change** if the employed list ever moves:

```js
export const EMPLOYED_STATUSES = ['active', 'on-notice'];   // lib/employmentStatus.js
```

...and the trigger in `supabase/migrations/20261212100000_employment_status_rule.sql`
with it.

### A forced sign-out is a ban

Supabase holds the sessions, so **a ban ends every session the person has, at
once** — not just the next page they open. `admin.updateUserById(id,
{ ban_duration })` does it; `'none'` lifts it. The server also refuses a
revoked profile before any permission is checked, so an ex-employee cannot
read anything even in the moment before the ban lands.

**The ban kills the token, so the request never reaches the route.** The
middleware asks the sign-in service who the caller is, the service says the
account is banned, and the request is **redirected to the sign-in page** —
which is the forced sign-out the owner asked for, seen from the browser. The
route's own guard answers 401 with `signOut` for the case where the token is
still good.

**supabase-js's `getUserById` does not carry `banned_until`** — the field is
dropped by the library. Read the raw admin API
(`GET /auth/v1/admin/users/{id}`) when the ban itself has to be checked.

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
  const { denied } = await requirePermission(req, 'view_bills');
  if (denied) return denied;
  ```
  The answer is called **denied**, not `error`: a route already calls its own
  database error `error`, and two `const { error }` in one function is a syntax
  error rather than a mistake.

  **The guard must be destructured as `{ denied }`.** Writing
  `{ error: denied }` reads a property that is not there, so `denied` is
  always `undefined` and **the guard never fires** — the route answers to
  everybody. That mistake was in every route but one until 9 Dec 2026, when
  the test *"a route refuses somebody who may not open it"* caught it.

  The guard reads **the bearer token or the session cookie**, because a page
  in the browser often sends no `Authorization` header at all and lets the
  cookie speak.

  **A revoked profile is refused before anything else**, administrator or not:
  an employee who has left must not read anything — not even the pages an
  administrator would open. The refusal carries `signOut`, so the browser
  knows to end the session.

The routes that are **not** guarded on purpose: `/api/sync` and
`/api/sync-petpooja` (the scheduler and the office computer call them with a
shared secret, not a person), `/api/google-drive/*` (the browser and Google's
callback), `/api/admin/create-user` and the variable pay snapshot (they carry
their own administrator check).

## The matrix

The **Settings module → Users tab** holds the matrix, in two parts:

- **The main table: "Everyone" and the administrators.** The blanket is the
  first column, and the administrators stand beside it. Their columns are
  locked — an administrator may open everything whatever the matrix says, so
  a tick that could be taken away but would not take effect would be a lie.
- **Below it, the active employees**, as a list. Clicking one opens that
  employee's own access beside the blanket they start from, with a role
  preset to start them on. One person, one screen — and the main table is
  never a wall of columns.

An employee who has never signed in is on the list too — what they may open
can be set before they arrive.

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
twice. **There is no Save button, and the page says so** — the owner asked
whether the changes were saved, and the answer is in the page.

## The Administrators page

`/settings/users` is the **Administrators** page, and it is about the accounts
that are **not** made from an employee record. It adds an account, gives it a
role preset, sets its department scope, and revokes it again.

**Revoking an account signs the person out** — it is the same ban the
employee rule uses, so "revoke access" and "signed out" are the same act.

**The employee accounts are shown on that page but not managed from it.** Their
standing comes from their employee record, and their access is set in the
matrix. The page says so, and links into the matrix for each of them.

The per-user toggles that used to be on the accounts page are **gone** — the
matrix is the one place access is set, so there is one answer and not two.

## The Settings module

Settings is a module of its own: a card on the home page, and
`/settings?tab=<module>` with a tab for each module whose settings there
are — General, HR, Operations, Finance, Customers, Quotes, Users.
