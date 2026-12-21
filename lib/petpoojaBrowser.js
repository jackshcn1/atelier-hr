/**
 * lib/petpoojaBrowser.js — a Petpooja session, opened for the stock count.
 *
 * ## Why this is its own file
 *
 * The nightly sync engine (`scripts/petpooja-sync.mjs`) has a login of its own,
 * and it is a good one — but it is **tied to that engine**: it hands its
 * session on to the next report group through the database, it replaces a
 * browser that died, and it watches the serverless host's memory. Pulling all
 * of that out into a shared module would put the payroll sync on the critical
 * path of a feature change, and the payroll sync is the one thing in this app
 * that must not break.
 *
 * So the stock count opens its **own** short session, and takes from the house
 * everything that is not entangled:
 *
 *   - `lib/serverlessBrowser.js` unpacks the browser on a host that has none,
 *     and `lib/browserTempDir.js` gives it one folder to live in;
 *   - the browser is opened the way Petpooja accepts — a Chrome user agent,
 *     `en-US`, and no images, fonts or media, which are the things that stop
 *     its pages painting in time on a slow CPU;
 *   - the Inventory module is reached the way Petpooja allows, by refreshing
 *     the single-sign-on cookie rather than by loading the billing dashboard.
 *
 * ## The login is the whole cost, so the login is budgeted
 *
 * **Measured on the serverless host, 20 December 2026:** the browser is ready
 * about **84 seconds** after the request starts (it is unpacked first, and the
 * unpack is the cost), the closing-stock write itself takes **11 seconds**, and
 * the login is everything in between. The first version of the write ran the
 * login with no limit at all — three attempts, each of which could wait a
 * minute for a page — and on the serverless host it was still logging in when
 * the function was killed at the 300-second mark. The count was saved, and
 * Petpooja was left exactly as it was, but the write did not happen.
 *
 * So the login here works the way the nightly pull's login works:
 *
 *   - **one time budget for every attempt**, and every wait is clamped to what
 *     is left of it, so the login can never eat the whole request;
 *   - **a dead browser is replaced**, not reloaded — a browser that has died
 *     will not come back by being asked again;
 *   - **a saved session is restored first**, so most of the time there is no
 *     login at all; and
 *   - **what the page said** is written down when the login fails, because
 *     "the login did not work" on its own tells nobody anything.
 */

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** The billing sign-in page. */
export const PETPOOJA_LOGIN_URL = 'https://billing.petpooja.com/';

/** The dashboard — the page a successful login lands on. */
export const PETPOOJA_DASHBOARD_URL = 'https://billing.petpooja.com/users/dashboard';

/** The page that ends a session. */
export const PETPOOJA_LOGOUT_URL = 'https://billing.petpooja.com/users/logout';

/** The Inventory module's closing-stock screen — the page the count is written to. */
export const PETPOOJA_CLOSING_STOCK_URL = 'https://inventory.petpooja.com/inventories/new_manual_stock/';

/** The billing module's own JSON API — the menu, with every short code on it. */
export const PETPOOJA_MENU_URL = 'https://new-menu-be.petpooja.com/api/v1/menu/items';

/**
 * The cookies a Petpooja session lives in.
 *
 * These three are the session. The rest of the cookies on the account are
 * settings, and they are not worth carrying about.
 */
export const SESSION_COOKIE_NAMES = ['user_id', 'user_key', 'PETPOOJA_CO'];

/**
 * How long the login may take, in total, across every attempt.
 *
 * The serverless function may run for 300 seconds. Unpacking the browser takes
 * about 84 of them and the closing-stock write takes about 11, so the login
 * gets what is left — with enough room for two attempts, because Petpooja's
 * login page is known to fail in ways a second attempt gets past.
 */
export const PETPOOJA_LOGIN_BUDGET_MS = 120000;

/**
 * How long the whole session may take — the browser, the login and all.
 *
 * **A job that is going to be killed should say so first.** The serverless
 * function is killed at 300 seconds and the answer is a bare `504` with
 * nothing in it, which tells the person waiting nothing. So the session keeps
 * its own deadline, and the route answers in words when there is no time
 * left.
 */
export const PETPOOJA_SESSION_BUDGET_MS = 240000;

/**
 * The credentials, from the environment, or from the local config file.
 *
 * **The local file is gitignored** and is absent on the serverless host, where
 * the environment carries everything. Nothing here is ever printed.
 *
 * @returns {{email: string, password: string}}
 */
export function petpoojaCredentials() {
  const email = process.env.PETPOOJA_EMAIL;
  const password = process.env.PETPOOJA_PASSWORD;
  if (email && password) return { email, password };

  const cfgPath = join(__dirname, '..', 'scripts', 'petpooja-config.json');
  if (existsSync(cfgPath)) {
    try {
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
      if (cfg.PETPOOJA_EMAIL && cfg.PETPOOJA_PASSWORD) {
        return { email: cfg.PETPOOJA_EMAIL, password: cfg.PETPOOJA_PASSWORD };
      }
    } catch {
      // Fall through to the honest failure below.
    }
  }

  throw new Error(
    'Petpooja credentials are not available. Set PETPOOJA_EMAIL and PETPOOJA_PASSWORD, ' +
      'or run scripts/setup-petpooja.mjs on this computer.',
  );
}

/**
 * Never wait longer than the time that is left.
 *
 * Every wait in the login is clamped through this, so no single wait can carry
 * the login past its budget.
 *
 * @param {number} wanted how long the wait would like to be
 * @param {number} remaining how long the budget has left, in milliseconds
 * @returns {number} the wait, in milliseconds
 */
export function clampToBudget(wanted, remaining) {
  const left = Number(remaining);
  if (!Number.isFinite(left) || left <= 0) return 0;
  return Math.max(0, Math.min(Number(wanted) || 0, left));
}

/**
 * The browser settings Petpooja answers to.
 *
 * **The user agent is the whole trick.** A default Playwright context is turned
 * away with `{"status":0,"message":"Automated browser requests are not allowed."}`,
 * because the browser says what it is. A Chrome user agent, an `en-US` locale
 * and no images, fonts or media is what gets the pages to open — and it is the
 * same arrangement the nightly sync uses, so the two cannot drift apart.
 *
 * @param {object} browser a Playwright browser
 * @returns {Promise<object>} the context
 */
async function openContext(browser) {
  const context = await browser.newContext({
    acceptDownloads: true,
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    viewport: { width: 1366, height: 768 },
    locale: 'en-US',
    extraHTTPHeaders: { 'Accept-Language': 'en-US,en;q=0.9' },
  });

  // The pages we drive are single-page apps. On a slow CPU the images, fonts
  // and trackers are what stop the app painting its form in time — the login
  // form then sits in the DOM but stays invisible. None of them are needed.
  await context.route('**/*', (route) => {
    const type = route.request().resourceType();
    if (type === 'image' || type === 'font' || type === 'media') return route.abort();
    return route.continue();
  });

  return context;
}

/**
 * Open a Petpooja session, signed in, with the Inventory module reachable.
 *
 * **A saved session is restored before any login is attempted.** Petpooja keeps
 * a session alive on its side long after the browser that made it is gone, and
 * it turns away a login from an address it does not recognise as the one
 * holding that session — so a session that is worth having is worth restoring.
 *
 * @param {{log?: (line: string) => void, headless?: boolean, sessionCookies?: Array<object>|null}} [options]
 * @returns {Promise<{browser: object, context: object, page: object, cookies: Array<object>, close: () => Promise<void>}>}
 */
export async function openPetpoojaSession({ log = () => {}, headless, sessionCookies = null } = {}) {
  const { email, password } = petpoojaCredentials();
  const startedAt = Date.now();

  // On the serverless host the browser has to be unpacked first, and the
  // unpack has to happen before the browser package is used to start it.
  const serverless = Boolean(process.env.VERCEL) || Boolean(process.env.PETPOOJA_CHROMIUM_EXECUTABLE_PATH);
  if (serverless) {
    const { prepareServerlessBrowser } = await import('./serverlessBrowser.js');
    await prepareServerlessBrowser({ log });
  } else {
    const { useBrowserTempDir } = await import('./browserTempDir.js');
    useBrowserTempDir();
  }

  const { chromium } = await import('playwright-core');

  const isHeadless = headless ?? String(process.env.PETPOOJA_HEADLESS ?? 'false').toLowerCase() === 'true';
  const launchOptions = {
    headless: isHeadless,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-blink-features=AutomationControlled',
    ],
  };
  // A visible Chrome is less likely to be challenged than a headless one, so
  // the local run uses the installed browser and the serverless run uses the
  // one that was unpacked for it.
  if (!isHeadless && !process.env.PETPOOJA_CHROMIUM_EXECUTABLE_PATH) {
    launchOptions.channel = 'chrome';
  }
  if (process.env.PETPOOJA_CHROMIUM_EXECUTABLE_PATH) {
    launchOptions.executablePath = process.env.PETPOOJA_CHROMIUM_EXECUTABLE_PATH;
    launchOptions.channel = undefined;
    if (process.env.PETPOOJA_CHROMIUM_ARGS) {
      launchOptions.args = JSON.parse(process.env.PETPOOJA_CHROMIUM_ARGS);
    }
  }

  log(`🌐 Opening Petpooja (headless=${isHeadless})...`);

  let browser = null;
  let context = null;
  let page = null;

  const startBrowser = async () => {
    browser = await chromium.launch(launchOptions);
    context = await openContext(browser);
    page = await context.newPage();
  };

  const closeBrowser = async () => {
    try {
      if (context) await context.close();
    } catch {
      // Already gone.
    }
    try {
      if (browser) await browser.close();
    } catch {
      // Already gone.
    }
    browser = null;
    context = null;
    page = null;
  };

  const close = async () => {
    await closeBrowser();
  };

  try {
    await startBrowser();
    log('  🖥️ The browser is up.');

    // **The session first.** A request, not a page: the dashboard is a heavy
    // single-page app, and rendering it in the bundled Chromium is the most
    // common thing that kills the browser on the serverless host. A request
    // carries the same cookies and answers the same question — is this session
    // still logged in? — without drawing anything.
    const restored = await restoreSession(context, sessionCookies, { log });
    if (!restored) {
      await signIn(page, {
        email,
        password,
        log,
        budgetMs: PETPOOJA_LOGIN_BUDGET_MS,
        // A browser that died is replaced, not reloaded.
        revive: async () => {
          await closeBrowser();
          await new Promise((resolve) => setTimeout(resolve, 3000));
          await startBrowser();
          log('  🖥️ A fresh browser is up.');
        },
        // **Petpooja turns a login away while another session is alive**, and
        // it will not accept a login from an address it does not recognise as
        // the one holding that session. The session this run was given may be
        // exactly that session — so it is released, and the login starts on a
        // free account.
        releaseSession: async () => {
          log('  ℹ️ Releasing the session this run was given, then logging in again...');
          await page.goto(PETPOOJA_LOGOUT_URL, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
          await page.waitForTimeout(3000);
        },
      });
    }

    // The live session, so the next run can start without a login.
    const cookies = await liveSessionCookies(context);

    return { browser, context, page, cookies, close, deadline: startedAt + PETPOOJA_SESSION_BUDGET_MS };
  } catch (error) {
    await close();
    throw error;
  }
}

/**
 * The session's own cookies, as they are now.
 *
 * @param {object} context a Playwright context
 * @returns {Promise<Array<object>>}
 */
export async function liveSessionCookies(context) {
  try {
    const all = await context.cookies();
    return (all || []).filter((c) => SESSION_COOKIE_NAMES.includes(c.name));
  } catch {
    // Nothing to remember — the next run will have to log in again.
    return [];
  }
}

/**
 * Restore a Petpooja session that is still alive.
 *
 * @param {object} context a Playwright context
 * @param {Array<object>} cookies the saved cookies
 * @param {{log?: (line: string) => void}} [options]
 * @returns {Promise<boolean>} true when the session was restored
 */
export async function restoreSession(context, cookies, { log = () => {} } = {}) {
  if (!Array.isArray(cookies) || cookies.length === 0) return false;

  const usable = cookies.filter(
    (c) => c && SESSION_COOKIE_NAMES.includes(c.name) && c.value && c.domain,
  );
  if (usable.length === 0) return false;

  try {
    await context.addCookies(
      usable.map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path || '/',
        httpOnly: !!c.httpOnly,
        secure: !!c.secure,
        sameSite: c.sameSite || 'Lax',
        ...(c.expires && c.expires > 0 ? { expires: Math.floor(c.expires) } : {}),
      })),
    );

    const response = await context.request.get(PETPOOJA_DASHBOARD_URL, {
      timeout: 25000,
      maxRedirects: 5,
    });
    const landedOn = response.url();
    const body = await response.text().catch(() => '');

    // The dashboard is the proof. A refused or expired session answers with
    // the login form instead — either by being sent to the login page, or by
    // serving the form where the dashboard should be.
    const showsLoginForm = /data\[User\]\[password\]|UserPassword/i.test(body);
    if (!/dashboard/i.test(landedOn) || showsLoginForm) {
      log(`  ℹ️ The saved session was refused (landed on ${landedOn}) — logging in instead.`);
      return false;
    }
    if (!response.ok()) {
      log(`  ℹ️ The session check answered HTTP ${response.status()} — logging in instead.`);
      return false;
    }

    log(`  🔑 Restored the Petpooja session — no login needed (HTTP ${response.status()}).`);
    return true;
  } catch (error) {
    log(`  ℹ️ Could not restore the session (${error?.message || error}) — logging in instead.`);
    return false;
  }
}

/**
 * Sign in to Petpooja.
 *
 * The form is two steps: the email first, and the password box only appears
 * once the email is accepted. A login that does not land on the dashboard has
 * not succeeded, however cheerful the form looked.
 *
 * **Every attempt shares one time budget**, and every wait is clamped to what
 * is left of it. Without that, a login page that never paints costs the whole
 * request — which on the serverless host is the whole function.
 *
 * @param {object} page
 * @param {{email: string, password: string, log?: (line: string) => void, budgetMs?: number, revive?: (() => Promise<void>)|null}} options
 */
export async function signIn(
  page,
  {
    email,
    password,
    log = () => {},
    budgetMs = PETPOOJA_LOGIN_BUDGET_MS,
    revive = null,
    releaseSession = null,
  },
) {
  const EMAIL = '#UserEmail, input[name="data[User][email]"], input[placeholder*="Email"]';
  const PASS = '#UserPassword, input[name="data[User][password]"], input[type="password"]';

  const deadline = Date.now() + budgetMs;
  const left = () => Math.max(0, deadline - Date.now());

  for (let attempt = 1; attempt <= 5; attempt++) {
    if (left() <= 5000) break;

    // A browser that died is replaced, not reloaded.
    let dead = false;
    try {
      await page
        .goto(PETPOOJA_LOGIN_URL, { waitUntil: 'load', timeout: clampToBudget(45000, left()) })
        .catch((error) => {
          if (/closed|Target closed/i.test(error?.message || '')) dead = true;
        });
    } catch (error) {
      if (/closed|Target closed/i.test(error?.message || '')) dead = true;
    }
    if (dead) {
      log(`  ⚠️ The browser died before the login (attempt ${attempt}/5).`);
      if (!revive) break;
      await revive();
      continue;
    }

    await page.waitForTimeout(Math.min(4000, left()));

    const emailInput = page.locator(EMAIL).first();
    const emailReady = await emailInput
      .waitFor({ state: 'visible', timeout: clampToBudget(40000, left()) })
      .then(() => true)
      .catch(() => false);
    if (!emailReady) {
      log(`  ⚠️ The login form did not appear (attempt ${attempt}/5).`);
      continue;
    }

    await emailInput.fill(email);
    await page
      .locator('button:has-text("Continue"), button[type="submit"], input[type="submit"]')
      .first()
      .click();

    const passInput = page.locator(PASS).first();
    const passReady = await passInput
      .waitFor({ state: 'visible', timeout: clampToBudget(30000, left()) })
      .then(() => true)
      .catch(() => false);
    if (!passReady) {
      log(`  ⚠️ The password box never appeared (attempt ${attempt}/5).`);
      // The email step was accepted and the password box did not come — that
      // is what Petpooja does when it turns a login away because another
      // session is alive. On the first attempt, the session this run was given
      // may be exactly that session: release it, and log in again.
      if (attempt === 1 && releaseSession) {
        await releaseSession();
      }
      continue;
    }

    await passInput.fill(password);
    await page
      .locator('button:has-text("Sign in"), button:has-text("Login"), button[type="submit"], input[type="submit"]')
      .first()
      .click();

    await page.waitForNavigation({ timeout: clampToBudget(35000, left()) }).catch(() => {});
    await page.waitForTimeout(Math.min(6000, left()));

    if (/dashboard/i.test(page.url())) {
      log('  ✓ Signed in to Petpooja.');
      return;
    }
    log(`  ⚠️ The login did not reach the dashboard (attempt ${attempt}/5).`);
  }

  throw new Error(
    'Petpooja would not let the session in within ' +
      `${Math.round(budgetMs / 1000)} seconds, so nothing was written.`,
  );
}

/**
 * Make the Inventory module reachable.
 *
 * **The hand-off is a cookie, not a page.** The Inventory module lives behind
 * a single sign-on from the billing dashboard, and the request that refreshes
 * that cookie is enough — loading the dashboard itself is the heaviest thing a
 * run does, and on the serverless host it is what kills the browser.
 *
 * @param {object} context the Playwright context
 */
export async function openInventoryModule(context) {
  const response = await context.request.get(PETPOOJA_DASHBOARD_URL, {
    timeout: 25000,
    maxRedirects: 5,
  });
  if (!/dashboard/i.test(response.url())) {
    throw new Error(
      `The Petpooja hand-off to the Inventory module did not reach the dashboard (landed on ${response.url()}).`,
    );
  }
  if (!response.ok()) {
    throw new Error(`The Petpooja hand-off to the Inventory module answered HTTP ${response.status()}.`);
  }
}
