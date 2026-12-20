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
 * The one thing that is genuinely new here is the login sequence itself, and
 * it is short.
 */

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** The billing sign-in page. */
export const PETPOOJA_LOGIN_URL = 'https://billing.petpooja.com/';

/** The dashboard — the page a successful login lands on. */
export const PETPOOJA_DASHBOARD_URL = 'https://billing.petpooja.com/users/dashboard';

/** The Inventory module's closing-stock screen — the page the count is written to. */
export const PETPOOJA_CLOSING_STOCK_URL = 'https://inventory.petpooja.com/inventories/new_manual_stock/';

/** The billing module's own JSON API — the menu, with every short code on it. */
export const PETPOOJA_MENU_URL = 'https://new-menu-be.petpooja.com/api/v1/menu/items';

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
 * @param {{log?: (line: string) => void, headless?: boolean}} [options]
 * @returns {Promise<{browser: object, context: object, page: object, close: () => Promise<void>}>}
 */
export async function openPetpoojaSession({ log = () => {}, headless } = {}) {
  const { email, password } = petpoojaCredentials();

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
  const browser = await chromium.launch(launchOptions);
  const context = await openContext(browser);
  const page = await context.newPage();

  const close = async () => {
    try {
      await context.close();
    } catch {
      // Already gone.
    }
    try {
      await browser.close();
    } catch {
      // Already gone.
    }
  };

  try {
    await signIn(page, { email, password, log });
  } catch (error) {
    await close();
    throw error;
  }

  return { browser, context, page, close };
}

/**
 * Sign in to Petpooja.
 *
 * The form is two steps: the email first, and the password box only appears
 * once the email is accepted. A login that does not land on the dashboard has
 * not succeeded, however cheerful the form looked.
 *
 * @param {object} page
 * @param {{email: string, password: string, log?: (line: string) => void}} options
 */
export async function signIn(page, { email, password, log = () => {} }) {
  const EMAIL = '#UserEmail, input[name="data[User][email]"], input[placeholder*="Email"]';
  const PASS = '#UserPassword, input[name="data[User][password]"], input[type="password"]';

  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.goto(PETPOOJA_LOGIN_URL, { waitUntil: 'load', timeout: 60000 });
    await page.waitForTimeout(4000);

    const emailInput = page.locator(EMAIL).first();
    const emailReady = await emailInput
      .waitFor({ state: 'visible', timeout: 40000 })
      .then(() => true)
      .catch(() => false);
    if (!emailReady) {
      log(`  ⚠️ The login form did not appear (attempt ${attempt}/3).`);
      continue;
    }

    await emailInput.fill(email);
    await page
      .locator('button:has-text("Continue"), button[type="submit"], input[type="submit"]')
      .first()
      .click();

    const passInput = page.locator(PASS).first();
    const passReady = await passInput
      .waitFor({ state: 'visible', timeout: 30000 })
      .then(() => true)
      .catch(() => false);
    if (!passReady) {
      log(`  ⚠️ The password box never appeared (attempt ${attempt}/3).`);
      continue;
    }

    await passInput.fill(password);
    await page
      .locator('button:has-text("Sign in"), button:has-text("Login"), button[type="submit"], input[type="submit"]')
      .first()
      .click();

    await page.waitForNavigation({ timeout: 35000 }).catch(() => {});
    await page.waitForTimeout(6000);

    if (/dashboard/i.test(page.url())) {
      log('  ✓ Signed in to Petpooja.');
      return;
    }
    log(`  ⚠️ The login did not reach the dashboard (attempt ${attempt}/3).`);
  }

  throw new Error('Petpooja would not let the session in.');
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
