/*
 * tests/recruitment-cv-verify.mjs
 *
 * The CV of a candidate.
 *
 * The CVs of the candidates in the pipeline were uploaded, kept, and then
 * **impossible to find**: the file went into the site's own storage and the
 * path was written onto the candidate's row, but the Recruitment page had no
 * control that opened it. Nobody could get at a CV that was sitting there in
 * full view.
 *
 * So the route that serves it is checked here, and what is checked is the
 * part that matters: **the file served is the file that candidate's own row
 * points at**, and it is served only to somebody who may open recruitment.
 *
 * The path is never taken from the request — the request names a candidate
 * and nothing else — so the route cannot be used as a way to read anything
 * else in the bucket.
 *
 * It runs against the real books through the real route, with a real
 * signed-in session, and it cleans up after itself.
 *
 * Run: npm run test:recruitment-cv
 */

import fs from 'node:fs';
import { can } from '../lib/permissions.js';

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

const { createClient } = await import('@supabase/supabase-js');
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

/**
 * The book as the browser holds it — the anon key and a signed-in session.
 *
 * **The service key cannot write to the candidates table.** The row-level
 * rules on it are written for `authenticated`, and the key the server holds
 * is refused by them — which is why a candidate is entered by a signed-in
 * person in the browser, and why this test enters one the same way.
 */
const anon = createClient(SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });

let passed = 0;
async function check(name, fn) {
  try {
    const ok = await fn();
    if (ok === false) throw new Error('the check did not hold');
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${error.message}`);
    process.exitCode = 1;
  }
}

/** A session for an account, as the browser sends it: the token and the cookie. */
async function sessionFor(email) {
  const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
  const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
  const cookie = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token=${raw}`;
  return {
    Authorization: `Bearer ${minted.session.access_token}`,
    Cookie: cookie,
  };
}

/** The same session, but as a signed-in browser — for writing to the books. */
async function signedInBrowser(email) {
  const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  const { data: minted } = await anon.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
  const { data: set, error } = await anon.auth.setSession({
    access_token: minted.session.access_token,
    refresh_token: minted.session.refresh_token,
  });
  if (error) throw error;
  return set.session;
}

console.log('recruitment CV');

// ---- the people ------------------------------------------------------------

const { data: admins } = await admin.from('profiles').select('id').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const adminEmail = (userPage?.users || []).find(u => u.id === admins?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!adminEmail) { console.error('No account to sign in as.'); process.exit(2); }
const adminHeaders = await sessionFor(adminEmail);

// Somebody who may not open recruitment — the employee with the least access.
//
// The filter is done in JavaScript, not in the query: `is_super_admin` is
// NULL on the employee rows, and asking the database for "not true" turns
// that into "false", which matches nobody.
const { data: emps } = await admin
  .from('profiles')
  .select('*')
  .not('employee_id', 'is', null)
  .limit(50);
const refused = (emps || []).find(
  p => p.email && !p.is_super_admin && p.role !== 'admin' && !can(p, 'view_recruitment'),
);
let refusedHeaders = null;
if (refused) refusedHeaders = await sessionFor(refused.email);

// ---- a candidate with a CV, and one without ---------------------------------

const { data: withCv } = await admin
  .from('candidates')
  .select('id, serial, first_name, last_name, cv_url')
  .not('cv_url', 'is', null)
  .order('id', { ascending: false })
  .limit(1)
  .maybeSingle();

const TEST_SERIAL = `CVTEST${Date.now()}`;
await signedInBrowser(adminEmail);
const { data: created, error: createErr } = await anon
  .from('candidates')
  .insert({
    serial: TEST_SERIAL,
    first_name: 'Cv',
    last_name: 'Test',
    email: 'cv-test@example.invalid',
    source: 'Walk-in',
    cv_url: null,
    status: 'active',
  })
  .select()
  .single();
if (createErr) throw createErr;

try {
  await check('a candidate with a CV is served the file', async () => {
    if (!withCv) throw new Error('there is no candidate with a CV on the books');
    const res = await fetch(`${APP}/api/recruitment/cv/${withCv.id}`, { headers: adminHeaders });
    if (res.status !== 200) throw new Error(`the route answered ${res.status}`);
    const body = Buffer.from(await res.arrayBuffer());
    if (body.slice(0, 5).toString('latin1') !== '%PDF-') {
      throw new Error('what came back is not the document');
    }
    return true;
  });

  await check('the file served is the one that candidate\'s own row points at', async () => {
    const { data: file, error } = await admin.storage
      .from('documents')
      .download(withCv.cv_url);
    if (error) throw error;
    const stored = Buffer.from(await file.arrayBuffer());
    const res = await fetch(`${APP}/api/recruitment/cv/${withCv.id}`, { headers: adminHeaders });
    const served = Buffer.from(await res.arrayBuffer());
    if (served.length !== stored.length) {
      throw new Error(`the route served ${served.length} bytes and the file is ${stored.length}`);
    }
    if (!served.slice(0, 64).equals(stored.slice(0, 64))) {
      throw new Error('the route served something else');
    }
    return true;
  });

  await check('the file goes out named after the candidate, not after itself', async () => {
    const res = await fetch(`${APP}/api/recruitment/cv/${withCv.id}`, { headers: adminHeaders });
    const disposition = res.headers.get('content-disposition') || '';
    if (!disposition.includes(withCv.serial)) {
      throw new Error(`the file went out as "${disposition}"`);
    }
    if (disposition.includes(withCv.cv_url.split('/').pop())) {
      throw new Error('the file went out under the name it was stored under');
    }
    return true;
  });

  await check('a candidate with no CV is told so, and is not given a file', async () => {
    const res = await fetch(`${APP}/api/recruitment/cv/${created.id}`, { headers: adminHeaders });
    if (res.status !== 404) throw new Error(`the route answered ${res.status}`);
    const body = await res.json().catch(() => ({}));
    if (!body.error) throw new Error('the refusal said nothing');
    return true;
  });

  await check('a candidate who is not in the book is refused', async () => {
    const res = await fetch(`${APP}/api/recruitment/cv/999999999`, { headers: adminHeaders });
    if (res.status !== 404) throw new Error(`the route answered ${res.status}`);
    return true;
  });

  await check('a request that names nobody in particular is refused', async () => {
    const res = await fetch(`${APP}/api/recruitment/cv/not-a-candidate`, { headers: adminHeaders });
    if (res.status !== 400) throw new Error(`the route answered ${res.status}`);
    return true;
  });

  await check('a visitor who is not signed in is given no CV', async () => {
    const res = await fetch(`${APP}/api/recruitment/cv/${withCv.id}`);
    const body = Buffer.from(await res.arrayBuffer());
    if (body.slice(0, 5).toString('latin1') === '%PDF-') {
      throw new Error('the document was handed to a visitor');
    }
    return true;
  });

  await check('somebody who may not open recruitment is refused', async () => {
    if (!refusedHeaders) throw new Error('there is no employee account to sign in as');
    const res = await fetch(`${APP}/api/recruitment/cv/${withCv.id}`, { headers: refusedHeaders });
    if (res.status !== 403) throw new Error(`the route answered ${res.status}`);
    const body = await res.json().catch(() => ({}));
    if (!body.error) throw new Error('the refusal said nothing');
    return true;
  });
} finally {
  await anon.from('candidates').delete().eq('id', created.id);
}

console.log(`\n${passed} check(s) passed`);
