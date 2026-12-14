/*
 * tests/salary-visibility-verify.mjs
 *
 * **Who may see what a person is paid.**
 *
 * The salary used to ride on the employee's own record, and the rule that
 * let a colleague's row be read let the salary be read with it — in the page
 * and through the API. Four things are checked here:
 *
 *   1. **The directory carries no salary.** The list of columns the app asks
 *      the employees table for is checked against the live table, so a column
 *      added later cannot be fetched without somebody deciding it should be.
 *   2. **No page asks for the salary any more.** A source scan: the salary is
 *      read from the table of its own, and nowhere else.
 *   3. **The database decides.** Signed in as an ordinary employee, a read of
 *      the salary and of the salary history answers with their own rows and
 *      nobody else's. Signed in as a super admin, it answers with everybody's.
 *   4. **The two copies are in step.** A salary written to the table of its own
 *      reaches the employee's own record, and the other way round, so the
 *      deployed app and the new one never disagree about a figure.
 *
 * Run: npm run test:salary
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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

const { createClient } = await import('@supabase/supabase-js');
const { EMPLOYEE_DIRECTORY_COLUMNS, salaryText } = await import('../lib/employeeSalary.js');

const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

let passed = 0;
async function check(name, fn) {
  try {
    const detail = await fn();
    if (detail === false) throw new Error('the check did not hold');
    passed += 1;
    console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    console.log(`  ✗ ${name}\n      ${err.message}`);
    process.exitCode = 1;
  }
}

/** A session for somebody, minted with the service key — no password, no email. */
async function sessionFor(email) {
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  if (linkErr) throw new Error(`could not mint a session for ${email}: ${linkErr.message}`);
  const { data: minted, error: otpErr } = await admin.auth.verifyOtp({
    token_hash: link.properties.hashed_token,
    type: 'magiclink',
  });
  if (otpErr) throw new Error(`could not sign in as ${email}: ${otpErr.message}`);
  const accessToken = minted.session.access_token;
  const client = createClient(SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  return { client, accessToken };
}

/** Every `.js` file under a folder. */
function jsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...jsFiles(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

console.log('\n=== 1. The directory carries no salary ===');

const { data: tableColumns, error: colsErr } = await service
  .from('employees')
  .select('*')
  .limit(1);
assert.equal(colsErr, null, `the employees table could not be read: ${colsErr?.message}`);

// The columns the table really has, from the schema rather than from a row.
const { data: schemaRows } = await service.rpc('exec_sql_select', {
  q: `select attname as name from pg_attribute
        where attrelid = 'public.employees'::regclass
          and attnum > 0 and not attisdropped
        order by attnum`,
});
const liveColumns = (schemaRows?.rows || []).map(r => r.name);
const SALARY_COLUMNS = ['current_fixed_salary', 'current_variable_salary'];
const directoryColumns = EMPLOYEE_DIRECTORY_COLUMNS.split(',').map(s => s.trim()).filter(Boolean);

await check('the directory list is exactly the table minus the salary', () => {
  const expected = liveColumns.filter(c => !SALARY_COLUMNS.includes(c)).sort();
  const got = [...directoryColumns].sort();
  assert.deepEqual(got, expected,
    `the live table has ${expected.length} columns without the salary and the list names ${got.length}.\n` +
    `      missing from the list: ${expected.filter(c => !got.includes(c)).join(', ') || 'none'}\n` +
    `      in the list but not on the table: ${got.filter(c => !expected.includes(c)).join(', ') || 'none'}`);
  return `${got.length} columns`;
});

await check('the salary is not among them', () => {
  for (const c of SALARY_COLUMNS) {
    assert.ok(!directoryColumns.includes(c), `${c} is in the directory list`);
  }
  return 'neither current_fixed_salary nor current_variable_salary';
});

console.log('\n=== 2. No page asks the employees table for the salary ===');

const appFiles = [...jsFiles('app'), ...jsFiles('lib')].filter(f => !f.includes('node_modules'));

await check('no file selects a salary column from the employees table', () => {
  const offenders = [];
  for (const file of appFiles) {
    const text = fs.readFileSync(file, 'utf8');
    // A select that names a salary column, and the employees table in the
    // same statement.
    const statements = text.split(/;(?![^()]*\))/);
    for (const statement of statements) {
      if (!/from\(['"]employees['"]\)/.test(statement)) continue;
      const selectPart = statement.match(/select\(([^)]*)\)/);
      const asked = selectPart ? selectPart[1] : (statement.includes("select('*')") ? '*' : '');
      if (asked === '*') { offenders.push(`${file}: select('*')`); continue; }
      for (const c of SALARY_COLUMNS) {
        if (asked.includes(c)) offenders.push(`${file}: ${c}`);
      }
    }
  }
  assert.equal(offenders.length, 0, `these still ask the employees table for the salary:\n      ${offenders.join('\n      ')}`);
  return `${appFiles.length} files scanned`;
});

await check('the salary is read from the table of its own', async () => {
  const { data, error } = await service.from('employee_salary').select('*').limit(1);
  assert.equal(error, null, `employee_salary could not be read: ${error?.message}`);
  assert.ok(Array.isArray(data), 'employee_salary did not answer with rows');
  return 'employee_salary answers';
});

console.log('\n=== 3. The database decides ===');

const { data: profiles } = await service
  .from('profiles')
  .select('email, employee_id, is_super_admin, role, access_status')
  .eq('access_status', 'active');

const ordinary = profiles.find(p => !p.is_super_admin && p.role !== 'super_admin' && p.role !== 'admin' && p.employee_id);
const boss = profiles.find(p => p.is_super_admin || p.role === 'super_admin' || p.role === 'admin');

await check('an ordinary employee reads only their own salary', async () => {
  assert.ok(ordinary, 'no ordinary employee account to test with');
  const { client } = await sessionFor(ordinary.email);
  const { data, error } = await client.from('employee_salary').select('employee_id, current_fixed_salary');
  assert.equal(error, null, `the read failed: ${error?.message}`);
  const ids = [...new Set((data || []).map(r => String(r.employee_id)))];
  assert.deepEqual(ids, [String(ordinary.employee_id)],
    `they read ${ids.length} employees' salaries: ${ids.join(', ')}`);
  return `${ordinary.email} reads 1 row — their own`;
});

await check('an ordinary employee reads only their own salary history', async () => {
  const { client } = await sessionFor(ordinary.email);
  const { data, error } = await client.from('salary_history').select('employee_id, fixed, variable');
  assert.equal(error, null, `the read failed: ${error?.message}`);
  const ids = [...new Set((data || []).map(r => String(r.employee_id)))];
  assert.deepEqual(ids, [String(ordinary.employee_id)],
    `they read the history of ${ids.length} employees: ${ids.join(', ')}`);
  return `${(data || []).length} rows, all their own`;
});

await check('a super admin reads every salary', async () => {
  assert.ok(boss, 'no super admin account to test with');
  const { client } = await sessionFor(boss.email);
  const { data, error } = await client.from('employee_salary').select('employee_id');
  assert.equal(error, null, `the read failed: ${error?.message}`);
  const { count } = await service.from('employee_salary').select('*', { count: 'exact', head: true });
  assert.equal((data || []).length, count, `they read ${(data || []).length} of ${count} salaries`);
  return `${(data || []).length} salaries`;
});

await check('the same person\'s salary is hidden from the page, not shown as zero', () => {
  assert.equal(salaryText(null), '—');
  assert.equal(salaryText(undefined), '—');
  assert.equal(salaryText(0), '₹0');
  assert.equal(salaryText(22000), '₹22,000');
  return 'a hidden salary prints a dash, a zero salary prints a zero';
});

console.log('\n=== 4. The two copies are in step ===');

const PROBE_ID = '20';
const { data: before } = await service
  .from('employee_salary').select('current_fixed_salary, current_variable_salary')
  .eq('employee_id', PROBE_ID).maybeSingle();
const { data: beforeRow } = await service
  .from('employees').select('current_fixed_salary, current_variable_salary')
  .eq('employee_id', PROBE_ID).maybeSingle();

await check('a salary written to the table of its own reaches the employee\'s record', async () => {
  const probeFixed = Number(before?.current_fixed_salary || 0) + 101;
  const { error } = await service.from('employee_salary')
    .update({ current_fixed_salary: probeFixed })
    .eq('employee_id', PROBE_ID);
  assert.equal(error, null, `the write failed: ${error?.message}`);
  const { data: row } = await service.from('employees')
    .select('current_fixed_salary').eq('employee_id', PROBE_ID).maybeSingle();
  assert.equal(Number(row?.current_fixed_salary), probeFixed,
    `the employee's record still says ${row?.current_fixed_salary}`);
  // Put it back, so the run leaves the books as it found them.
  await service.from('employee_salary')
    .update({ current_fixed_salary: Number(before?.current_fixed_salary || 0) })
    .eq('employee_id', PROBE_ID);
  return 'and it is put back';
});

await check('a salary written to the employee\'s record reaches the table of its own', async () => {
  // **Written the way the deployed app writes it** — as the signed-in owner,
  // not with the service key. The guard on those columns asks for the
  // `edit_salary` power, and the service key has never had it; that is the
  // guard doing its job, not a fault in the sync.
  assert.ok(boss, 'no super admin account to test with');
  const { client } = await sessionFor(boss.email);
  const { error } = await client.from('employees')
    .update({ current_fixed_salary: Number(beforeRow?.current_fixed_salary || 0) + 101 })
    .eq('employee_id', PROBE_ID);
  assert.equal(error, null, `the write failed: ${error?.message}`);
  const { data: row } = await service.from('employee_salary')
    .select('current_fixed_salary').eq('employee_id', PROBE_ID).maybeSingle();
  assert.equal(Number(row?.current_fixed_salary), Number(beforeRow?.current_fixed_salary || 0) + 101,
    `the salary table still says ${row?.current_fixed_salary}`);
  await client.from('employees')
    .update({ current_fixed_salary: Number(beforeRow?.current_fixed_salary || 0) })
    .eq('employee_id', PROBE_ID);
  return 'and it is put back';
});

await check('the guard still refuses a write from the service key', async () => {
  const { error } = await service.from('employees')
    .update({ current_fixed_salary: Number(beforeRow?.current_fixed_salary || 0) + 7 })
    .eq('employee_id', PROBE_ID);
  assert.ok(error, 'the service key was allowed to change a salary — the guard has been weakened');
  await service.from('employees')
    .update({ current_fixed_salary: Number(beforeRow?.current_fixed_salary || 0) })
    .eq('employee_id', PROBE_ID);
  return 'only the owner or a payroll admin may change a salary';
});

await check('both copies are where they were left', async () => {
  const { data: after } = await service.from('employee_salary')
    .select('current_fixed_salary, current_variable_salary').eq('employee_id', PROBE_ID).maybeSingle();
  const { data: afterRow } = await service.from('employees')
    .select('current_fixed_salary, current_variable_salary').eq('employee_id', PROBE_ID).maybeSingle();
  assert.equal(Number(after?.current_fixed_salary), Number(before?.current_fixed_salary || 0));
  assert.equal(Number(afterRow?.current_fixed_salary), Number(beforeRow?.current_fixed_salary || 0));
  return 'the books are as they were found';
});

console.log(`\n=== RESULT: ${passed} passed ===`);

// **The one thing still to do.** The old columns are still on the employees
// table, and they still hold the figures, because the deployed app is still
// reading them. They are dropped by the migration that follows the deploy.
const { data: oldCols } = await service.rpc('exec_sql_select', {
  q: `select count(*)::int as n from information_schema.columns
        where table_schema = 'public' and table_name = 'employees'
          and column_name in ('current_fixed_salary','current_variable_salary')`,
});
if ((oldCols?.rows?.[0]?.n || 0) > 0) {
  console.log(
    '  ! The old salary columns are still on the employees table. They are dropped by the\n' +
    '    migration that follows the deploy — until then they are still readable by anybody\n' +
    '    who may read an employee, although no page asks for them.'
  );
}

process.exit(process.exitCode || 0);
