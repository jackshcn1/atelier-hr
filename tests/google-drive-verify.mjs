/**
 * tests/google-drive-verify.mjs
 *
 * The Google sign-in broke once already: the person agreed to everything, came
 * back, and the site said the sign-in had not gone through. The cause was a
 * single line — the access token was handed to the Drive library as a bare
 * string, which the library sends as an API key, and Drive turns an API key
 * away with "API keys are not supported by this API".
 *
 * Nothing caught it, because the one function it lived in had no test. These
 * checks look at what the request actually carries, against a local server —
 * no Google account, no network.
 *
 * Run: npm run test:drive
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { google } from 'googleapis';
import { accountEmail, fileBytes } from '../lib/googleUserDrive.js';
import { connectionStatus } from '../lib/googleConnections.js';

// The real environment, when this machine has one — so the checks below can
// ask the database whether a connection is there, rather than stopping at
// "no database on this machine".
if (existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    process.env[line.slice(0, i).trim()] = line
      .slice(i + 1)
      .trim()
      .replace(/^["']|["']$/g, '');
  }
}

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${error.message}`);
    process.exitCode = 1;
  }
}

console.log('google drive');

// A local server that stands in for Drive, and remembers what it was sent.
let seen = null;
const server = http.createServer((req, res) => {
  seen = {
    url: req.url,
    authorization: req.headers.authorization || null,
  };
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ user: { emailAddress: 'apirishab@gmail.com' } }));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const rootUrl = `http://127.0.0.1:${server.address().port}/`;

await check('the access token travels as a bearer token, not as an API key', async () => {
  seen = null;
  const email = await accountEmail('ya29.fake-access-token', { rootUrl });

  assert.equal(email, 'apirishab@gmail.com', 'the account email was not read');
  assert.match(seen.authorization || '', /^Bearer ya29\.fake-access-token$/,
    `the request carried "${seen.authorization}" instead of a bearer token`);
  assert.equal(/[?&]key=/.test(seen.url), false,
    `the request sent the token as an API key: ${seen.url}`);
});

await check('a token handed over as a bare string is sent as an API key — the bug', async () => {
  // This is what the code used to do. It is spelled out here so the mistake
  // cannot come back unnoticed: Drive refuses an API key for this endpoint.
  seen = null;
  const client = google.drive({ version: 'v3', auth: 'ya29.fake-access-token', rootUrl });
  client.about.get({ fields: 'user' }).catch(() => {});

  // The request is made in the background; wait for it to arrive.
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(seen?.authorization, null,
    'a bare token should not have produced a bearer header');
  assert.equal(/[?&]key=ya29\.fake-access-token/.test(seen?.url || ''), true,
    `a bare token should have been sent as an API key, not as "${seen?.url}"`);
});

server.close();

// The downloaded file.
//
// A download comes back in one of three shapes, and the invoice route hands
// the bytes straight to the browser. When the library started handing the
// file over as a Blob, every invoice the site served failed with "The invoice
// could not be read from Drive" — while the upload, the bill and the link
// were all perfectly fine. So all three shapes are pinned down here.

await check('a download that comes back as a Blob is read into bytes', async () => {
  const bytes = await fileBytes(new Blob([Buffer.from('%PDF-1.4 hello')]));
  assert.ok(Buffer.isBuffer(bytes), 'the Blob did not become a Buffer');
  assert.equal(bytes.subarray(0, 8).toString('latin1'), '%PDF-1.4');
});

await check('a download that comes back as a Buffer stays a Buffer', async () => {
  const original = Buffer.from('%PDF-1.4 hello');
  const bytes = await fileBytes(original);
  assert.equal(bytes, original);
});

await check('a download that comes back as a stream is read into bytes', async () => {
  const bytes = await fileBytes(Readable.from([Buffer.from('%PDF-1.4 '), Buffer.from('hello')]));
  assert.ok(Buffer.isBuffer(bytes), 'the stream did not become a Buffer');
  assert.equal(bytes.toString('latin1'), '%PDF-1.4 hello');
});

await check('something that is not a file at all is turned away', async () => {
  assert.equal(await fileBytes(null), null);
  assert.equal(await fileBytes(undefined), null);
  assert.equal(await fileBytes('a string'), null);
});

// ---------------------------------------------------------------------------
// The name has to be where it is used
// ---------------------------------------------------------------------------

await check('asking whether a connection is there does not die on a name that is not in scope', async () => {
  // **A re-export is not an import.** `export { oauthConfigured } from
  // './googleOAuth.js'` publishes the name to the *other* modules and leaves
  // it out of *this* module's own scope — so `connectionStatus()`, which
  // calls it, threw *"oauthConfigured is not defined"* the moment anyone
  // asked whether a connection was there. The Customer Overview asked, and
  // the page died.
  //
  // Nothing caught it, because no check ever called the function.
  let result = null;
  let thrown = null;
  try {
    result = await connectionStatus('google_business');
  } catch (error) {
    thrown = error;
  }

  if (result) {
    assert.equal(typeof result.connected, 'boolean');
    assert.ok('email' in result);
    return;
  }

  // A machine with no database configured is a different thing entirely, and
  // it is allowed to stop the call — but a name that is not in scope is not.
  assert.ok(
    !/is not defined/.test(String(thrown?.message || '')),
    `connectionStatus() failed on a name that is not in scope: ${thrown?.message}`,
  );
  assert.ok(
    /Supabase is not configured/.test(String(thrown?.message || '')),
    `connectionStatus() failed for an unexpected reason: ${thrown?.message}`,
  );
});

console.log(`\n${passed} check(s) passed`);
if (process.exitCode) process.exit(process.exitCode);
