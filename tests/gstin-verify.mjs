/*
 * tests/gstin-verify.mjs
 *
 * The GST number in the quote tool: **the rules of a GST number**, and **what
 * the quote book does with one**.
 *
 * The owner asked (13 Dec 2026) whether the GST portal could be plugged into
 * the quote form, so that an employee types a GST number and the legal address
 * comes back by itself. The answer this suite proves is the honest one:
 *
 *   - **The portal itself is not plugged in.** GSTN publishes no free, open
 *     API, and its public taxpayer search is a captcha'd page for a person.
 *     Automating it would be circumventing an anti-bot control, in breach of
 *     GSTN's terms, and brittle in the worst way.
 *   - **So the number is checked offline instead.** A GSTIN is fifteen
 *     characters and the last one is a check digit, so a number typed by hand
 *     with one character wrong is caught the moment it is typed.
 *   - **And the free answer is our own records.** The company master already
 *     holds the legal name, the address and the GST number of every company we
 *     have quoted — so a customer we have quoted before is answered instantly,
 *     for nothing.
 *   - **The automatic pull is one environment variable away.** With
 *     `GST_LOOKUP_API_KEY` set, the route asks a GST verification API run by a
 *     licensed provider. Without it, the route says so plainly.
 *
 * There are two kinds of check:
 *
 *   1. **The rules.** The check digit, the state, the PAN, the holder type —
 *      pure, so they can be checked without a database.
 *   2. **The real books.** A malformed GST number is refused by the real route
 *      and does not take a quote number; a good one is accepted and cleaned up
 *      as it is written; and the page says what it says while it is being
 *      typed.
 *
 * It raises its own quote and takes it away afterwards, and it puts the
 * serial counter back — a gap in the owner's numbers is a failure of the run.
 *
 * Run: npm run test:gstin
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

import {
  GSTIN_LENGTH,
  GST_PORTAL_SEARCH,
  GST_STATES,
  PAN_HOLDER_TYPES,
  gstinCheckDigit,
  gstinSummary,
  isValidGstin,
  normaliseGstin,
  readGstin,
} from '../lib/gstin.js';
import { lookupReason } from '../lib/gstLookup.js';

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
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

/**
 * The client that does the table work.
 *
 * **A client that has signed somebody in stops being the service client**, so
 * the sign-in has its own client and the books are read and written with this
 * one.
 */
const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

/** The marker on everything this run leaves behind. */
const MARKER = 'ZZ GST check company';

/**
 * Two GST numbers: the one that is on the books, and one that is not.
 *
 * **They are different on purpose** — the quote this run raises carries the
 * second one, so the answer it gets back from our own records is the answer
 * about its own row and not about the customer already on file.
 */
const GOOD = '32AABCP3229N2ZE';
const ALSO_GOOD = '32AABCP3229N3ZD';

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

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

console.log('\nthe rules of a GST number');

await check('a GST number is cleaned up before it is read', () => {
  assert.equal(normaliseGstin(' 32 aabcp3229n2ze '), '32AABCP3229N2ZE');
  assert.equal(normaliseGstin('32-AABC-P3229-N2ZE'), '32AABCP3229N2ZE');
  assert.equal(normaliseGstin(''), '');
  assert.equal(normaliseGstin(null), '');
  return true;
});

await check('the numbers that are real pass, and the ones with a typo do not', () => {
  const good = [
    '27AAACR5055K1Z7',
    '33AAACC1206D1ZN',
    '32ACLFA9308E1ZL',
    // **GSTN's own manual** uses this one — so the check digit is proved
    // against the source, not against a blog.
    '07AEFPA4963B1ZY',
    GOOD,
    ALSO_GOOD,
  ];
  for (const gstin of good) {
    assert.ok(isValidGstin(gstin), `${gstin} should be valid`);
  }
  const bad = ['33AAACC1206D1ZM', '27AAACR5055K1Z8', '32ACLFA9308E1ZM', '32AABCP3229N2ZF'];
  for (const gstin of bad) {
    assert.ok(!isValidGstin(gstin), `${gstin} should not be valid`);
  }
  return true;
});

await check('the check digit is the one the number needs', () => {
  assert.equal(gstinCheckDigit(GOOD.slice(0, 14)), 'E');
  assert.equal(gstinCheckDigit('27AAACR5055K1Z'), '7');
  // A prefix that is not fourteen characters has no check digit to give.
  assert.equal(gstinCheckDigit('32AABCP3229N2'), null);
  assert.equal(gstinCheckDigit(GOOD), null, 'the whole number is not a prefix');
  return true;
});

await check('the check digit agrees with itself, character for character', () => {
  // **A deterministic sweep**, so a failure can be looked at again. Every
  // fourteen-character prefix is given the check digit it needs, and one
  // character off it.
  const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let seed = 7;
  const next = () => {
    seed = (seed * 31 + 17) % 1047296;
    return CHARS[seed % CHARS.length];
  };
  for (let round = 0; round < 400; round += 1) {
    let prefix = '';
    for (let i = 0; i < 14; i += 1) prefix += next();
    const check = gstinCheckDigit(prefix);
    assert.ok(check, 'a prefix of the right length must have a check digit');
    assert.ok(isValidGstin(prefix + check), `${prefix + check} should be valid`);
    const wrong = CHARS[(CHARS.indexOf(check) + 7) % CHARS.length];
    assert.ok(!isValidGstin(prefix + wrong), `${prefix + wrong} should not be valid`);
  }
  return true;
});

await check('the number says its state, its PAN and who it belongs to', () => {
  const read = readGstin(GOOD);
  assert.ok(read.ok, 'the number on the books should be right');
  assert.equal(read.stateCode, '32');
  assert.equal(read.stateName, 'Kerala');
  assert.equal(read.pan, 'AABCP3229N');
  assert.equal(read.holder, 'C');
  assert.equal(read.holderName, 'a company');
  assert.equal(read.entity, '2');
  return true;
});

await check('a typo is said plainly, and the number it would need is named', () => {
  const read = readGstin('32AABCP3229N2ZF');
  assert.ok(!read.ok, 'the number with the wrong last character should not pass');
  assert.match(read.reason, /last character should be/i);
  assert.match(read.reason, /E/);
  return true;
});

await check('a number that is not written correctly says why', () => {
  const short = readGstin('32AABCP3229N2Z');
  assert.ok(!short.ok);
  assert.match(short.reason, /15 characters/);
  assert.match(short.reason, /14 so far/);

  assert.equal(readGstin('').ok, false, 'an empty number is not a valid one');
  assert.equal(readGstin('').reason, '', 'an empty number says nothing');
  return true;
});

await check('a number of another kind is let through, because refusing it would refuse a real number', () => {
  // **A TAN instead of a PAN** (a tax deductor may register on one), a **UIN**
  // (an embassy), a **non-resident's** number, a **temporary ID** — none of
  // them carries a check digit, so the check digit cannot be tested on them.
  for (const gstin of ['0717USA12345NF1', '0717AUS12345UN1', '2921IND00009NRI']) {
    const read = readGstin(gstin);
    assert.ok(read.ok, `${gstin} should be let through`);
    assert.equal(read.ordinary, false, `${gstin} is not the ordinary shape`);
    assert.match(read.note, /not the usual format/i);
  }

  // **A number whose middle is not a PAN** is the same kind of thing.
  const noPan = readGstin('32AAB1P3229N2ZE');
  assert.ok(noPan.ok, 'a number without a PAN in the middle should be let through');
  assert.match(noPan.note, /not the usual format/i);
  return true;
});

await check('a state code we do not have on file is said, not refused', () => {
  // **The check digit covers the state code**, so a number that gets this far
  // is internally consistent — but the prefix is one we cannot name.
  const retired = readGstin('25AAACR5055K1ZB');
  assert.ok(retired.ok, 'a retired state code should not be refused');
  assert.match(retired.note, /not a state code we have on file/i);

  const unknown = readGstin('42AABCP3229N2ZD');
  assert.ok(unknown.ok);
  assert.match(unknown.note, /not a state code we have on file/i);
  return true;
});

await check('every state code in the list is one GSTN uses', () => {
  // 25 and 28 are retired — 25 went into 26, and Andhra Pradesh moved to 37.
  assert.equal(GST_STATES['25'], undefined);
  assert.equal(GST_STATES['28'], undefined);
  assert.equal(GST_STATES['37'], 'Andhra Pradesh');
  assert.equal(GST_STATES['32'], 'Kerala');
  assert.equal(GST_STATES['97'], 'Other Territory');
  assert.equal(GST_STATES['99'], 'Centre Jurisdiction');
  return true;
});

await check('the PAN says whether it belongs to a company or a person', () => {
  assert.equal(PAN_HOLDER_TYPES.P, 'an individual');
  assert.equal(PAN_HOLDER_TYPES.C, 'a company');
  assert.equal(PAN_HOLDER_TYPES.H, 'a Hindu Undivided Family');
  assert.equal(PAN_HOLDER_TYPES.F, 'a firm or LLP');
  assert.equal(PAN_HOLDER_TYPES.T, 'a trust');
  assert.equal(PAN_HOLDER_TYPES.G, 'a government department');
  return true;
});

await check('a number in one line says only what is true', () => {
  assert.equal(gstinSummary(GOOD), 'Kerala · PAN AABCP3229N · a company');
  assert.equal(gstinSummary('32AABCP3229N2ZF'), '', 'a number that is not right says nothing');
  assert.equal(gstinSummary(''), '');
  return true;
});

await check('the portal the employee is sent to is the taxpayer search', () => {
  assert.equal(GST_PORTAL_SEARCH, 'https://services.gst.gov.in/services/searchtp');
  return true;
});

await check('every way of not knowing is said in plain words', () => {
  assert.match(lookupReason('not_configured'), /not set up/i);
  assert.match(lookupReason('invalid'), /not written correctly/i);
  assert.match(lookupReason('not_found'), /no business under this number/i);
  assert.match(lookupReason('inactive'), /not active/i);
  assert.match(lookupReason('unreachable'), /could not be reached/i);
  return true;
});

// ---------------------------------------------------------------------------
// The real books
// ---------------------------------------------------------------------------

console.log('\nthe quote book, against the real books');

/** A session for an account, with the cookie as well as the bearer token. */
async function sessionFor(email) {
  const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
  const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
  const cookie = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token=${raw}`;
  return {
    accessToken: minted.session.access_token,
    raw,
    headers: { Authorization: `Bearer ${minted.session.access_token}`, Cookie: cookie },
  };
}

const { data: profiles } = await service
  .from('profiles').select('id, email, role, is_super_admin').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const adminEmail = (userPage?.users || []).find(u => u.id === profiles?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!adminEmail) { console.error('No account to sign in as.'); process.exit(2); }

const boss = await sessionFor(adminEmail);

/** The counter as it is now, so it can be put back. */
const { data: counterRow } = await service
  .from('quote_counters').select('last_serial').eq('scope_key', 'all').maybeSingle();
const counterBefore = Number(counterRow?.last_serial ?? 0);

/**
 * Take the books back to how they were found.
 *
 * **By pattern, not only by id** — a run that dies halfway leaves rows behind
 * and the next run has to sweep them up. The serial counter is put back too,
 * so a test run does not leave a gap in the numbers the owner hands out.
 */
async function sweep() {
  const { data: strays } = await service
    .from('quotes')
    .select('id, serial')
    .ilike('company_name', `%${MARKER}%`);
  for (const quote of strays || []) {
    await service.from('quote_lines').delete().eq('quote_id', quote.id);
    await service.from('quotes').delete().eq('id', quote.id);
  }
  const { data: companies } = await service
    .from('quote_companies')
    .select('id')
    .ilike('name', `%${MARKER}%`);
  for (const company of companies || []) {
    await service.from('quote_companies').delete().eq('id', company.id);
  }

  // The counter goes back only if nobody else has been given a number since —
  // a number that is out there must never be handed out twice.
  const { data: later } = await service
    .from('quotes').select('serial').gt('serial', counterBefore);
  if (!later || later.length === 0) {
    await service.from('quote_counters')
      .update({ last_serial: counterBefore, updated_at: new Date().toISOString() })
      .eq('scope_key', 'all');
    const { data: readBack } = await service
      .from('quote_counters').select('last_serial').eq('scope_key', 'all').maybeSingle();
    if (readBack?.last_serial !== counterBefore) {
      console.error(`  (THE COUNTER WAS NOT PUT BACK — it stands at ${readBack?.last_serial}, not ${counterBefore})`);
      process.exitCode = 1;
    }
  } else {
    console.error(`  (the counter was NOT put back — these quotes still hold numbers past ${counterBefore}: ${JSON.stringify(later)})`);
    process.exitCode = 1;
  }
}

// Anything a previous run left behind goes first.
await sweep();

/** The quote a check raises through the real route. */
function quoteBody(companyName, gst) {
  return {
    company_name: companyName,
    company_address: '1 Test Street\nKochi',
    company_gst: gst,
    quote_date: new Date().toISOString().slice(0, 10),
    discount_mode: 'none',
    lines: [{ description: 'TEST ITEM', quantity: 1, unit: 'NOS', mrp: 100, tax_rate: 5 }],
  };
}

await check('the GST number already on the books is a right one', async () => {
  const { data: quotes } = await service
    .from('quotes').select('company_gst, company_name').not('company_gst', 'is', null);
  assert.ok(quotes && quotes.length, 'there should be a quote on the books');
  for (const quote of quotes) {
    assert.ok(
      isValidGstin(quote.company_gst),
      `the GST number on ${quote.company_name} (${quote.company_gst}) should be right`,
    );
  }
  return true;
});

await check('the route says whether the register can be asked', async () => {
  const res = await fetch(`${APP}/api/quotes/gst`, { headers: boss.headers });
  assert.equal(res.status, 200, 'the route should answer');
  const d = await res.json();
  assert.equal(typeof d.configured, 'boolean', 'the route should say whether it is set up');
  assert.equal(d.provider, 'gstinapi.in');
  return true;
});

await check('a customer we have quoted before is answered from our own records', async () => {
  const { data: companies } = await service
    .from('quote_companies').select('name, address, gst').not('gst', 'is', null).limit(5);
  const withAddress = (companies || []).find(c => c.address);
  assert.ok(withAddress, 'there should be a company on file with an address');

  const res = await fetch(`${APP}/api/quotes/gst?gstin=${encodeURIComponent(withAddress.gst)}`, {
    headers: boss.headers,
  });
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.ok(d.ok, `the lookup should have answered: ${d.reason || ''}`);
  assert.equal(d.source, 'our_records', 'the answer should come from our own records');
  assert.equal(d.address, withAddress.address, 'the address on file should come back');
  assert.equal(d.legalName, withAddress.name);
  return true;
});

await check('a number that is not written correctly is refused before anything is looked up', async () => {
  const res = await fetch(`${APP}/api/quotes/gst?gstin=32AABCP3229N2ZF`, { headers: boss.headers });
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.equal(d.ok, false);
  assert.equal(d.code, 'invalid');
  assert.match(d.reason, /last character should be/i);
  return true;
});

await check('a malformed GST number is refused by the quote route', async () => {
  const before = await service
    .from('quote_counters').select('last_serial').eq('scope_key', 'all').maybeSingle();
  const res = await fetch(`${APP}/api/quotes`, {
    method: 'POST',
    headers: { ...boss.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(quoteBody(`${MARKER} bad`, '32AABCP3229N2ZF')),
  });
  assert.equal(res.status, 400, 'the quote should be refused');
  const d = await res.json();
  assert.match(d.error, /GST number needs a look/i);
  assert.match(d.error, /last character should be/i);

  // **The number is refused before a quote number is taken** — so a wrong GST
  // number leaves no gap in the owner's numbers.
  const after = await service
    .from('quote_counters').select('last_serial').eq('scope_key', 'all').maybeSingle();
  assert.equal(after?.last_serial, before?.last_serial, 'the counter should not have moved');
  return true;
});

let raisedQuoteId = null;
await check('a right GST number is accepted, and written the way it should be', async () => {
  const res = await fetch(`${APP}/api/quotes`, {
    method: 'POST',
    headers: { ...boss.headers, 'Content-Type': 'application/json' },
    // **Typed with a space and in small letters** — the route cleans it up.
    body: JSON.stringify(quoteBody(`${MARKER} good`, ' 32 aabcp3229n3zd ')),
  });
  assert.equal(res.status, 201, `the quote should be raised: ${JSON.stringify(await res.clone().json().catch(() => ({})))}`);
  const d = await res.json();
  raisedQuoteId = d.quote?.id || d.id;
  assert.ok(raisedQuoteId, 'the quote should have an id');

  const { data: saved } = await service
    .from('quotes').select('company_gst, company_name').eq('id', raisedQuoteId).maybeSingle();
  assert.equal(saved?.company_gst, ALSO_GOOD, 'the number should be written cleanly');
  return true;
});

await check('the company it just wrote is answered from our own records next time', async () => {
  const res = await fetch(`${APP}/api/quotes/gst?gstin=${ALSO_GOOD}`, { headers: boss.headers });
  const d = await res.json();
  assert.ok(d.ok, `the lookup should have answered: ${d.reason || ''}`);
  assert.equal(d.source, 'our_records');
  assert.equal(d.address, '1 Test Street\nKochi');
  return true;
});

await check('a number of another kind is not refused by the route', async () => {
  // **A non-resident's number** — no PAN in the middle, and no check digit.
  // The route must let it through, because refusing it would be refusing a
  // real number.
  const res = await fetch(`${APP}/api/quotes`, {
    method: 'POST',
    headers: { ...boss.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(quoteBody(`${MARKER} special`, '0717USA12345NF1')),
  });
  assert.equal(res.status, 201, `the quote should be raised: ${JSON.stringify(await res.clone().json().catch(() => ({})))}`);
  const d = await res.json();
  const id = d.quote?.id || d.id;
  if (id) {
    const { data: saved } = await service
      .from('quotes').select('company_gst').eq('id', id).maybeSingle();
    assert.equal(saved?.company_gst, '0717USA12345NF1', 'the number should be written as it was typed');
  }
  return true;
});

await check('the page says what is wrong with the number as it is typed', async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1200 } });
  await ctx.addCookies([{
    name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
    value: boss.raw, domain: new URL(APP).hostname, path: '/', httpOnly: false, sameSite: 'Lax',
  }]);
  const page = await ctx.newPage();
  try {
    await page.goto(`${APP}/quotes/new`, { waitUntil: 'networkidle' });
    const box = page.locator('#gst');
    await box.waitFor({ state: 'visible', timeout: 15000 });

    await box.fill('32AABCP3229N2ZF');
    await page.waitForTimeout(400);
    const wrong = (await page.locator('#gst-note').innerText()).toLowerCase();
    assert.match(wrong, /last character should be/i, `the page should say what is wrong: ${wrong}`);

    await box.fill('32AABCP3229N2ZE');
    await page.waitForTimeout(400);
    const right = (await page.locator('#gst-note').innerText()).toLowerCase();
    assert.match(right, /kerala/, `the page should name the state: ${right}`);
    assert.match(right, /a company/, `the page should say who it belongs to: ${right}`);

    // **The portal is one click away**, and it is the taxpayer search.
    const portal = page.locator('a[href*="services.gst.gov.in"]');
    assert.equal(await portal.count(), 1, 'there should be a link to the GST portal');
    assert.match(await portal.getAttribute('href'), /services\.gst\.gov\.in\/services\/searchtp/);
  } finally {
    await browser.close();
  }
  return true;
});

// The books are put back before the run ends.
await sweep();

// The quote this run raised must be gone.
if (raisedQuoteId) {
  const { data: left } = await service.from('quotes').select('id').eq('id', raisedQuoteId).maybeSingle();
  if (left) {
    console.error('  (THE QUOTE THIS RUN RAISED IS STILL ON THE BOOKS)');
    process.exitCode = 1;
  }
}

console.log(`\n${passed} checks passed.`);
if (process.exitCode) {
  console.error('Some checks did not hold.');
}
