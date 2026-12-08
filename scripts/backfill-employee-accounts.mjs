/**
 * scripts/backfill-employee-accounts.mjs — put every employee's account right.
 *
 * The accounts are made as the employees are made, so this is only needed
 * after the rule first arrives, or if somebody has added a row straight into
 * the database where the rule could not reach it.
 *
 *     node scripts/backfill-employee-accounts.mjs
 *
 * It reads the employees, and for each one:
 *
 *   - Still employed with an email on file → the account is made if it is
 *     not there (an employee on notice included — they are still here)
 *   - Has left → the access is revoked and the sessions are ended
 *
 * It prints what it did and never prints a secret.
 */

import fs from 'fs';

// The library reads the environment when it is called, so the file is read
// before it is imported.
const envFile = fs.readFileSync('.env.local', 'utf8');
envFile.split('\n').forEach((line) => {
  const [key, ...value] = line.split('=');
  if (key && value) process.env[key.trim()] = value.join('=').trim();
});

const { syncAllEmployeeAccounts } = await import('../lib/employeeAccounts.js');

const result = await syncAllEmployeeAccounts();

console.log(`✓ ${result.made} employee accounts are in place`);
console.log(`✓ ${result.revoked} employees have left and their access is revoked`);
if (result.failed) {
  console.log(`✗ ${result.failed} could not be put right:`);
  for (const row of result.details.filter(d => !d.ok)) {
    console.log(`   ${row.employee_id} ${row.name || ''} — ${row.reason}`);
  }
}
for (const row of result.details.filter(d => d.ok && d.note === 'no_email')) {
  console.log(`   ${row.employee_id} ${row.name || ''} — Active, but no email on file, so there is no sign-in to make`);
}
