/*
 * tests/browser-helpers.mjs
 *
 * The one thing the browser checks need to tell apart:
 *
 * **The page is broken, or the local server is.**
 *
 * A page of ours is drawn by the server and then made alive by a script the
 * server sends. If that script is missing, the page still looks right — the
 * heading, the wording, the loading line are all there — but nothing on it
 * ever happens. It waits for ever.
 *
 * That is what a stale build folder looks like. Two `next dev` servers on one
 * project write over each other's `.next`, and the chunk for a page is left
 * off disk while the server still asks the browser for it. The page then
 * 404s its own script, and every check that opens it fails at once — and
 * says so in a way that points at the page rather than at the server.
 *
 * So the checks watch for it, and say the plain thing:
 *
 * > the local server answered 404 for app/quotes/page.js — its build folder
 * > is stale. Restart the dev server (and remove `.next`) before running the
 * > checks.
 *
 * The production site cannot be in this state — its build is made whole
 * before it is served — so this is a local-server fault, never a fault in the
 * page.
 */

/**
 * Watch a page for the server failing to send one of its own scripts.
 *
 * @param {import('playwright').Page} page
 * @returns {() => string} a note describing the fault, or '' when there is none
 */
export function watchForStaleScripts(page) {
  const missing = new Set();
  let said = false;

  page.on('response', (res) => {
    if (res.status() === 404 && res.url().includes('/_next/static/chunks/')) {
      missing.add(res.url().split('/_next/static/chunks/')[1]);
    }
  });

  return () => {
    // **Said once.** A stale server fails every check that opens a page, and
    // the same note twenty times over is a wall of noise. The first failure
    // carries it, and that is where a reader looks first.
    if (!missing.size || said) return '';
    said = true;
    const names = [...missing].slice(0, 3).join(', ');
    return (
      `the local server answered 404 for ${names} — its build folder is stale. ` +
      'Restart the dev server (and remove .next) before running the checks. ' +
      'This is the local server, not the page.'
    );
  };
}
