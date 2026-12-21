/*
 * tests/stock-count-verify.mjs
 *
 * The stock check: the count the team takes in the racks, and the variance it
 * leaves against what Petpooja believes it holds.
 *
 * The owner's ask (19 Dec 2026): *"a Stock checking page, where my team should
 * be able to take actual physical stock via our page, which should sync back and
 * update the actual closing stock in Petpooja to find the variance between
 * actual and system stock."*
 *
 * So there are two kinds of check:
 *
 *   1. **The rules.** Which way round the variance goes, what the gross short
 *      and the gross over are, that the money is rounded once, that a code is
 *      looked up the same way however it was typed, that a name that fits two
 *      ingredients binds neither of them, and that a count which has been
 *      submitted cannot be changed. Pure, so they are checked without a
 *      database.
 *   2. **The real books.** A count raised through the real route takes a line,
 *      the line comes back, a rescan adds to it and takes off from it, the
 *      count is blind while it is being taken, and once it is submitted it
 *      cannot be touched again.
 *
 * **The suite writes a count of its own and takes it away afterwards**, and it
 * proves it took it away.
 *
 * **It never writes to Petpooja.** The write-back opens a browser on Petpooja
 * and changes the outlet's real stock, so it is not something a test may do.
 * That step is proved by the owner, on a real count, with his own eyes.
 *
 * Run: npm run test:stock
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';

import { todayInIST, yesterdayInIST } from '../lib/financePeriod.js';

import {
  COUNT_STATUS,
  buildVarianceReport,
  canEdit,
  canSubmit,
  canWrite,
  countTable,
  lineValue,
  parseQty,
  petpoojaDate,
  round2,
  statusLabel,
  varianceOf,
} from '../lib/stockCount.js';
import {
  barcodeKey,
  buildBarcodeBook,
  compactName,
  matchOne,
  nameSimilarity,
  normaliseName,
  proposeItems,
  searchItems,
} from '../lib/stockItems.js';
import {
  PETPOOJA_LOGIN_BUDGET_MS,
  SESSION_COOKIE_NAMES,
  clampToBudget,
  liveSessionCookies,
  restoreSession,
} from '../lib/petpoojaBrowser.js';
import { serverlessChromiumArgs } from '../lib/serverlessBrowser.js';
import { within } from '../lib/stockPetpooja.js';
import {
  clearPetpoojaSession,
  loadPetpoojaSession,
  savePetpoojaSession,
} from '../lib/petpoojaSession.js';

// ---------------------------------------------------------------------------
// The environment.
// ---------------------------------------------------------------------------

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
    .map((l) => {
      const at = l.indexOf('=');
      return [l.slice(0, at).trim(), l.slice(at + 1).trim()];
    }),
);
for (const [k, v] of Object.entries(env)) {
  if (process.env[k] === undefined) process.env[k] = v;
}

let passed = 0;
let failed = 0;
const failures = [];

/**
 * One check.
 *
 * **It may be asynchronous** — the live checks call the real routes, and a
 * check that swallowed its own failure would pass without having checked
 * anything.
 */
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failed += 1;
    failures.push(`${name}\n    ${error.message}`);
  }
}

const APP_URL = process.env.VERIFY_APP_URL || 'http://localhost:3000';

// ===========================================================================
// 1. The rules.
// ===========================================================================

await check('a count is a number of things, and nothing else', () => {
  assert.equal(parseQty('12').ok, true);
  assert.equal(parseQty('12').qty, 12);
  assert.equal(parseQty(' 12.5 ').qty, 12.5);
  assert.equal(parseQty('0').ok, true, 'a count of nothing is an answer');
  assert.equal(parseQty('').ok, false);
  assert.equal(parseQty('-1').ok, false, 'a rack cannot hold minus cakes');
  assert.equal(parseQty('abc').ok, false);
  assert.equal(parseQty('1.2.3').ok, false);
  assert.equal(parseQty('1e5').ok, false);
});

await check('the variance is counted minus system, and a short is negative', () => {
  assert.equal(varianceOf(10, 4), 6);
  assert.equal(varianceOf(4, 10), -6);
  assert.equal(varianceOf(4, 4), 0);
});

await check('the count has three states, and only three', () => {
  assert.equal(canEdit(COUNT_STATUS.open), true);
  assert.equal(canEdit(COUNT_STATUS.submitted), false);
  assert.equal(canEdit(COUNT_STATUS.written), false);

  assert.equal(canSubmit(COUNT_STATUS.open, 3), true);
  assert.equal(canSubmit(COUNT_STATUS.open, 0), false, 'an empty count is not a count');
  assert.equal(canSubmit(COUNT_STATUS.submitted, 3), false);

  assert.equal(canWrite(COUNT_STATUS.submitted), true);
  assert.equal(canWrite(COUNT_STATUS.open), false, 'Petpooja is not written before the sign-off');
  assert.equal(canWrite(COUNT_STATUS.written), false, 'a written count cannot be written again');

  assert.match(statusLabel(COUNT_STATUS.open), /Counting/);
  assert.match(statusLabel(COUNT_STATUS.submitted), /sign-off/);
  assert.match(statusLabel(COUNT_STATUS.written), /Petpooja/);
});

await check('Petpooja is given the day in its own words', () => {
  assert.equal(petpoojaDate('2026-12-19'), '19 Dec 2026');
  assert.equal(petpoojaDate('2026-01-05'), '5 Jan 2026');
  assert.equal(petpoojaDate('not a date'), '');
});

await check('a code is looked up the same way however it was typed', () => {
  assert.equal(barcodeKey(' pc798 '), 'PC798');
  assert.equal(barcodeKey('PC798'), 'PC798');
  assert.equal(barcodeKey(' 8431356070997 '), '8431356070997');
});

await check('two names are the same name however they are written', () => {
  assert.equal(normaliseName('White Plum Cake 800 Gm'), 'white plum cake 800 gm');
  assert.equal(compactName('800 Gm'), '800gm');
  assert.equal(compactName('800gm'), '800gm');
  assert.ok(nameSimilarity('Plum Cake', 'Plum Cake') === 1);
  assert.ok(nameSimilarity('Plum Cake', 'Mango Cake') > 0);
  assert.equal(nameSimilarity('Plum Cake', 'Flour'), 0);
});

await check('a name that fits one ingredient binds it, and a name that fits two binds neither', () => {
  const items = [
    { id: 'a', name: 'White Plum Cake 800 Gm' },
    { id: 'b', name: 'Ari Unda 8 Nos' },
    { id: 'c', name: 'Ari Unda 8 Nos' },
  ];
  const index = { byName: new Map(), byCompact: new Map() };
  for (const item of items) {
    const key = normaliseName(item.name);
    index.byName.set(key, [...(index.byName.get(key) || []), item]);
    const compact = compactName(item.name);
    index.byCompact.set(compact, [...(index.byCompact.get(compact) || []), item]);
  }

  const one = matchOne({ name: 'White Plum Cake 800 Gm' }, index);
  assert.equal(one?.id, 'a', 'the one ingredient the name points at');

  const two = matchOne({ name: 'Ari Unda 8 Nos' }, index);
  assert.equal(two, null, 'two rows with one name are ambiguous, and nothing is bound');
});

await check('every code is kept, and a code that matched nothing is still kept', () => {
  const items = [{ id: 'a', name: 'White Plum Cake 800 Gm' }];
  const book = buildBarcodeBook(
    [
      { id: 1, name: 'White Plum Cake 800 Gm', short_name: 'PC798', price: 380 },
      { id: 2, name: 'Something Else Entirely', short_name: 'XX999', price: 100 },
      { id: 3, name: 'No Code At All', short_name: '', price: 100 },
    ],
    items,
  );

  assert.equal(book.length, 2, 'the code with no code in it is not a code');
  const known = book.find((b) => b.barcode === 'PC798');
  assert.equal(known.item_id, 'a');
  assert.equal(known.confirmed, true);
  assert.equal(known.price, 380);
  assert.equal(known.price_source, 'menu');

  const unknown = book.find((b) => b.barcode === 'XX999');
  assert.equal(unknown.item_id, null, 'nothing is bound that the name does not say');
  assert.equal(unknown.confirmed, false);
  assert.equal(unknown.menu_name, 'Something Else Entirely', 'the name it goes by is still kept');
});

await check('the same code twice is one row', () => {
  const book = buildBarcodeBook(
    [
      { id: 1, name: 'A', short_name: 'PC798', price: 10 },
      { id: 2, name: 'B', short_name: 'pc798', price: 20 },
    ],
    [],
  );
  assert.equal(book.length, 1);
});

await check('an unknown code is offered what it could be, and never bound by itself', () => {
  const items = [
    { id: 'a', name: 'White Plum Cake 800 Gm' },
    { id: 'b', name: 'Chocolate Truffle Cake' },
    { id: 'c', name: 'Maida Flour' },
  ];
  const menu = [{ id: 1, name: 'White Plum Cake 800 Gm', short_name: 'PC798', price: 380 }];
  const { menuItem, candidates } = proposeItems('PC798', menu, items);
  assert.equal(menuItem?.id, 1);
  assert.equal(candidates[0].id, 'a', 'the ingredient it names is offered first');
  assert.ok(candidates.length < items.length, 'only the close ones are offered');
});

await check('a search over the ingredients finds what is typed', () => {
  const items = [
    { id: 'a', name: 'White Plum Cake 800 Gm' },
    { id: 'b', name: 'Maida Flour' },
    { id: 'c', name: 'Sugar' },
  ];
  assert.equal(searchItems('plum', items)[0].id, 'a');
  assert.equal(searchItems('flour', items)[0].id, 'b');
  assert.equal(searchItems('zzzz', items).length, 0);
});

await check('the money is rounded once, and the total is the sum of the rounded lines', () => {
  const lines = [
    { item_id: 'a', name: 'A', qty: 10, system_stock: 4, price: 33.333, price_source: 'menu' },
    { item_id: 'b', name: 'B', qty: 2, system_stock: 5, price: 10, price_source: 'menu' },
  ];
  const report = buildVarianceReport(lines);

  // 6 × 33.333 = 199.998 → 200.00 ; -3 × 10 = -30
  assert.equal(report.rows.find((r) => r.item_id === 'a').value, 200);
  assert.equal(report.rows.find((r) => r.item_id === 'b').value, -30);
  assert.equal(report.totals.net_value, 170, 'the total is the sum of the rounded lines');
  assert.equal(report.totals.short_value, -30);
  assert.equal(report.totals.over_value, 200);
});

await check('the gross is never netted away silently', () => {
  const report = buildVarianceReport([
    { item_id: 'a', name: 'Short', qty: 1, system_stock: 10, price: 100, price_source: 'menu' },
    { item_id: 'b', name: 'Over', qty: 10, system_stock: 1, price: 100, price_source: 'menu' },
  ]);
  assert.equal(report.totals.short_units, 9);
  assert.equal(report.totals.over_units, 9);
  assert.equal(report.totals.net_units, 0, 'the net is nothing, and both sides are still shown');
  assert.equal(report.totals.short_value, -900);
  assert.equal(report.totals.over_value, 900);
});

await check('the rows are ranked by the money that moved', () => {
  const report = buildVarianceReport([
    { item_id: 'small', name: 'Small', qty: 100, system_stock: 100, price: 5, price_source: 'menu' },
    { item_id: 'big', name: 'Big', qty: 1, system_stock: 1, price: 100, price_source: 'menu' },
  ]);
  assert.equal(report.rows[0].item_id, 'big');
});

await check('an item with no price is shown in units and is never given a zero', () => {
  const report = buildVarianceReport([
    { item_id: 'a', name: 'Flour', qty: 1, system_stock: 10, price: null, price_source: null },
  ]);
  const row = report.rows[0];
  assert.equal(row.value, null, 'no price means no money, not a money of nothing');
  assert.equal(row.variance, -9);
  assert.equal(report.totals.unpriced, 1);
  assert.equal(report.totals.valued, 0);
  assert.equal(report.totals.net_value, 0);
});

await check('a line with no price is worth nothing said as nothing', () => {
  assert.deepEqual(lineValue({ variance: 5, price: null }), { value: null, price: null, price_source: null });
  assert.deepEqual(lineValue({ variance: 5, price: 0 }), { value: null, price: null, price_source: null });
  assert.equal(lineValue({ variance: 5, price: 12.5 }).value, 62.5);
});

await check('the table of the count holds what was counted', () => {
  const table = countTable([
    { item_id: 'a', name: 'Flour', category: 'Flours', unit: 'Kg', barcode: 'PC798', qty: 12 },
  ]);
  assert.equal(table.length, 1);
  assert.equal(table[0].item_id, 'a');
  assert.equal(table[0].qty, 12);
});

await check('two places in rupees are two places in rupees', () => {
  assert.equal(round2(1.005), 1.01);
  assert.equal(round2(-1.005), -1.01, 'a short and an over of the same size are the same number');
  assert.equal(round2(0.1 + 0.2), 0.3, 'no floating-point dust');
  assert.equal(round2(-0.1 - 0.2), -0.3);
});

await check('a closing stock is entered for the day that has ended', () => {
  // **Petpooja will not close a day that has not ended.** Its own screen opens
  // on yesterday, and it answers a write for today with "please select date
  // within a 30 days".
  const now = new Date();
  const yesterday = yesterdayInIST(now);
  assert.match(yesterday, /^\d{4}-\d{2}-\d{2}$/, 'a day, as YYYY-MM-DD');
  assert.notEqual(yesterday, todayInIST(now), 'the day that has ended is not today');
  assert.equal(
    yesterdayInIST(new Date(now.getTime() + 24 * 60 * 60 * 1000)),
    todayInIST(now),
    'it is the day before today',
  );
});

await check('the login gets one time budget, and no wait outlives it', () => {
  // **Measured on the serverless host, 20 December 2026:** the browser takes
  // about 84 seconds to come up, the closing-stock write takes about 11, and
  // the function may run for 300. The first version of the write ran the
  // login with no limit at all, and it was still logging in when the function
  // was killed — so the count was saved and Petpooja was left alone.
  //
  // The rule: the login may not spend the whole request.
  assert.ok(
    PETPOOJA_LOGIN_BUDGET_MS > 0 && PETPOOJA_LOGIN_BUDGET_MS <= 150000,
    'the login has a budget, and it is short enough to leave the rest of the function room',
  );

  // Every wait is clamped to what is left of the budget — never longer.
  assert.equal(clampToBudget(45000, 10000), 10000, 'a wait is cut down to the time that is left');
  assert.equal(clampToBudget(45000, 45000), 45000, 'a wait that fits is left alone');
  assert.equal(clampToBudget(45000, 0), 0, 'no time left, no wait');
  assert.equal(clampToBudget(45000, -5), 0, 'time cannot run backwards');
  assert.equal(clampToBudget(45000, Number.NaN), 0, 'an unknown remainder is no time at all');
});

await check('the serverless browser is started with the arguments it needs', () => {
  // **The stock count's write was killed at the 300-second mark on 21 December
  // 2026** because its browser was started with four arguments instead of the
  // browser package's own. This is a headless *shell* build: without
  // `--single-process` the renderer cannot start at all, and the run sat there
  // in silence — no line in the log, no answer — until the function was
  // killed. The arguments belong with the browser, so they are checked here.
  const args = serverlessChromiumArgs([
    '--single-process',
    '--no-zygote',
    '--disable-dev-shm-usage',
    '--disk-cache-size=33554432',
  ]);

  assert.ok(args.includes('--single-process'), 'the browser, the GPU and the renderer run in one process');
  assert.ok(args.includes('--no-zygote'), 'and it comes with the flag that goes with it');
  assert.ok(args.includes('--disable-dev-shm-usage'), 'the serverless /dev/shm is tiny');
  assert.ok(args.includes('--disable-gpu'), 'there is no GPU to use');

  const cache = args.find((a) => a.startsWith('--disk-cache-size='));
  assert.ok(cache, 'the disk cache is given a size');
  assert.ok(
    Number(cache.split('=')[1]) <= 2 * 1024 * 1024,
    'a small one — the whole temporary folder is 512MB and a profile is 40MB of it',
  );

  // The list that goes with the browser is kept as it is.
  assert.ok(
    !serverlessChromiumArgs(['--single-process']).includes('--single-process=1'),
    'the package’s own flags are not mangled',
  );
});

await check('a wait is given a time of its own', async () => {
  // **On 21 December 2026 the write was accepted by Petpooja in 67 seconds and
  // the request was killed at 300** — the page that checks whether the write
  // landed never answered, because it is Petpooja's own script and it had
  // work it never finished. A wait that is not given a time of its own is a
  // wait that takes the whole request down with it.
  assert.equal(await within(Promise.resolve('the answer'), 1000), 'the answer', 'an answer comes back');

  const slow = new Promise((resolve) => setTimeout(() => resolve('too late'), 5000));
  assert.equal(await within(slow, 50), null, 'a wait that runs out of time gives nothing back');

  // A failure is a failure — it is not swallowed by the time limit.
  await assert.rejects(
    within(Promise.reject(new Error('Petpooja said no')), 1000),
    /Petpooja said no/,
    'a failure comes back as a failure',
  );
});

await check('a saved session is restored before a login is tried', async () => {
  // Petpooja turns away a login from an address it does not recognise as the
  // one holding the live session, so a session that is worth having is worth
  // restoring — and the check is a request, not a page, because the dashboard
  // is heavy and the browser is what dies on the serverless host.
  const stubContext = (answer) => ({
    added: [],
    async addCookies(list) {
      this.added.push(...list);
    },
    request: {
      async get() {
        return {
          url: () => answer.url,
          ok: () => answer.ok !== false,
          status: () => answer.status || 200,
          text: async () => answer.body || '',
        };
      },
    },
  });

  const cookies = SESSION_COOKIE_NAMES.map((name) => ({
    name,
    value: 'value-of-' + name,
    domain: '.petpooja.com',
    path: '/',
  }));

  // A session that is still alive is restored.
  const alive = stubContext({ url: 'https://billing.petpooja.com/users/dashboard', body: 'Dashboard' });
  assert.equal(await restoreSession(alive, cookies), true, 'a live session is restored');
  assert.equal(alive.added.length, cookies.length, 'every session cookie is put back');

  // A session that is gone is not: Petpooja answers with the login form.
  const dead = stubContext({
    url: 'https://billing.petpooja.com/',
    body: 'data[User][password]',
  });
  assert.equal(await restoreSession(dead, cookies), false, 'a session that was refused is not used');

  // No cookies, nothing to restore.
  assert.equal(await restoreSession(alive, []), false, 'there is no session without cookies');
});

await check('only the session’s own cookies are kept', async () => {
  const context = {
    async cookies() {
      return [
        { name: 'user_id', value: 'a' },
        { name: 'user_key', value: 'b' },
        { name: 'PETPOOJA_CO', value: 'c' },
        { name: 'some_setting', value: 'd' },
      ];
    },
  };
  const kept = await liveSessionCookies(context);
  assert.equal(kept.length, 3, 'the three session cookies are kept');
  assert.ok(
    kept.every((c) => SESSION_COOKIE_NAMES.includes(c.name)),
    'and nothing else is',
  );
});

await check('the Petpooja session is one row, and it comes back as it went in', async () => {
  // **One session, one row, one place.** The nightly pull, the item refresh
  // and the closing-stock write all use it — two features keeping two
  // sessions for one account would be two live sessions, and Petpooja turns
  // away the second login.
  const row = { id: 1, cookies: null };
  const client = {
    from(table) {
      assert.equal(table, 'petpooja_sync_session', 'the session is kept in its own row');
      return {
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  return { data: row.cookies ? { cookies: row.cookies } : null, error: null };
                },
              };
            },
          };
        },
        async upsert(values) {
          row.cookies = values.cookies;
          return { error: null };
        },
        delete() {
          return {
            async eq() {
              row.cookies = null;
              return { error: null };
            },
          };
        },
      };
    },
  };

  assert.equal(await loadPetpoojaSession(client), null, 'there is no session to begin with');

  const cookies = [{ name: 'user_id', value: 'a' }];
  await savePetpoojaSession(client, cookies);
  const read = await loadPetpoojaSession(client);
  assert.equal(read?.length, 1, 'the session is there when it is looked for');
  assert.equal(read[0].name, 'user_id', 'and it is the session that was saved');

  await clearPetpoojaSession(client);
  assert.equal(await loadPetpoojaSession(client), null, 'and it can be let go');
});

// ===========================================================================
// 2. The real books.
// ===========================================================================
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const { data: profiles } = await sb.from('profiles').select('id').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email =
  (userPage?.users || []).find((u) => u.id === profiles?.[0]?.id)?.email ||
  (userPage?.users || [])[0]?.email;
if (!email) {
  console.error('There is no account to sign in as.');
  process.exit(2);
}

const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const signer = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
const { data: minted, error: mintError } = await signer.auth.verifyOtp({
  token_hash: link.properties.hashed_token,
  type: 'magiclink',
});
if (mintError || !minted?.session) {
  console.error(`Could not sign in as ${email}: ${mintError?.message}`);
  process.exit(2);
}
const AUTH = { Authorization: `Bearer ${minted.session.access_token}` };

const countsRoute = await import('../app/api/stock/counts/route.js');
const countRoute = await import('../app/api/stock/counts/[id]/route.js');
const linesRoute = await import('../app/api/stock/counts/[id]/lines/route.js');
const submitRoute = await import('../app/api/stock/counts/[id]/submit/route.js');

/**
 * The routes that live under an id are called with it, the way Next calls
 * them. The route waits for `params`, so it works whether the framework hands
 * them over as an object or as a promise.
 */
const withId = (id) => ({ params: { id } });
const barcodeRoute = await import('../app/api/stock/barcode/route.js');
const itemsRoute = await import('../app/api/stock/items/route.js');

const get = (path) => new Request(`https://atelier.test${path}`, { headers: AUTH });
const post = (path, body) =>
  new Request(`https://atelier.test${path}`, {
    method: 'POST',
    headers: { ...AUTH, 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
const json = async (res) => ({ status: res.status, body: await res.json() });

// **The mark this run leaves behind**, so a run that is killed before it
// reaches its clean-up can pick its own rows up again.
const MARK = 'stock-count-verify';

// A count left behind by an earlier run is taken away first.
const { data: staleCounts } = await sb.from('stock_counts').select('id').like('counted_by_name', `%${MARK}%`);
for (const row of staleCounts || []) {
  await sb.from('stock_counts').delete().eq('id', row.id);
}

// The item master and the barcode book must be in place for the live half.
const { data: items } = await sb.from('stock_items').select('*').order('name').limit(5);
const { data: boundCode } = await sb.from('stock_barcodes').select('*').not('item_id', 'is', null).limit(1);
const { data: unboundCode } = await sb.from('stock_barcodes').select('*').is('item_id', null).limit(1);

await check('the item master has been read from Petpooja', () => {
  assert.ok(items?.length, 'there are no ingredients in the item list — read it from Petpooja first');
  assert.ok(items[0].id, 'an ingredient is named by its row key');
  assert.ok(items[0].name, 'an ingredient has a name');
});

await check('the barcode book has been read from Petpooja', () => {
  assert.ok(boundCode?.length, 'no code is matched to an ingredient');
  assert.ok(boundCode[0].item_id, 'the code points at an ingredient');
});

await check('the item list answers with a summary and with a search', async () => {
  const summary = await json(await itemsRoute.GET(get('/api/stock/items')));
  assert.equal(summary.status, 200);
  assert.ok(summary.body.summary.items > 0, 'the summary says how many ingredients there are');
  assert.ok(summary.body.summary.lastRead, 'the summary says when they were last read');

  const search = await json(await itemsRoute.GET(get(`/api/stock/items?q=${encodeURIComponent(items[0].name.slice(0, 6))}`)));
  assert.equal(search.status, 200);
  assert.ok(search.body.items.length, 'the search finds the ingredient');
});

await check('a code that is known answers with the ingredient it stands for', async () => {
  const answer = await json(await barcodeRoute.GET(get(`/api/stock/barcode?code=${encodeURIComponent(boundCode[0].barcode)}`)));
  assert.equal(answer.status, 200);
  assert.equal(answer.body.known, true);
  assert.equal(answer.body.item.id, boundCode[0].item_id);
});

await check('a code that is not known is offered what it could be', async () => {
  const answer = await json(await barcodeRoute.GET(get('/api/stock/barcode?code=NOT-A-REAL-CODE-999')));
  assert.equal(answer.status, 200);
  assert.equal(answer.body.known, false);
});

await check('a count with no day is for the day that has ended', async () => {
  const raised = await json(await countsRoute.POST(post('/api/stock/counts', {})));
  assert.equal(raised.status, 200);
  try {
    assert.equal(
      raised.body.count.count_date,
      yesterdayInIST(),
      'a count with no day is for the day Petpooja can close',
    );
  } finally {
    await sb.from('stock_counts').delete().eq('id', raised.body.count.id);
  }
});

await check('the counts say which day a count with no day would be for', async () => {
  const listed = await json(await countsRoute.GET(get('/api/stock/counts')));
  assert.equal(listed.status, 200);
  assert.equal(listed.body.default_count_date, yesterdayInIST());
});

await check('a count can be raised, counted, and taken away again', async () => {
  // --- raise it ---
  const raised = await json(await countsRoute.POST(post('/api/stock/counts', { count_date: '2020-01-01' })));
  assert.equal(raised.status, 200);
  const countId = raised.body.count.id;

  try {
    // --- an empty count is not a count ---
    const empty = await json(await submitRoute.POST(post(`/api/stock/counts/${countId}/submit`), withId(countId)));
    assert.equal(empty.status, 400, 'an empty count cannot be submitted');

    // --- count something ---
    const item = items[0];
    const code = boundCode?.[0]?.barcode || null;
    const line = await json(
      await linesRoute.POST(post(`/api/stock/counts/${countId}/lines`, { item_id: item.id, qty: 12, mode: 'set', code }), withId(countId)),
    );
    assert.equal(line.status, 200);
    assert.equal(line.body.line.qty, 12);
    assert.equal(line.body.line.item_id, item.id);

    // --- the count is blind while it is being taken ---
    const during = await json(await countRoute.GET(get(`/api/stock/counts/${countId}`), withId(countId)));
    assert.equal(during.status, 200);
    assert.equal(during.body.blind, true, 'the system figure is hidden while the count is taken');
    assert.equal(during.body.system, undefined, 'there is no system figure in the answer');
    assert.ok(
      !JSON.stringify(during.body.lines).includes('system_stock'),
      'not even in the lines of the count',
    );
    assert.equal(during.body.lines.length, 1);

    // --- a rescan adds to it ---
    const added = await json(
      await linesRoute.POST(post(`/api/stock/counts/${countId}/lines`, { item_id: item.id, qty: 3, mode: 'add', code }), withId(countId)),
    );
    assert.equal(added.body.line.qty, 15, 'the rescan adds to what was entered before');

    // --- and takes off from it ---
    const reduced = await json(
      await linesRoute.POST(post(`/api/stock/counts/${countId}/lines`, { item_id: item.id, qty: 5, mode: 'reduce', code }), withId(countId)),
    );
    assert.equal(reduced.body.line.qty, 10);

    // --- a count cannot go below nothing ---
    const below = await json(
      await linesRoute.POST(post(`/api/stock/counts/${countId}/lines`, { item_id: item.id, qty: 99, mode: 'reduce', code }), withId(countId)),
    );
    assert.equal(below.status, 400, 'there is no such thing as a negative number of things');

    // --- a number that is not a number is refused ---
    const notANumber = await json(
      await linesRoute.POST(post(`/api/stock/counts/${countId}/lines`, { item_id: item.id, qty: 'ten', mode: 'set', code }), withId(countId)),
    );
    assert.equal(notANumber.status, 400);

    // --- submit it ---
    const submitted = await json(await submitRoute.POST(post(`/api/stock/counts/${countId}/submit`), withId(countId)));
    assert.equal(submitted.status, 200);
    assert.equal(submitted.body.count.status, COUNT_STATUS.submitted);

    // --- and it cannot be changed now ---
    const after = await json(await countRoute.GET(get(`/api/stock/counts/${countId}`), withId(countId)));
    assert.equal(after.body.blind, false, 'the count is no longer blind');
    assert.equal(after.body.count.canEdit, false);
    assert.equal(after.body.count.canSubmit, false);
    assert.equal(after.body.count.canWrite, true, 'an administrator may sign it off');

    const late = await json(
      await linesRoute.POST(post(`/api/stock/counts/${countId}/lines`, { item_id: item.id, qty: 99, mode: 'set', code }), withId(countId)),
    );
    assert.equal(late.status, 409, 'a submitted count cannot be counted on');
  } finally {
    // --- and it is taken away again ---
    await sb.from('stock_counts').delete().eq('id', countId);
    const gone = await sb.from('stock_counts').select('id').eq('id', countId);
    assert.equal((gone.data || []).length, 0, 'the count this run raised is gone');
  }
});

await check('a code can be learned at the scan, and remembered', async () => {
  const code = `VERIFY${Date.now().toString().slice(-6)}`;
  const item = items[1];

  const learned = await json(await barcodeRoute.POST(post('/api/stock/barcode', { code, item_id: item.id })));
  assert.equal(learned.status, 200);
  assert.equal(learned.body.item.id, item.id);
  assert.equal(learned.body.learned, true);

  const asked = await json(await barcodeRoute.GET(get(`/api/stock/barcode?code=${encodeURIComponent(code)}`)));
  assert.equal(asked.body.known, true, 'the code is known from then on');
  assert.equal(asked.body.item.id, item.id);

  // A code learned by hand is remembered, and a refresh of the item list does
  // not take it away.
  const { data: kept } = await sb
    .from('stock_barcodes')
    .select('item_id, source, confirmed')
    .eq('barcode_key', code.toUpperCase())
    .maybeSingle();
  assert.equal(kept.source, 'learned');
  assert.equal(kept.confirmed, true);

  await sb.from('stock_barcodes').delete().eq('barcode_key', code.toUpperCase());
  const gone = await sb.from('stock_barcodes').select('barcode_key').eq('barcode_key', code.toUpperCase());
  assert.equal((gone.data || []).length, 0, 'the code this run learned is gone');
});

// ---------------------------------------------------------------------------
// The result.
// ---------------------------------------------------------------------------

console.log('');
if (failures.length) {
  console.log('Failures:');
  failures.forEach((f) => console.log(`  ✗ ${f}`));
  console.log('');
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
