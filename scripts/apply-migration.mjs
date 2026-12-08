/**
 * scripts/apply-migration.mjs — put one migration file into the live database.
 *
 * The Management API is the way in: it runs the file's SQL against the project
 * itself, the same as pasting it into the SQL editor, and it answers with the
 * status of the run.
 *
 *     node scripts/apply-migration.mjs supabase/migrations/<file>.sql
 *
 * The token is read from `.supabase-access-token` in the project root and is
 * never printed.
 */

import fs from 'fs';
import path from 'path';

const PROJECT_REF = process.env.SUPABASE_PROJECT_REF || 'wzxswmopfxnucmeygqeg';

const file = process.argv[2];
if (!file) {
  console.error('Which migration file? node scripts/apply-migration.mjs <file.sql>');
  process.exit(1);
}

const sql = fs.readFileSync(file, 'utf8');
const token = fs.readFileSync(path.join(process.cwd(), '.supabase-access-token'), 'utf8').trim();

const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query`, {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ query: sql }),
});

const body = await res.text();
console.log(`HTTP ${res.status}`);
console.log(body.slice(0, 4000));
process.exit(res.ok ? 0 : 1);
