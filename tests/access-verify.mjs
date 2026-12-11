/*
 * tests/access-verify.mjs
 *
 * **Who may open what**, and **our own details on the proforma**.
 *
 * Two things are checked here:
 *
 *   1. **The rules of access.** The catalogue in `lib/permissions.js` — who may
 *      open what, what a super admin alone keeps, and what a power carries
 *      with it. Pure, so it is checked without a database.
 *   2. **The quote settings.** The billing address, the bank details, the
 *      default terms and the contact details on the letterhead: they are read
 *      through the real route, changed through the real route, and the change
 *      is seen on the printed sheet — and then put back, so the run leaves the
 *      books as it found them.
 *
 * Run: npm run test:access
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

import { can, MODULES, PERMISSIONS, PRESETS, DEFAULT_BLANKET, mergeAccess } from '../lib/permissions.js';
import { watchForStaleScripts } from './browser-helpers.mjs';

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter(l => l.trim() && !l.trim().startsWith('#'))
    .map(l => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
    })
);
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const APP = process.env.VERIFY_APP_URL || 'http://localhost:3000';

Object.assign(process.env, env);

const { createClient } = await import('@supabase/supabase-js');

// **The employee's own record decides who may sign in.** The library is read
// here so the rule can be checked on its own, without a database.
const { accessRevoked } = await import('../lib/employeeAccounts.js');

// **The rule itself, in one pure place** — so it can be checked without a
// database, and so the database's own trigger can be held to the same list.
const {
  EMPLOYED_STATUSES,
  LEFT_STATUSES,
  carriesLeavingDate,
  hasLeft,
  isEmployed,
  statusLabel,
  statusShortLabel,
} = await import('../lib/employmentStatus.js');

const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

let passed = 0;
// Set when the browser is opened. Before that there is nothing to watch.
let staleScripts = () => '';
async function check(name, fn) {
  try {
    const ok = await fn();
    if (ok === false) throw new Error('the check did not hold');
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${error.message}`);
    // **A page that never woke up is the server's fault, not the page's.**
    const note = staleScripts();
    if (note) console.error(`    (${note})`);
    process.exitCode = 1;
  }
}

// ---- the rules -------------------------------------------------------------

await check('an employee who is still employed may sign in, and one who has left may not', () => {
  // **Still employed — the door is open.** An employee serving notice is still
  // employed here, so they keep everything a regular employee has.
  for (const status of EMPLOYED_STATUSES) {
    assert.equal(
      accessRevoked({ status, deleted_at: null }),
      false,
      `an employee on ${status} was refused`,
    );
  }
  // **Gone — the door is shut**, whatever word it is written in.
  for (const status of LEFT_STATUSES) {
    assert.equal(
      accessRevoked({ status, deleted_at: null }),
      true,
      `an employee who has ${status} was let in`,
    );
  }
  // **A status nobody has thought of yet shuts the door too** — the safe
  // answer is the one that closes it.
  assert.equal(
    accessRevoked({ status: 'some-status-nobody-thought-of', deleted_at: null }),
    true,
    'an unknown status opened the door',
  );
  // And a record that has been deleted is shut too.
  assert.equal(
    accessRevoked({ status: 'active', deleted_at: '2026-12-09' }),
    true,
    'a deleted employee was let in',
  );
  // Nobody is no one.
  assert.equal(accessRevoked(null), true, 'somebody who does not exist was let in');
  return true;
});

await check('every status has a name on the screen, and a leaving status carries a date', () => {
  for (const status of [...EMPLOYED_STATUSES, ...LEFT_STATUSES]) {
    assert.ok(statusLabel(status), `${status} has no name`);
    assert.ok(statusShortLabel(status), `${status} has no short name`);
  }
  // Everybody who has gone records the day they went.
  for (const status of LEFT_STATUSES) {
    assert.equal(carriesLeavingDate(status), true, `${status} carries no leaving date`);
  }
  // Nobody still here carries one.
  for (const status of EMPLOYED_STATUSES) {
    assert.equal(carriesLeavingDate(status), false, `${status} carries a leaving date`);
    assert.equal(hasLeft(status), false, `${status} was treated as gone`);
    assert.equal(isEmployed(status), true, `${status} was treated as gone`);
  }
  return true;
});

await check('the database and the application agree on who is still employed', () => {
  // The trigger in the database is the guarantee — so it must use the same
  // list as the application, or the two would answer differently.
  const sql = fs.readFileSync('supabase/migrations/20261212100000_employment_status_rule.sql', 'utf8');
  const rule = sql.match(/NEW\.status in \(([^)]*)\)/);
  assert.ok(rule, 'the trigger does not name the employed statuses');
  const inDatabase = [...rule[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(
    inDatabase.slice().sort(),
    EMPLOYED_STATUSES.slice().sort(),
    'the trigger and the application disagree on who is still employed',
  );
  return true;
});

await check('the catalogue holds every feature of the site', () => {
  // Every module of the navigation has a catalogue entry, and every key in
  // the catalogue is in a module.
  const keys = Object.keys(PERMISSIONS);
  assert.ok(keys.length > 40, `the catalogue holds only ${keys.length} features`);
  for (const module of MODULES) {
    assert.ok(module.features.length > 0, `${module.label} holds nothing`);
    for (const feature of module.features) {
      assert.ok(feature.label && feature.desc, `${feature.key} has nothing to read`);
      // A feature has a read half, a write half, or both — and the two are
      // two different permissions, never the same key.
      assert.ok(feature.read || feature.write, `${feature.key} can neither be read nor written`);
      if (feature.read) {
        assert.equal(PERMISSIONS[feature.read]?.level, 'read', `${feature.read} is not the read half`);
      }
      if (feature.write) {
        assert.equal(PERMISSIONS[feature.write]?.level, 'write', `${feature.write} is not the write half`);
      }
      if (feature.read && feature.write) {
        assert.notEqual(feature.read, feature.write, `${feature.key} uses one key for both halves`);
      }
    }
  }
  return true;
});

await check('read and write are two permissions, and can be told apart', () => {
  // Somebody who may look at the bills may not mark one paid.
  const reader = { role: 'employee', permissions: { view_bills: true } };
  assert.equal(can(reader, 'view_bills'), true, 'the bills were refused');
  assert.equal(can(reader, 'manage_bills'), false, 'marking a bill paid came with reading it');
  // And the other way round is refused too, unless the power carries it.
  const writer = { role: 'employee', permissions: { manage_bills: true } };
  assert.equal(can(writer, 'manage_bills'), true);
  assert.equal(can(writer, 'view_bills'), false, 'writing the bills did not carry reading them');
  return true;
});

await check('somebody who may enter a bill may read the standing costs', () => {
  // A fixed bill has to be ticked off against a standing cost, so the person
  // typing the bill has to be able to see the list. Without this the dropdown
  // on the Invoice Entry form is empty, and the Fixed half of the form cannot
  // be used at all — which is what a staff member found.
  const biller = { role: 'employee', permissions: { enter_bills: true } };
  assert.equal(can(biller, 'view_standing_costs'), true, 'the standing costs were refused');

  // Reading them is not changing them.
  assert.equal(can(biller, 'manage_standing_costs'), false, 'reading the standing costs let them be changed');
  const reader = { role: 'employee', permissions: { view_standing_costs: true } };
  assert.equal(can(reader, 'view_standing_costs'), true);
  assert.equal(can(reader, 'manage_standing_costs'), false, 'reading them let them be changed');

  // And somebody who may not enter a bill is not carried in with it.
  const nobody = { role: 'employee', permissions: {} };
  assert.equal(can(nobody, 'view_standing_costs'), false, 'the standing costs were open to everybody');
  return true;
});

await check('the blanket is what everybody gets, and it says what it means', () => {  // Every key is written down, so nothing is left to a default.
  for (const key of Object.keys(PERMISSIONS)) {
    assert.equal(typeof DEFAULT_BLANKET[key], 'boolean', `${key} is not in the blanket`);
  }
  // The blanket hands over what an employee could open yesterday: the pages
  // that were open to everybody, plus the pages the Employee preset opened.
  const openToAll = Object.keys(PERMISSIONS).filter(k => PERMISSIONS[k].open);
  for (const key of openToAll) {
    assert.equal(DEFAULT_BLANKET[key], true, `the blanket took away ${key}`);
  }
  for (const key of Object.keys(PRESETS.employee.perms)) {
    assert.equal(DEFAULT_BLANKET[key], true, `the blanket took away ${key}`);
  }
  return true;
});

await check('a person’s own layer wins over the blanket, both ways', () => {
  const blanket = { view_bills: true, manage_bills: false };
  // Their own layer adds what the blanket does not give.
  const more = mergeAccess(blanket, { manage_bills: true });
  assert.equal(more.manage_bills, true, 'their own grant was ignored');
  assert.equal(more.view_bills, true, 'the blanket was lost');
  // And it takes away what the blanket gives.
  const less = mergeAccess(blanket, { view_bills: false });
  assert.equal(less.view_bills, false, 'their own refusal was ignored');
  // Saying nothing leaves the blanket's answer alone.
  const same = mergeAccess(blanket, {});
  assert.equal(same.view_bills, true);
  assert.equal(same.manage_bills, false);
  return true;
});

await check('a super admin and an admin may open everything', () => {
  const superAdmin = { is_super_admin: true };
  const adminRole = { role: 'admin' };
  for (const key of Object.keys(PERMISSIONS)) {
    assert.equal(can(superAdmin, key), true, `a super admin may not open ${key}`);
    assert.equal(can(adminRole, key), true, `an admin may not open ${key}`);
  }
  return true;
});

await check('a power a super admin keeps is not anybody else’s', () => {
  const someone = { role: 'employee', permissions: {} };
  for (const key of Object.keys(PERMISSIONS)) {
    if (PERMISSIONS[key].adminOnly) {
      assert.equal(can(someone, key), false, `${key} is not a super admin's alone`);
      // Not even when it is written into the row.
      assert.equal(can({ ...someone, permissions: { [key]: true } }, key), false, `${key} was given away`);
    }
  }
  return true;
});

await check('a feature nobody was told about is open or shut by its own default', () => {
  const someone = { role: 'employee', permissions: {} };
  for (const key of Object.keys(PERMISSIONS)) {
    const expected = PERMISSIONS[key].open === true;
    assert.equal(can(someone, key), expected, `${key} did not follow its own default`);
  }
  return true;
});

await check('what somebody was told about them is what they get', () => {
  const someone = { role: 'employee', permissions: { view_finance: true, view_pnl: false } };
  assert.equal(can(someone, 'view_finance'), true, 'a granted feature was refused');
  assert.equal(can(someone, 'view_pnl'), false, 'a refused feature was allowed');
  // The self-service pages are open to everybody, and a refusal still stands.
  assert.equal(can(someone, 'view_own_payslips'), true, 'the own payslips were refused');
  assert.equal(
    can({ role: 'employee', permissions: { view_own_payslips: false } }, 'view_own_payslips'),
    false,
    'a refusal of the own payslips was ignored',
  );
  return true;
});

await check('a power carries what it needs to be used', () => {
  // Somebody who may raise a quote may read the book it goes in.
  const quoter = { role: 'employee', permissions: { manage_quotes: true } };
  assert.equal(can(quoter, 'manage_quotes'), true);
  assert.equal(can(quoter, 'view_quotes'), true, 'the quote book was refused to somebody who may quote');
  // And somebody who may change the quote settings may read them.
  const setter = { role: 'employee', permissions: { manage_quote_settings: true } };
  assert.equal(can(setter, 'view_quotes'), true, 'the quote settings were refused to somebody who may change them');
  return true;
});

await check('the presets give everybody what they could open before', () => {
  // The employee preset must not have lost a page the old employee
  // navigation showed.
  for (const key of [
    'view_checklists', 'view_tasks', 'view_own_payslips', 'view_own_variable_pay',
    'view_documents', 'view_operations', 'view_assets', 'view_maintenance',
    'view_maintenance_pocs', 'view_compliance', 'view_calendar', 'view_sales',
    'view_ceo_dashboard', 'view_marketing', 'view_customers', 'view_customer_history',
    'view_reviews', 'manage_feedback', 'record_feedback', 'view_finance',
  ]) {
    assert.equal(PRESETS.employee.perms[key], true, `the employee preset lost ${key}`);
  }
  // A super admin holds everything.
  for (const key of Object.keys(PERMISSIONS)) {
    assert.equal(PRESETS.super_admin.perms[key], true, `the super admin preset lost ${key}`);
  }
  // The presets hold nothing that is not a feature of the site.
  for (const preset of Object.values(PRESETS)) {
    for (const key of Object.keys(preset.perms)) {
      assert.ok(PERMISSIONS[key], `${key} is not a feature of this site`);
    }
  }
  return true;
});

// ---- the real books ---------------------------------------------------------

const { data: profiles } = await service
  .from('profiles').select('id').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email = (userPage?.users || []).find(u => u.id === profiles?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!email) { console.error('No account to sign in as.'); process.exit(2); }

const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
const host = new URL(APP).hostname;
const cookie = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token=${raw}`;
const authHeaders = { Authorization: `Bearer ${minted.session.access_token}`, Cookie: cookie };

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.addCookies([{
    name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
    value: raw, domain: host, path: '/', httpOnly: false, sameSite: 'Lax',
  }]);
  const page = await ctx.newPage();
  staleScripts = watchForStaleScripts(page);

  await check('the settings are read through the route', async () => {
    const res = await fetch(`${APP}/api/quote-settings`, { headers: authHeaders });
    assert.equal(res.status, 200, 'the settings could not be read');
    const { settings } = await res.json();
    assert.ok(settings, 'the route answered with nothing');
    assert.ok(settings.sellerName, 'the billing name is not there');
    assert.ok(settings.address?.length, 'the billing address is not there');
    assert.ok(settings.bankName, 'the bank is not there');
    assert.ok(settings.defaultTerms, 'the default terms are not there');
    assert.ok(settings.contactEmail, 'the contact details are not there');
    return true;
  });

  await check('every employee still employed is under Users, whether or not they have signed in', async () => {
    const res = await fetch(`${APP}/api/admin/user-access`, { headers: authHeaders });
    assert.equal(res.status, 200, 'the people could not be read');
    const { people } = await res.json();
    assert.ok(Array.isArray(people), 'the route answered with no people');

    const { data: employees } = await service
      .from('employees').select('employee_id, name, email').in('status', EMPLOYED_STATUSES).is('deleted_at', null);
    assert.ok(employees.length, 'there are no employees on the books to look for');

    for (const e of employees) {
      const person = people.find(p => String(p.subject) === String(e.employee_id));
      assert.ok(person, `${e.name} is not under Users`);
      assert.equal(person.kind, 'employee', `${e.name} is not marked as an employee`);
      assert.equal(person.name, e.name, `${e.name} is called something else`);
    }
    // And the accounts that are not an employee are there as well.
    const { data: accounts } = await service.from('profiles').select('id').is('employee_id', null);
    for (const a of accounts) {
      assert.ok(people.some(p => p.subject === a.id), `the account ${a.id} is not under Users`);
    }
    return true;
  });

  await check('only an employee still employed, with an email, may ask for a login code', async () => {
    const ask = async (email) => {
      const res = await fetch(`${APP}/api/auth/membership`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      assert.equal(res.status, 200, 'the membership check did not answer');
      return res.json();
    };

    // A stranger is not a member of the organisation.
    const stranger = await ask('nobody.at.all@example.com');
    assert.equal(stranger.ok, false, 'a stranger was let in');
    assert.equal(stranger.code, 'not_member', 'a stranger was not told so');

    // An employee who is still employed, with an email on file, may.
    const { data: employees } = await service
      .from('employees').select('employee_id, name, email, status').in('status', EMPLOYED_STATUSES).is('deleted_at', null);
    const withEmail = employees.find(e => e.email);
    assert.ok(withEmail, 'there is no employee with an email to try');
    const member = await ask(withEmail.email);
    assert.equal(member.ok, true, `${withEmail.name} was not let in`);
    assert.equal(member.kind, 'employee', `${withEmail.name} was not answered as an employee`);

    // Somebody who has left is not.
    const { data: left } = await service
      .from('employees').select('employee_id, name, email, status').in('status', LEFT_STATUSES).is('deleted_at', null);
    const hasLeft = (left || []).find(e => e.email);
    if (hasLeft) {
      const gone = await ask(hasLeft.email);
      assert.equal(gone.ok, false, `${hasLeft.name} was let in, and they have left`);
      assert.equal(gone.code, 'revoked', `${hasLeft.name} was not told their access is revoked`);
    }
    return true;
  });

  await check('an employee still employed is never turned away at the door', async () => {
    const ask = async (email) => {
      const res = await fetch(`${APP}/api/auth/login-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      assert.equal(res.status, 200, 'the door did not answer');
      return res.json();
    };

    // A stranger is turned away, and no code is made for them.
    const stranger = await ask('nobody.at.all@example.com');
    assert.equal(stranger.ok, false, 'a stranger was let in');
    assert.equal(stranger.code, 'not_member', 'a stranger was not told so');

    // An employee still employed is never turned away: the code goes out, or — if our
    // mail is down — a sign-in link goes out instead. Either way there is a
    // way in.
    const { data: employees } = await service
      .from('employees').select('employee_id, name, email').in('status', EMPLOYED_STATUSES).is('deleted_at', null);
    const withEmail = employees.find(e => e.email);
    assert.ok(withEmail, 'there is no employee with an email to try');

    const member = await ask(withEmail.email);
    if (member.ok) {
      // The code went out. It is as many digits as the server says.
      assert.ok(member.digits >= 6, 'the code was not long enough to type');
    } else {
      // Our mail could not go out, so the sign-in service sent a link.
      assert.equal(member.fallback, 'link', `${withEmail.name} was turned away with no way in`);
    }
    return true;
  });

  await check('an employee who has left has their access revoked at once', async () => {
    const { data: employees } = await service
      .from('employees').select('employee_id, name, status').in('status', EMPLOYED_STATUSES).is('deleted_at', null);
    const { data: profilesWithEmployee } = await service
      .from('profiles').select('id, employee_id, access_status').not('employee_id', 'is', null);

    const employee = employees.find(e =>
      profilesWithEmployee.some(p => String(p.employee_id) === String(e.employee_id)),
    );
    assert.ok(employee, 'there is no employee with an account to try');

    const profile = profilesWithEmployee.find(p => String(p.employee_id) === String(employee.employee_id));
    const statusBefore = profile.access_status;

    try {
      // **Straight into the table** — the way any code path would write it.
      // "Left the Company", with the leaving date the record carries.
      await service.from('employees')
        .update({ status: 'left', date_of_leaving: new Date().toISOString().slice(0, 10) })
        .eq('employee_id', employee.employee_id);

      const { data: after } = await service
        .from('profiles').select('access_status').eq('id', profile.id).maybeSingle();
      assert.equal(after.access_status, 'revoked', `${employee.name} was not revoked`);

      // And back again.
      await service.from('employees')
        .update({ status: 'active', date_of_leaving: null })
        .eq('employee_id', employee.employee_id);
      const { data: back } = await service
        .from('profiles').select('access_status').eq('id', profile.id).maybeSingle();
      assert.equal(back.access_status, 'active', `${employee.name} was not let back in`);
    } finally {
      // Put the books back as they were found.
      await service.from('employees')
        .update({ status: employee.status, date_of_leaving: null })
        .eq('employee_id', employee.employee_id);
      await service.from('profiles').update({ access_status: statusBefore }).eq('id', profile.id);
    }
    return true;
  });

  await check('an employee on notice keeps their access, and stays under Users', async () => {
    const { data: employees } = await service
      .from('employees').select('employee_id, name, email, status').in('status', EMPLOYED_STATUSES).is('deleted_at', null);
    const { data: profilesWithEmployee } = await service
      .from('profiles').select('id, employee_id, access_status').not('employee_id', 'is', null);

    const employee = employees.find(e =>
      profilesWithEmployee.some(p => String(p.employee_id) === String(e.employee_id)),
    );
    assert.ok(employee, 'there is no employee with an account to try');

    const profile = profilesWithEmployee.find(p => String(p.employee_id) === String(employee.employee_id));
    const statusBefore = profile.access_status;

    try {
      // **Serving notice is not leaving.** The access stays open.
      await service.from('employees').update({ status: 'on-notice' }).eq('employee_id', employee.employee_id);

      const { data: after } = await service
        .from('profiles').select('access_status').eq('id', profile.id).maybeSingle();
      assert.equal(after.access_status, 'active', `${employee.name} lost their access while serving notice`);

      // And they are still on the books — the matrix lists everybody who is
      // still employed here, an employee on notice included.
      const { people } = await (await fetch(`${APP}/api/admin/user-access`, { headers: authHeaders })).json();
      const person = people.find(p => String(p.subject) === String(employee.employee_id));
      assert.ok(person, `${employee.name} is not under Users`);

      // **And they may still ask for a login code** — they are still here, so
      // they are still a member of the organisation.
      if (employee.email) {
        const ask = await fetch(`${APP}/api/auth/membership`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: employee.email }),
        });
        const membership = await ask.json();
        assert.equal(membership.ok, true, `${employee.name} was told they are not a member`);
        assert.equal(membership.kind, 'employee', `${employee.name} was not answered as an employee`);
      }
    } finally {
      // Put the books back as they were found.
      await service.from('employees').update({ status: employee.status }).eq('employee_id', employee.employee_id);
      await service.from('profiles').update({ access_status: statusBefore }).eq('id', profile.id);
    }
    return true;
  });

  await check('a role preset can be put on a person, and taken back', async () => {
    const { people } = await (await fetch(`${APP}/api/admin/user-access`, { headers: authHeaders })).json();
    const person = people.find(p => p.kind === 'employee' && !p.opensEverything);
    assert.ok(person, 'there is no employee to try a role on');

    // What they had before, so it can be put back.
    const before = { ...(person.own || {}) };
    const KEY = 'view_bills';

    try {
      const put = await fetch(`${APP}/api/admin/user-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          scope: 'user-bulk',
          subject: person.subject,
          permissions: { [KEY]: true },
        }),
      });
      assert.equal(put.status, 200, `the role was refused: ${(await put.clone().text()).slice(0, 120)}`);

      const answer = await put.json();
      const after = answer.people.find(p => String(p.subject) === String(person.subject));
      assert.ok(after, 'the person was not in the answer');
      assert.equal(after.own?.[KEY], true, 'the role did not take');
      assert.equal(after.access?.[KEY], true, 'the role did not reach the answer in force');

      // And the books agree.
      const { data: row } = await service
        .from('employee_access').select('permissions').eq('subject', String(person.subject)).maybeSingle();
      assert.equal(row?.permissions?.[KEY], true, 'the books did not take the role');
    } finally {
      // Put it back exactly as it was found.
      await fetch(`${APP}/api/admin/user-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          scope: 'user-bulk',
          subject: person.subject,
          permissions: before,
        }),
      });
    }

    const { data: back } = await service
      .from('employee_access').select('permissions').eq('subject', String(person.subject)).maybeSingle();
    assert.deepEqual(back?.permissions || {}, before, 'the role was not put back');
    return true;
  });

  await check('a revoked account is signed out, and can be given back', async () => {
    const { data: profs } = await service
      .from('profiles').select('id, email, access_status').not('employee_id', 'is', null).limit(1);
    assert.ok(profs?.length, 'there is no employee account to try');
    const person = profs[0];

    // Their own live session.
    const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email: person.email });
    const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
    const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
    const empCookie = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token=${raw}`;
    const empHeaders = { Authorization: `Bearer ${minted.session.access_token}`, Cookie: empCookie };

    const before = await fetch(`${APP}/api/calendar`, { headers: empHeaders });
    assert.equal(before.status, 200, 'the employee could not open a page they may open');

    try {
      const rev = await fetch(`${APP}/api/admin/user-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ scope: 'access-status', subject: person.id, status: 'revoked' }),
      });
      assert.equal(rev.status, 200, `the revocation was refused: ${(await rev.clone().text()).slice(0, 120)}`);

      // **The live session is dead** — this is the forced sign-out. The ban
      // ends the session at the sign-in service, so the request is bounced to
      // the sign-in page rather than answered.
      const during = await fetch(`${APP}/api/calendar`, {
        headers: empHeaders,
        redirect: 'manual',
      });
      assert.ok(
        during.status === 307 || during.status === 401,
        `the session was still open: ${during.status}`,
      );
      if (during.status === 307) {
        assert.ok(
          String(during.headers.get('location') || '').includes('/login'),
          'the session was not ended at the sign-in page',
        );
      }

      // And the sign-in service says so itself.
      const { error: bannedErr } = await admin.auth.getUser(minted.session.access_token);
      assert.ok(bannedErr, 'the sign-in service still accepted the session');

      // The ban is recorded on the account. **supabase-js's `getUserById`
      // does not carry `banned_until`**, so the raw admin API is read.
      const banned = await (await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${person.id}`, {
        headers: {
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
        },
      })).json();
      assert.ok(banned?.banned_until, 'the account was not banned, so the sessions would have lived on');
    } finally {
      // Give it back, and lift the ban.
      await fetch(`${APP}/api/admin/user-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ scope: 'access-status', subject: person.id, status: 'active' }),
      });
    }

    const { data: after } = await service
      .from('profiles').select('access_status').eq('id', person.id).maybeSingle();
    assert.equal(after.access_status, 'active', 'the account was not given back');
    const { data: lifted } = await admin.auth.admin.getUserById(person.id);
    assert.ok(!lifted?.banned_until, 'the ban was not lifted');
    return true;
  });

  await check('a route refuses somebody who may not open it', async () => {
    // An employee's own session — the person with the least access on the books.
    const { data: empProfiles } = await service
      .from('profiles').select('id, email, employee_id').not('employee_id', 'is', null).limit(1);
    assert.ok(empProfiles?.length, 'there is no employee account to sign in as');
    const empEmail = empProfiles[0].email;
    assert.ok(empEmail, 'the employee account has no email');

    const { data: empLink } = await admin.auth.admin.generateLink({ type: 'magiclink', email: empEmail });
    const { data: empMinted } = await admin.auth.verifyOtp({ token_hash: empLink.properties.hashed_token, type: 'magiclink' });
    const empRaw = 'base64-' + Buffer.from(JSON.stringify(empMinted.session)).toString('base64url');
    const empCookie = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token=${empRaw}`;
    const empHeaders = { Authorization: `Bearer ${empMinted.session.access_token}`, Cookie: empCookie };

    // The access matrix is an administrator's work. An employee may not have it.
    const res = await fetch(`${APP}/api/admin/user-access`, { headers: empHeaders });
    assert.equal(res.status, 403, `the route answered an employee: ${res.status}`);
    const body = await res.json().catch(() => ({}));
    assert.ok(body.error, 'the refusal said nothing');

    // And the pages they may open still open.
    const ok = await fetch(`${APP}/api/calendar`, { headers: empHeaders });
    assert.equal(ok.status, 200, `a page the employee may open was refused: ${ok.status}`);
    return true;
  });

  await check('a revoked account is refused, even for an administrator', async () => {
    const { data: mine } = await service
      .from('profiles').select('id, access_status').eq('id', profiles[0].id).maybeSingle();
    const statusBefore = mine.access_status;

    try {
      await service.from('profiles').update({ access_status: 'revoked' }).eq('id', profiles[0].id);

      const res = await fetch(`${APP}/api/admin/user-access`, { headers: authHeaders });
      assert.equal(res.status, 401, `a revoked account was answered: ${res.status}`);
      const body = await res.json().catch(() => ({}));
      assert.equal(body.signOut, true, 'the refusal did not ask for the session to end');
    } finally {
      await service.from('profiles').update({ access_status: statusBefore }).eq('id', profiles[0].id);
    }
    return true;
  });

  await check('the matrix shows Everyone and the administrators, and the employees below', async () => {
    const res = await fetch(`${APP}/api/admin/user-access`, { headers: authHeaders });
    assert.equal(res.status, 200, 'the people could not be read');
    const { people } = await res.json();

    const admins = people.filter(p => p.group === 'admin');
    const employees = people.filter(p => p.group === 'employee');
    assert.ok(admins.length, 'there are no administrators to show at the top');
    assert.ok(employees.length, 'there are no employees to show below');

    // An administrator may open everything, so their column is locked.
    for (const a of admins) {
      assert.ok(
        a.opensEverything || !a.employeeId,
        `${a.name} is shown as an administrator but is not one`,
      );
    }
    // And every employee still employed here is in the list below — an
    // employee on notice included, because they are still here.
    const { data: active } = await service
      .from('employees').select('employee_id').in('status', EMPLOYED_STATUSES).is('deleted_at', null);
    for (const e of active) {
      assert.ok(
        people.some(p => String(p.subject) === String(e.employee_id)),
        `the employee ${e.employee_id} is nowhere to be found`,
      );
    }
    return true;
  });

  await check('the blanket reaches everybody, and one person may have more', async () => {
    const before = await fetch(`${APP}/api/admin/user-access`, { headers: authHeaders });
    const { blanket, people } = await before.json();

    // Pick an employee who has never signed in, so nothing about their own
    // layer can get in the way.
    const person = people.find(p => p.kind === 'employee' && !p.opensEverything);
    assert.ok(person, 'there is no employee to try it on');

    // The blanket's answer is the answer in force for them.
    const on = Object.keys(blanket).find(k => blanket[k] === true);
    assert.ok(on, 'the blanket grants nothing');
    assert.equal(person.access[on], true, 'the blanket did not reach the employee');

    // Give this one employee something the blanket does not give.
    const off = Object.keys(blanket).find(k => blanket[k] === false && !PERMISSIONS[k].adminOnly);
    assert.ok(off, 'there is nothing closed to try');

    try {
      const put = await fetch(`${APP}/api/admin/user-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ scope: 'user', subject: person.subject, key: off, allowed: true }),
      });
      assert.equal(put.status, 200, 'the extra access was refused');

      const after = await fetch(`${APP}/api/admin/user-access`, { headers: authHeaders });
      const fresh = await after.json();
      const again = fresh.people.find(p => String(p.subject) === String(person.subject));
      assert.equal(again.access[off], true, 'the extra access did not reach the employee');
      assert.equal(again.own[off], true, 'the extra access was not written down');

      // The blanket did not move for anybody else.
      const other = fresh.people.find(p => p.subject !== person.subject && p.kind === 'employee');
      if (other) {
        assert.equal(other.access[off], false, 'the extra access reached somebody else');
      }

      // And it is put back.
      const back = await fetch(`${APP}/api/admin/user-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ scope: 'user', subject: person.subject, key: off, allowed: null }),
      });
      assert.equal(back.status, 200, 'the access could not be put back');
      const restored = await (await fetch(`${APP}/api/admin/user-access`, { headers: authHeaders })).json();
      const undone = restored.people.find(p => String(p.subject) === String(person.subject));
      assert.equal(undone.access[off], false, 'the extra access was not taken away');
      assert.equal(undone.own[off], undefined, 'the extra access was not put back');
    } finally {
      // Whatever happened, put it back.
      await fetch(`${APP}/api/admin/user-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ scope: 'user', subject: person.subject, key: off, allowed: null }),
      });
    }
    return true;
  });

  await check('the blanket itself can be changed and put back', async () => {
    const { blanket } = await (await fetch(`${APP}/api/admin/user-access`, { headers: authHeaders })).json();
    const key = Object.keys(blanket).find(k => blanket[k] === true && !PERMISSIONS[k].adminOnly);
    assert.ok(key, 'there is nothing open to try');

    try {
      const put = await fetch(`${APP}/api/admin/user-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ scope: 'blanket', key, allowed: false }),
      });
      assert.equal(put.status, 200, 'the blanket was refused');

      const after = await (await fetch(`${APP}/api/admin/user-access`, { headers: authHeaders })).json();
      assert.equal(after.blanket[key], false, 'the blanket did not change');
      const person = after.people.find(p => p.kind === 'employee' && !p.opensEverything);
      assert.equal(person.access[key], false, 'the blanket did not reach the employee');
    } finally {
      await fetch(`${APP}/api/admin/user-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ scope: 'blanket', key, allowed: blanket[key] }),
      });
    }

    const back = await (await fetch(`${APP}/api/admin/user-access`, { headers: authHeaders })).json();
    assert.equal(back.blanket[key], blanket[key], 'the blanket was not put back');
    return true;
  });

  await check('the settings are refused to nobody signed in', async () => {
    // The login gate answers first: a stranger is sent to the sign-in page,
    // so the route is never reached.
    const res = await fetch(`${APP}/api/quote-settings`, { redirect: 'manual' });
    assert.ok(
      res.status === 401 || res.status === 307,
      `the settings were answered to a stranger: ${res.status}`,
    );
    return true;
  });

  await check('a change to the settings reaches the printed sheet, and can be put back', async () => {
    // **What is there now, read from the books.** The route is read too, but
    // the books are the truth — a run that dies half way must still be able
    // to put back what it found.
    const { data: row } = await service.from('quote_settings').select('*').eq('id', 1).maybeSingle();
    assert.ok(row, 'there are no settings to change');
    const original = {
      sellerName: row.seller_name,
      bandName: row.band_name,
      address: row.address,
      gstin: row.gstin,
      bankName: row.bank_name,
      bankAccount: row.bank_account,
      bankIfsc: row.bank_ifsc,
      contactEmail: row.contact_email,
      contactPhone: row.contact_phone,
      contactAddress: row.contact_address,
      defaultTerms: row.default_terms,
    };

    const MARKER = 'ZZ Access test rig';
    const changed = {
      ...original,
      address: [...original.address, `${MARKER} line`],
      contactPhone: '+91-9000000000',
    };

    // **The quote to print is raised by this run.** The check used to lean on
    // a quote somebody had left on the book, so it failed the moment the book
    // was cleared — a test must not depend on the state it is testing.
    const COMPANY = 'ZZ Access test company';
    let raised = null;

    try {
      const put = await fetch(`${APP}/api/quote-settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ settings: changed }),
      });
      assert.equal(put.status, 200, 'the change was refused');

      const post = await fetch(`${APP}/api/quotes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          company_name: COMPANY,
          company_address: '1 Test Street',
          company_gst: '32AAAAA0000A1Z5',
          quote_date: new Date().toISOString().slice(0, 10),
          notes: 'Raised by the access test run',
          lines: [{
            description: 'Test item', quantity: 1, unit: 'pc',
            mrp: 100, discounted: null, tax_rate: 5,
          }],
        }),
      });
      const postBody = await post.json().catch(() => ({}));
      assert.ok(post.ok, `the quote was refused: ${postBody.error || post.status}`);
      raised = postBody.quote || postBody;

      // And it is on the sheet.
      await page.goto(`${APP}/quotes/${raised.id}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=Proforma Invoice', { timeout: 30000 });
      const body = await page.locator('.quote-page').innerText();
      assert.ok(body.includes(MARKER), 'the change did not reach the sheet');
      assert.ok(body.includes('+91-9000000000'), 'the new contact number did not reach the sheet');

      // The quote itself is a tool, so the way back is the toolbox — this page
      // is reached through a raised quote, which is the only way to see it.
      const back = page.locator('a:has-text("← Tools")').first();
      assert.ok(await back.count(), 'the quote has no way back to the toolbox');
      assert.equal(await back.getAttribute('href'), '/tools', 'the quote goes back to the wrong place');
    } finally {
      // Put it back, whatever happened.
      await fetch(`${APP}/api/quote-settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ settings: original }),
      });

      // And the quote this run raised is taken off the book again.
      if (raised?.id) {
        const { data: made } = await service
          .from('quotes').select('id, serial').eq('id', raised.id).maybeSingle();
        await service.from('quotes').delete().eq('id', raised.id);
        await service.from('quote_companies').delete().eq('name', COMPANY);
        // The number goes back with it — a number that is out there must never
        // be handed out twice, and one that is not there may be handed again.
        if (made?.serial) {
          await service.rpc('release_quote_serial', { p_scope_key: 'all', p_serial: made.serial });
        }
      }
    }

    // And the books say it is back — not the route, the books.
    const { data: after } = await service.from('quote_settings').select('*').eq('id', 1).maybeSingle();
    assert.deepEqual(after.address, original.address, 'the address was not put back');
    assert.equal(after.contact_phone, original.contactPhone, 'the contact number was not put back');
    assert.equal(after.bank_account, original.bankAccount, 'the bank details were not put back');
    return true;
  });

  await check('every tool goes back to the toolbox', async () => {
    // **A tool opened from the toolbox must take you back to the toolbox** —
    // not to the module it also lives in. The owner asked for it: Petty Cash
    // used to send you back to Invoice Entry, which is nowhere you wanted to be.
    const tools = [
      '/finance/invoice-entry/petty',
      '/finance/invoice-entry',
      '/customers/feedback/new',
      '/quotes',
      '/quotes/new',
      '/checklists',
      '/tasks',
    ];
    for (const path of tools) {
      await page.goto(`${APP}${path}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(300);
      const back = page.locator('a:has-text("← Tools")').first();
      assert.ok(await back.count(), `${path} has no way back to the toolbox`);
      assert.equal(
        await back.getAttribute('href'),
        '/tools',
        `${path} goes back to the wrong place`,
      );
    }
    return true;
  });

  await check('the navigation offers only what the person may open', async () => {
    // A super admin may open everything, so every module's links are there.
    // **The quote book is in the Tools menu now** — the menu is a set of
    // dropdowns, so the menu is opened before its links can be read.
    await page.goto(`${APP}/quotes`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);

    const tools = page.locator('nav button:has-text("Tools")').first();
    assert.ok(await tools.count(), 'the Tools menu is not in the menu');
    await tools.click();
    await page.waitForTimeout(400);

    const nav = await page.locator('nav').innerText();
    assert.ok(nav.includes('All Quotes'), 'the quote book is not in the menu');
    assert.ok(nav.includes('Petty Cash'), 'the petty cash float is not in the menu');
    return true;
  });
} finally {
  await browser.close();
}

console.log(`\n${passed} check(s) passed`);
if (process.exitCode) console.log('\nSome checks failed.');
