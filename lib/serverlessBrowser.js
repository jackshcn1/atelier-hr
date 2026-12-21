/**
 * lib/serverlessBrowser.js — the browser, unpacked and ready, on a host that
 * has no browser of its own.
 *
 * ## Why this file exists
 *
 * Petpooja answers with a page, not with a file. So the pull needs a real
 * browser, and on a serverless host there is none: the browser has to be
 * **unpacked** before it can be started, its shared libraries have to be
 * found, its fonts have to be configured, and its core dumps have to be
 * switched off — a dying browser writes a dump the size of its own memory,
 * and the disk is small.
 *
 * All of that was written for the Vercel route, and it is the arrangement the
 * route uses. It lives here, in one place, so that the route and the engine
 * cannot drift apart.
 *
 * ## The order matters
 *
 * The temporary folder has to be decided **before the browser package is
 * loaded**, because the package records the folder in its own environment
 * when it loads. `lib/browserTempDir.js` sets it as that file is loaded, and
 * this file sets it again before the browser is unpacked — whichever
 * happened first, the browser finds its libraries and its fonts.
 */

import { writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// **The order of these two imports is not cosmetic.**
//
// The browser package reads the system's temporary folder **when it is
// loaded** — it works out where its shared libraries will be unpacked from
// that moment, and it will not look anywhere else. So the folder has to be
// decided before the package is loaded, and `lib/browserTempDir.js` is what
// decides it. Putting it first in this list is what makes it happen first.
import { RUN_TMP_DIR, useBrowserTempDir, writeFontConfig } from './browserTempDir.js';

import chromium from '@sparticuz/chromium';

/**
 * The arguments a browser is started with on the serverless host.
 *
 * The @sparticuz/chromium default is `--single-process` + `--no-zygote`: the
 * browser, the GPU and the renderer all run in ONE process. **Removing
 * `--single-process` is not an option** — this is a headless *shell* build,
 * and without it the renderer cannot start at all ("browserContext.newPage:
 * Target crashed"). The two have to go together.
 *
 * The disk cache is the biggest thing a browser leaves behind. The bundled
 * default is 32MB and the serverless host gives the whole temporary folder
 * 512MB, so a few runs' worth of profiles fill the disk — and then the browser
 * cannot even start. Two megabytes is plenty for a report.
 *
 * **This belongs with the browser.** The arguments are how a browser is
 * started on a host that has none, and every route that opens a Petpooja
 * session needs them. The stock count's write was killed at the 300-second
 * mark on 21 December 2026 because its browser was started with four
 * arguments instead of these: the renderer never came up, and the run sat
 * there in silence until the function was killed.
 *
 * @param {string[]} baseArgs the browser package's own arguments
 * @returns {string[]} the arguments to start the browser with
 */
export function serverlessChromiumArgs(baseArgs = []) {
  const args = [...baseArgs];

  // The serverless container has a tiny /dev/shm, and Chromium is unhappy when
  // it runs out.
  if (!args.includes('--disable-dev-shm-usage')) args.push('--disable-dev-shm-usage');

  const cacheArg = args.findIndex((a) => a.startsWith('--disk-cache-size='));
  const smallCache = '--disk-cache-size=2097152';
  if (cacheArg !== -1) args[cacheArg] = smallCache;
  else args.push(smallCache);

  if (!args.includes('--disable-gpu')) args.push('--disable-gpu');
  if (!args.includes('--disable-blink-features=AutomationControlled')) {
    args.push('--disable-blink-features=AutomationControlled');
  }

  return args;
}

/**
 * Unpack the browser and tell the sync engine where it is.
 *
 * The engine starts the browser itself, through `playwright-core`, and reads
 * `PETPOOJA_CHROMIUM_EXECUTABLE_PATH` to find the binary. So all this has
 * to do is put the browser where the engine can reach it.
 *
 * @param {{legacyTmp?: boolean, log?: (line: string) => void}} [options]
 *   `legacyTmp` leaves the browser in the system's own folder instead of one
 *   of its own. That is the arrangement that worked before the browser was
 *   given a folder of its own, so it is the yardstick the new one is
 *   measured against.
 * @returns {Promise<string>} the path the browser will be started from
 */
export async function prepareServerlessBrowser({ legacyTmp = false, log = () => {} } = {}) {
  if (legacyTmp) {
    // The arrangement that worked before the browser was given a folder of
    // its own: the browser, its libraries and its fonts all in /tmp.
    process.env.TMPDIR = '/tmp';
    process.env.HOME = '/tmp';
    process.env.FONTCONFIG_PATH = '/tmp/fonts';
    process.env.LD_LIBRARY_PATH = '/tmp/al2023/lib';
    log('🧪 Legacy temporary folder — the browser stays in /tmp.');
  } else {
    useBrowserTempDir();
  }

  // The software graphics stack (SwiftShader) is not needed to fill in a
  // login form or read a report, and on a single serverless CPU it is
  // expensive enough to stop the page from ever painting. Turning it off
  // also skips unpacking it.
  chromium.setGraphicsMode = false;

  // **The arguments the browser is started with.**
  //
  // An argument that is already set is left alone, because the nightly route
  // has its own list (it can be asked to run the browser without the single
  // process, to measure it).
  if (!process.env.PETPOOJA_CHROMIUM_ARGS) {
    process.env.PETPOOJA_CHROMIUM_ARGS = JSON.stringify(serverlessChromiumArgs(chromium.args));
  }

  const browserBinary = await chromium.executablePath();

  // The fonts have just been unpacked, so the font configuration is written
  // now — the one that came with them points at `/tmp/fonts`, which is not
  // where they are, and a browser with no fonts stops dead.
  writeFontConfig();

  // Chromium writes a core dump when it dies, and on a serverless host that
  // dump is about 900MB on a 512MB disk. One crash fills the disk, and then
  // every browser after it fails for the wrong reason — it looks like the
  // browser cannot start, when in fact there is simply no room left.
  //
  // The dump is switched off by starting the browser through a one-line
  // wrapper that sets the core limit to zero. The wrapper replaces itself
  // with the browser, so the browser keeps its own process id.
  let browserPath = browserBinary;
  try {
    const launcher = join(RUN_TMP_DIR, 'chromium-no-core');
    // The browser's own path is written into the script: `exec "$@"` would
    // read the browser's first flag as an option of `exec` and refuse.
    writeFileSync(
      launcher,
      `#!/bin/sh\nulimit -c 0\nexec ${JSON.stringify(browserBinary)} "$@"\n`,
      { mode: 0o755 },
    );
    browserPath = launcher;
  } catch {
    // No permission or no shell — the browser is started as it is.
  }

  // The browser's shared libraries are unpacked **only** when the package
  // decides it is running on Amazon Linux 2023 — which is what the container
  // is, and what the image says it is. That is checked here rather than
  // assumed: a browser without its libraries does not start at all, and it
  // says nothing about why.
  const library = join(RUN_TMP_DIR, 'al2023', 'lib', 'libnspr4.so');
  if (!existsSync(library)) {
    console.warn(
      `⚠️ The browser's shared libraries are not in place (${library} is missing). ` +
        'The browser may fail to start.',
    );
  }

  process.env.PETPOOJA_CHROMIUM_EXECUTABLE_PATH = browserPath;
  return browserPath;
}
