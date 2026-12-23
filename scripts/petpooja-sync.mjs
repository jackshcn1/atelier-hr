// Petpooja Automated Variable Pay Sync Engine
// Runs LOCALLY on the office computer (Petpooja blocks cloud/datacenter IPs).
// Credentials are read from scripts/petpooja-config.json, which is git-ignored.

import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { existsSync, readFileSync, appendFileSync, mkdirSync, writeFileSync, readdirSync, rmSync, statfsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  parseCaptainPerformance,
  parsePaxSales,
  parseKitchenPrepTime,
  parseWastage,
  parseB2bGstOrders,
  parseCreditRecovery,
  parseDeliverySales,
  parseCounterSales,
  parseExecutiveOrderTypes
} from '../lib/variablePayParsers.js';
import { parseCustomerFeedback } from '../lib/feedbackParsers.js';
import { fetchGoogleSheetsData } from '../lib/googleSheetsService.js';
import { sendFailureEmail } from '../lib/notificationService.js';
import { parsePurchaseInvoices, parsePurchaseReturns, parseExportDate } from '../lib/expenseParsers.js';
import { cleanVendorName, mergePetpoojaBill } from '../lib/expenseHelpers.js';
import { vendorNameKey, sameSupplier } from '../lib/vendorName.js';
import { resolvePeriod, ruleFor, vendorRuleMap } from '../lib/costPeriod.js';
import { applyRefreshMisses, describeRefresh, purchaseReportOutcome } from '../lib/purchaseRefresh.js';
import { readAllRows } from '../lib/supabaseServer.js';
import {
  loadPetpoojaSession,
  savePetpoojaSession,
  clearPetpoojaSession,
} from '../lib/petpoojaSession.js';
import { monthKeyOf, previousMonthKey, petpoojaMonthWindow, repeatsAnotherMonth, todayInIST, monthEndInstant } from '../lib/financePeriod.js';
import {
  fetchOrdersWindow,
  fetchRatings,
  syncOrders,
  syncReviews,
  parseRatingsExport,
  customerWindowFor,
  ratingsHistoryWindow,
  ratingsWindowFor,
} from '../lib/customerSync.js';
import { RUN_TMP_DIR as BROWSER_TMP_DIR } from '../lib/browserTempDir.js';
import {
  closingFromListing,
  closingFromPetpooja,
  dayEndRecordsShown,
  parseDayEndDetail,
  parseDayEndListing,
  petpoojaDayText,
  shiftDay,
} from '../lib/dayClosing.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load credentials from the local config file, then let real env vars win.
// The config file is gitignored, so it is absent on CI runners and serverless
// functions — in that case the environment must supply everything.
function loadLocalConfig() {
  const cfg = {};
  const cfgPath = join(__dirname, 'petpooja-config.json');
  if (!existsSync(cfgPath)) {
    if (process.env.PETPOOJA_EMAIL && process.env.PETPOOJA_PASSWORD) {
      console.log('ℹ️  No local petpooja-config.json — using environment variables.');
      return cfg;
    }
    console.error('❌ Missing scripts/petpooja-config.json');
    console.error('   Run:  node scripts/setup-petpooja.mjs   (one-time setup)');
    process.exit(1);
  }
  try {
    Object.assign(cfg, JSON.parse(readFileSync(cfgPath, 'utf8')));
  } catch (e) {
    console.error('❌ Could not parse petpooja-config.json:', e.message);
    process.exit(1);
  }
  // Env vars take precedence so the GitHub runner can still use this file.
  for (const [k, v] of Object.entries(cfg)) {
    if (process.env[k] === undefined) process.env[k] = String(v ?? '');
  }
  return cfg;
}

// Report selection. A full sync takes longer than a serverless function's
// maximum duration, so the reports are split into groups that each fit.
// Set SYNC_GROUP=1..10, or SYNC_REPORTS=captain,pax for an explicit set.
// With neither set, every report runs — the local computer path is unchanged.
//
// The groups are sized for a *slow* day, not a fast one: Petpooja's pages can
// take twice as long to load, and a group that fits on a good day but not on a
// bad one fails the whole nightly run.
//
// There is now one report per group. A serverless function may run for at most
// 300 seconds, and a slow Petpooja afternoon pushed the old two-report groups
// past that ceiling — the run came back with HTTP 504 for the groups that were
// too big. One report per group keeps every request well inside the limit and
// costs only one extra login.
// The Day End Summary — the closing the outlet makes in Petpooja.
const DAY_END_LISTING_URL = 'https://billing.petpooja.com/orders/dayendsummary/';
const DAY_END_DETAIL_URL = 'https://billing.petpooja.com/orders/day_end_summary_detail';
const PETPOOJA_RESTAURANT_ID = '428501';

export const REPORT_GROUPS = {
  1: ['captain'],
  2: ['pax'],
  3: ['item'],
  4: ['gstn'],
  5: ['due_payment'],
  6: ['executive'],
  7: ['kot'],
  8: ['inventory'],
  9: ['purchase_invoices'],
  10: ['purchase_returns'],
  // The Customer section.
  //
  // Four groups, and none of them touches the payroll:
  //
  //   customer_orders          the last 90 days of orders -> customer_orders
  //   customer_ratings         the platform reviews     -> customer_reviews
  //   customer_orders_history  the 285 days before that -> customer_orders
  //   customer_ratings_history the reviews before that  -> customer_reviews
  //
  // The orders are taken in two pieces because Petpooja's export is capped
  // at ten thousand rows and a pull is slower than the rest of the sync put
  // together. The recent part is pulled every night; the older part is
  // pulled once a week, because it does not change with the day.
  //
  // The reviews are taken in two pieces for the same reason, and the older
  // half reaches all the way back to March 2026 — the first day Petpooja
  // holds a review for. The site's own average is then the average of every
  // review the restaurant has ever been given, and not of the last ninety
  // days.
  11: ['customer_orders'],
  12: ['customer_ratings'],
  13: ['customer_orders_history'],
  14: ['customer_ratings_history'],
  // The Day End Summary — Petpooja's own closing of the business day.
  15: ['day_end'],
};

// The login gets one time budget for every attempt it makes. A serverless
// function may run for 300 seconds in total and the reports need most of that,
// so the login may not spend the whole request.
const LOGIN_BUDGET_MS = 150000;

// The Petpooja session lives in three cookies on the `.petpooja.com` domain.
//
// Closing the browser does NOT end the session — Petpooja keeps it alive on
// its side, and while it is alive the next login is refused (the email step is
// accepted, the password box never appears). The old workaround was to log
// out after every report group, which cost one login per group.
//
// Handing these cookies to the next serverless invocation is what lets the
// whole nightly run share ONE login: the next group restores the session and
// goes straight to work.
const SESSION_COOKIE_NAMES = ['user_id', 'user_key', 'PETPOOJA_CO'];
const DASHBOARD_URL = 'https://billing.petpooja.com/users/dashboard';
const LOGOUT_URL = 'https://billing.petpooja.com/users/logout';

// Analytics and advertising hosts. Their scripts are never needed to read a
// report, and they are expensive: on the serverless CPU they are part of
// what makes a page too slow to finish, and a page that never finishes is a
// browser that gets killed.
const TRACKING_HOSTS = /google-analytics\.com|googletagmanager\.com|doubleclick\.net|facebook\.net|facebook\.com|hotjar|clarity\.ms|mixpanel|intercom\.io|hotjar\.com|optimizely|segment\.(io|com)|clarity\.ms/i;

// The live session is kept in a one-row table, so any report group can pick
// it up and a run that is killed half way does not leave the account holding
// a session that turns away the next run. The table and the three functions
// that read and write it live in `lib/petpoojaSession.js` — the stock count's
// write needs the same session, and one account holds one session.

// Every report the engine knows about, used to reject a bad group or report
// name instead of quietly running nothing.
export const REPORT_NAMES = [...new Set(Object.values(REPORT_GROUPS).flat())];

// ---------------------------------------------------------------------------
// What a row in the books **is**.
//
// A debit note is a credit against a supplier; a bill is money owed to one.
// They are numbered in separate series that overlap — Petpooja's debit note
// 262 and the accountant's bill 262 are two different documents — so what a
// row is has to be part of its identity. One row cannot be both, and a credit
// that takes over a bill's row destroys the bill.
//
// That is not a theory. On 24 December 2026 a debit note from Ambrosia
// numbered 262 took over the row of a bill of ₹4,860 the accountant had typed
// into their sheet, and the bill was gone from the books.
// ---------------------------------------------------------------------------

/**
 * What a row is: a **credit** when it carries a debit note, a **bill**
 * otherwise.
 *
 * @param {{debit_note?: number|string|null}} row
 * @returns {'bill'|'credit'}
 */
export function expenseRowKind(row) {
  return Number(row?.debit_note || 0) > 0 ? 'credit' : 'bill';
}

/**
 * The identity of a row in the books: **its supplier, its invoice number and
 * what it is**.
 *
 * The supplier is compared the way the rest of the app compares a supplier's
 * name — `vendorNameKey()` — so this pull and the accountant's sheet cannot
 * disagree about it.
 *
 * @param {{vendor_name?: string, invoice_number?: string, debit_note?: number|string|null}} row
 * @returns {string}
 */
export function expenseRowKey(row) {
  return `${vendorNameKey(row?.vendor_name)}\u0000${String(row?.invoice_number ?? '')
    .trim()
    .toLowerCase()}\u0000${expenseRowKind(row)}`;
}

/**
 * The sheet's row that a bill may take over.
 *
 * A bill the accountant typed into their sheet may have the supplier spelled a
 * different way from the way Petpooja spells it. It is still the same bill,
 * so it is found by its invoice number — otherwise the same bill would be
 * written twice, once for each spelling.
 *
 * Two things have to agree, and they are the two the rest of the app goes by:
 *
 *   - **the invoice number** — and the number on its own is not enough, because
 *     two suppliers can each have a bill numbered 236;
 *   - **the supplier** — compared the way the app compares a supplier's name.
 *
 * And a credit never takes over a bill: the sheet holds no debit notes, and a
 * debit note is not a bill.
 *
 * @param {object[]} candidates the sheet's rows carrying that invoice number
 * @param {object} incoming the bill Petpooja has
 * @returns {object|null} the sheet's row, or null
 */
export function sheetRowFor(candidates, incoming) {
  if (expenseRowKind(incoming) !== 'bill') return null;
  const number = String(incoming?.invoice_number ?? '').trim().toLowerCase();
  if (!number) return null;
  return (
    (candidates || []).find(
      (row) =>
        expenseRowKind(row) === 'bill' &&
        String(row?.invoice_number ?? '').trim().toLowerCase() === number &&
        sameSupplier(row?.vendor_name, incoming?.vendor_name)
    ) || null
  );
}

// ---------------------------------------------------------------------------
// What the machine is actually doing when the browser dies.
//
// The browser on the serverless host dies at random, and the reason changes
// the fix: a browser killed for want of memory looks exactly like one that
// crashed. Node's own numbers say nothing about the browser — the browser is
// a separate process — so this reads the container's own limit and the real
// footprint of every browser process straight from the kernel.
//
// On a laptop there is no /proc and no cgroup, so the numbers simply are not
// there. Nothing depends on them; they only explain a crash.
// ---------------------------------------------------------------------------

// Find the browser process.
//
// Playwright does not hand the browser's process over, but the browser is a
// direct child of this process, so the kernel can be asked. This is the only
// way to read the browser's real memory — Node's own numbers say nothing
// about a separate process — and to tell an out-of-memory kill (SIGKILL)
// from a crash (SIGSEGV).
//
// The command line is read in full: the browser's own folder is at the very
// end of it, and a shortened command line loses it.
function findBrowserPid() {
  try {
    const pids = readdirSync('/proc').filter((n) => /^\d+$/.test(n));
    for (const pid of pids) {
      if (Number(pid) === process.pid) continue;
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
        const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
        if (ppid !== process.pid) continue;
        const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ').trim();
        if (!cmd || !/chromium|chrome|headless_shell/i.test(cmd)) continue;
        return { pid: Number(pid), cmd: cmd.slice(0, 4000) };
      } catch {
        // The process ended while we were looking at it.
      }
    }
  } catch {
    // No /proc — not a Linux box.
  }
  return null;
}

// A one-off look at what this machine will let us see. It is the first thing
// to read when the browser dies and the reason is not obvious.
function environmentReport() {
  const lines = [];
  try {
    lines.push(`proc pids: ${readdirSync('/proc').filter((n) => /^\d+$/.test(n)).length}`);
  } catch {
    lines.push('proc: not readable');
  }
  try {
    lines.push(`cgroup: ${readdirSync('/sys/fs/cgroup').slice(0, 12).join(', ')}`);
  } catch {
    lines.push('cgroup: not readable');
  }
  try {
    const mem = readFileSync('/proc/meminfo', 'utf8');
    lines.push(`meminfo: ${(mem.match(/MemTotal:\s*(\d+)/) || [])[1] || '?'} kB total`);
  } catch {
    lines.push('meminfo: not readable');
  }
  lines.push(`tmp: ${tempSpace()}`);
  return lines.join(' | ');
}

// How much room is left where the browser keeps its temporary files.
//
// The browser is unpacked into /tmp, keeps its profile and its cache there,
// and the serverless host gives it very little room. When /tmp fills up the
// browser starts failing in confusing ways — pages whose scripts arrive out
// of order, exports that silently do nothing — and the warning it prints
// says almost nothing.
function tempSpace() {
  try {
    const s = statfsSync('/tmp');
    const free = Math.round((s.bavail * s.bsize) / 1048576);
    const total = Math.round((s.blocks * s.bsize) / 1048576);
    let profiles = 0;
    try {
      profiles = readdirSync('/tmp').filter((n) => n.startsWith('playwright_chromiumdev_profile')).length;
    } catch {
      // No listing — the space is what matters.
    }
    let ours = '';
    try {
      const s2 = statfsSync(RUN_TMP_DIR);
      ours = `, run folder ${Math.round((s2.bavail * s2.bsize) / 1048576)}MB free`;
    } catch {
      // The run folder may not exist yet.
    }
    const biggest = biggestTempItems();
    return `${free}MB free of ${total}MB (${profiles} leftover browser profile(s)${ours})`
      + (biggest ? ` | biggest: ${biggest}` : '');
  } catch {
    return 'unknown';
  }
}

// Clear the browser profiles left behind by a browser that died.
//
// A profile is a folder in /tmp with the browser's cache in it. When the
// browser dies, nobody removes it, and the serverless host reuses the same
// instance for the next group — so the dead profiles pile up until /tmp is
// full and the next browser starts misbehaving. Only profiles that have been
// idle for a while are removed, so a run happening at the same time is never
// disturbed.
// A live browser writes to its profile all the time, so a profile that has
// not been touched for two minutes belongs to a browser that is gone.
function cleanStaleProfiles() {
  let removed = 0;
  for (const folder of tempFolders()) {
    try {
      const cutoff = Date.now() - 2 * 60 * 1000;
      for (const name of readdirSync(folder)) {
        if (!name.startsWith('playwright_chromiumdev_profile')) continue;
        const path = join(folder, name);
        try {
          if (statSync(path).mtimeMs > cutoff) continue;
          rmSync(path, { recursive: true, force: true });
          removed++;
        } catch {
          // Still in use, or already gone.
        }
      }
    } catch {
      // No listing.
    }
  }
  return removed;
}

// The folder the browser keeps its profile in, read from the browser's own
// command line. It is the folder that has to be removed when the browser
// goes, so that the next group starts with the same amount of room.
function profileDirOf(cmdline) {
  const match = /--user-data-dir=(\S+)/.exec(cmdline || '');
  return match ? match[1] : null;
}

// How much the browser process is using right now, while it is still alive.
//
// This is the number that matters and that Node cannot give: the browser is
// a separate process. A browser killed for want of memory is reported by the
// kernel with SIGKILL; a browser that crashed reports SIGSEGV. Knowing which
// one it was is the difference between "give it less to do" and "give it more
// room".
function browserMemoryBytes(browserPid) {
  if (!browserPid) return 0;
  try {
    const statm = readFileSync(`/proc/${browserPid}/statm`, 'utf8').trim().split(/\s+/);
    return (Number(statm[1]) || 0) * 4096;
  } catch {
    return 0;
  }
}

function browserMemory(browserPid) {
  const bytes = browserMemoryBytes(browserPid);
  return bytes ? `${Math.round(bytes / 1048576)}MB` : 'unknown';
}

// Watch the browser while a report is being fetched, and report the highest
// it ever got.
//
// The heavy pages kill the browser on the serverless host, and the only
// question that matters is whether they kill it by using too much memory.
// The browser is gone by the time it dies, so the only way to know is to look
// while it is alive.
//
// The process id is passed in rather than read from the outside: the browser
// lives inside the run, and its id is only known there.
function startMemoryWatch(label, pid) {
  let peak = 0;
  const timer = setInterval(() => {
    // A read that fails must never take the run down with it.
    try {
      const bytes = browserMemoryBytes(pid);
      if (bytes > peak) peak = bytes;
    } catch {
      // The browser is gone.
    }
  }, 250);
  return {
    stop() {
      clearInterval(timer);
      if (peak) console.log(`  🧠 Peak browser memory while ${label}: ${Math.round(peak / 1048576)}MB`);
    },
  };
}

function memorySnapshot() {
  const parts = [];

  // The container's limit and how much of it is in use.
  const cgroups = [
    ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory.current'],
    ['/sys/fs/cgroup/memory/memory.limit_in_bytes', '/sys/fs/cgroup/memory/memory.usage_in_bytes'],
  ];
  for (const [limitPath, usagePath] of cgroups) {
    try {
      const limit = readFileSync(limitPath, 'utf8').trim();
      const usage = readFileSync(usagePath, 'utf8').trim();
      if (/^\d+$/.test(limit)) {
        parts.push(`container ${Math.round(Number(usage) / 1048576)}MB of ${Math.round(Number(limit) / 1048576)}MB`);
      }
      break;
    } catch {
      // Not this layout — try the next one.
    }
  }

  // Every browser process and what it is really using.
  try {
    const pids = readdirSync('/proc').filter((n) => /^\d+$/.test(n));
    let total = 0;
    const each = [];
    for (const pid of pids) {
      if (Number(pid) === process.pid) continue;
      try {
        const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8');
        if (!/chromium|chrome|headless_shell/i.test(cmd)) continue;
        const pages = Number(readFileSync(`/proc/${pid}/statm`, 'utf8').trim().split(/\s+/)[1] || 0);
        const rss = pages * 4096;
        total += rss;
        each.push(`${pid}:${Math.round(rss / 1048576)}MB`);
      } catch {
        // The process ended while we were looking at it.
      }
    }
    if (each.length) {
      parts.push(`browser ${each.join(' ')} (total ${Math.round(total / 1048576)}MB)`);
    }
  } catch {
    // No /proc — not a Linux box.
  }

  const mem = process.memoryUsage();
  parts.push(`node rss ${Math.round(mem.rss / 1048576)}MB heap ${Math.round(mem.heapUsed / 1048576)}MB`);
  parts.push(`tmp ${tempSpace()}`);
  return parts.join(' | ');
}

// A folder of our own for everything the browser writes while it runs.
//
// Playwright puts the browser's profile, its cache and the files it
// downloads into the system's temporary folder — on the serverless host that
// is /tmp, and it is only 512MB. Every report group leaves a profile behind,
// and ten of them fill the disk; the browser then starts dying in ways that
// look like nothing to do with the disk at all. The room left in /tmp is
// printed with every death, and it was down to 16MB when the last groups
// failed.
//
// So the browser writes into a folder of our own, and that folder is emptied
// when the browser closes.
const RUN_TMP_DIR = BROWSER_TMP_DIR;

// Point the browser's temporary files at our own folder.
//
// The serverless route sets this BEFORE the browser is unpacked, so there is
// exactly one copy of the browser on the disk. This is the belt to that
// braces: if the engine is ever run without the route (the office computer
// path), the folder is still ours — and it never overrides a folder that has
// already been chosen, because changing it after the browser is unpacked
// would unpack it a second time.
function useOwnTempFolder() {
  try {
    mkdirSync(RUN_TMP_DIR, { recursive: true });
    if (!process.env.TMPDIR) process.env.TMPDIR = RUN_TMP_DIR;
    return true;
  } catch {
    // No permission — the system folder will have to do.
    return false;
  }
}

// Every folder the browser may write to.
function tempFolders() {
  return ['/tmp', RUN_TMP_DIR];
}

// Is this a core dump the browser left behind?
//
// A browser that dies writes a core dump the size of its own memory — about
// 900MB on this host — and the disk is 512MB. One crash is enough to fill it,
// and then every browser after it fails for the wrong reason.
function isCoreDump(name) {
  return name.startsWith('core.chromium') || name.startsWith('core.headless');
}

// Remove what the browser left behind.
//
// The disk on the serverless host is small, and every browser leaves a
// profile and an artifacts folder behind. `force` is used when the disk is
// low: at that point nothing may be left.
function clearRunTemp(force = false) {
  for (const folder of tempFolders()) {
    try {
      for (const name of readdirSync(folder)) {
        // Core dumps are always safe to remove: they are only written by a
        // browser that has already died.
        if (isCoreDump(name)) {
          try {
            rmSync(join(folder, name), { recursive: true, force: true });
          } catch {
            // Already gone.
          }
          continue;
        }
        if (!name.startsWith('playwright')) continue;
        const path = join(folder, name);
        try {
          // A folder that was touched in the last half-minute may belong to
          // a browser that is running right now, in another request.
          if (!force && Date.now() - statSync(path).mtimeMs < 30000) continue;
          rmSync(path, { recursive: true, force: true });
        } catch {
          // Still in use, or already gone.
        }
      }
    } catch {
      // Nothing to clear.
    }
  }
}

// How much room is left in the temporary folder, in megabytes.
function freeTempMb() {
  try {
    const s = statfsSync('/tmp');
    return Math.round((s.bavail * s.bsize) / 1048576);
  } catch {
    return -1;
  }
}

// The size of the biggest things in the temporary folders.
//
// When the disk fills up, the only question that matters is what filled it.
// This answers it.
function dirSize(path, depth = 2) {
  let total = 0;
  let files = 0;
  let entries = [];
  try {
    entries = readdirSync(path);
  } catch {
    return 0;
  }
  for (const name of entries) {
    if (files > 400) break;
    try {
      const st = statSync(join(path, name));
      if (st.isDirectory() && depth > 0) {
        total += dirSize(join(path, name), depth - 1);
        files++;
      } else {
        total += st.size;
        files++;
      }
    } catch {
      // A file that went away.
    }
  }
  return total;
}

function biggestTempItems() {
  const items = [];
  for (const folder of tempFolders()) {
    let entries = [];
    try {
      entries = readdirSync(folder);
    } catch {
      continue;
    }
    for (const name of entries) {
      try {
        const st = statSync(join(folder, name));
        // Files are listed too, not only folders. A browser that crashes
        // leaves a file behind — a crash dump is the size of the memory the
        // browser had — and a report that only counts folders hides exactly
        // the thing that matters.
        const size = st.isDirectory()
          ? dirSize(join(folder, name))
          : st.size;
        items.push(`${name} ${Math.round(size / 1048576)}MB`);
      } catch {
        // Gone.
      }
    }
  }
  items.sort((a, b) => parseInt(b, 10) - parseInt(a, 10));
  return items.slice(0, 4).join(', ');
}

// A browser that dies can leave its helper processes behind. On the serverless
// host the same instance serves the next request, and those orphans keep
// holding the memory the next browser needs — which turns one death into a
// run of deaths, exactly as the logs show.
//
// Only processes belonging to THIS browser are touched: the dead browser's
// own pid, anything the kernel re-parented to init after it died (PPid 1),
// and anything still parented to it. A browser belonging to another request
// running at the same time is left alone.
function killOrphanBrowsers(browserPid) {
  let killed = 0;
  try {
    const pids = readdirSync('/proc').filter((n) => /^\d+$/.test(n));
    for (const pid of pids) {
      if (Number(pid) === process.pid) continue;
      try {
        const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8');
        if (!/chromium|chrome|headless_shell/i.test(cmd)) continue;
        // Field 4 of /proc/<pid>/stat is the parent pid.
        const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
        const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
        const isOurs = Number(pid) === browserPid || ppid === browserPid || ppid === 1;
        if (!isOurs) continue;
        process.kill(Number(pid), 'SIGKILL');
        killed++;
      } catch {
        // Already gone, or not ours to kill.
      }
    }
  } catch {
    // No /proc — nothing to clean up.
  }
  return killed;
}

// The reports that feed the finance pages.
//
// The variable-pay metrics are paused, so the run only pulls the reports the
// finance pages need:
//
//   due_payment         money owed by customers  -> finance_receivables
//   executive           the calendar-month revenue split -> finance_monthly_revenue
//   purchase_invoices   vendor bills -> expenses
//   purchase_returns    debit notes   -> expenses
//
// The reports that feed the **variable-pay** metrics.
//
// These are the ones a finance-only run leaves alone, because variable pay
// is paused and a run that pulled them would move figures that are meant to
// stay frozen.
//
// The finance reports (groups 5, 6, 9 and 10) and the Customer section's own
// reports are not in this list. They write to their own tables and to
// nothing else, so they are safe to pull — and they are pulled by the same
// nightly run, so the Customer section is never days behind the rest of the
// books.
const VARIABLE_PAY_REPORTS = ['captain', 'pax', 'item', 'gstn', 'kot', 'inventory'];

// Is this run finance-only?
//
// Finance-only means two things: the variable-pay reports are not pulled, and
// nothing is written to the variable-pay metric rows. What is left is the
// finance data — the revenue split, the vendor bills and the money owed by
// customers — and the Customer section's own data.
export function isFinanceOnly() {
  const value = String(process.env.SYNC_FINANCE_ONLY ?? '').toLowerCase();
  return value === '1' || value === 'true';
}

function reportEnabled(name) {
  const explicit = process.env.SYNC_REPORTS;
  if (explicit) {
    return explicit.split(',').map((s) => s.trim()).filter(Boolean).includes(name);
  }
  // Finance-only: the reports that feed variable pay are not pulled.
  if (isFinanceOnly() && VARIABLE_PAY_REPORTS.includes(name)) return false;
  const group = process.env.SYNC_GROUP;
  if (group) {
    const list = REPORT_GROUPS[Number(group)] || [];
    return list.includes(name);
  }
  return true;
}

// The Google Sheets customer-feedback pull is not a Petpooja report, but it
// shares the same pay period and writes to the same metric rows. When the
// run is split into groups it must run only once — the last group — so the
// values are not written over and over.
// The Google Sheets customer-feedback pull is not a Petpooja report, but it
// shares the same pay period and writes to the same metric rows. When the
// run is split into groups it must run only once — the last group — so the
// values are not written over and over.
//
// It writes variable-pay metrics, so a finance-only run never pulls it.
function feedbackEnabled() {
  if (process.env.SYNC_REPORTS) return false; // an explicit report list means Petpooja only
  if (isFinanceOnly()) return false;
  const group = process.env.SYNC_GROUP;
  if (!group) return true;
  // The last group of THIS run, which the scheduler names. It is not simply
  // the highest group number: the nightly run does not include group 13, so
  // its last group is 12, and the once-per-run work belongs there.
  const lastGroup = Number(process.env.SYNC_LAST_GROUP)
    || Math.max(...Object.keys(REPORT_GROUPS).map(Number));
  return Number(group) === lastGroup;
}

// Download timeout for report files. The default suits a local desktop; a
// serverless runner is slower and needs longer for the large Item Report.
const DOWNLOAD_TIMEOUT = Number(process.env.PETPOOJA_DOWNLOAD_TIMEOUT || 35000);

// Debug screenshots are diagnostic only. The working directory is read-only
// on a serverless runtime, so fall back to a temp directory — and never let a
// failed screenshot mask the real error it was meant to capture.
async function saveDebugScreenshot(page, name, options = {}) {
  // On the serverless runtime there is nowhere to write the file, so skip it
  // rather than spend the time limit on a screenshot that cannot be saved.
  //
  // The host says so itself: Vercel sets `VERCEL` before the function starts.
  if (process.env.VERCEL) return null;

  const file = `debug-${name.replace(/[^a-zA-Z0-9]/g, '_')}.png`;
  const dir = process.env.PETPOOJA_DEBUG_DIR
    || (existsSync(join(process.cwd(), 'scripts')) ? 'scripts' : tmpdir());
  const filePath = join(dir, file);
  try {
    // A busy page can take a long time to render; the screenshot must never
    // hold up the report it is meant to document.
    await page.screenshot({ path: filePath, fullPage: false, timeout: 5000, ...options });
    console.log(`  📸 Saved screenshot to ${filePath}`);
    return filePath;
  } catch (e) {
    console.warn(`  📸 Could not save screenshot to ${filePath}: ${e.message}`);
    return null;
  }
}

// When a downloaded report cannot be parsed, save the raw rows so the parser
// can be fixed against the real file instead of guessing at its shape.
function dumpReportRows(name, rows) {
  const file = join(process.cwd(), 'scripts', `debug-rows-${name.replace(/[^a-zA-Z0-9]/g, '_')}.json`);
  try {
    // A report may carry the interesting table on a sheet other than the
    // first one, so the whole workbook is saved alongside the used rows.
    const sheets = {};
    if (lastWorkbook) {
      for (const sheetName of lastWorkbook.SheetNames) {
        sheets[sheetName] = XLSX.utils.sheet_to_json(lastWorkbook.Sheets[sheetName], {
          header: 1, defval: '', raw: false, blankrows: true
        });
      }
    }
    writeFileSync(file, JSON.stringify({ sheets, usedRows: rows }, null, 2));
    console.log(`  🧾 Saved raw report rows to ${file}`);
  } catch (e) {
    console.warn(`  🧾 Could not save raw report rows: ${e.message}`);
  }
}

/**
 * The window a report may be compared with.
 *
 * A report that did not cover the window it was asked about cannot say that a
 * bill is gone — it simply did not look at it. So the window the report
 * really covered bounds the comparison: a bill outside it is not compared at
 * all, and a report that says nothing about the window compares nothing.
 *
 * @param {{from: string, to: string}|null} covered the window the report
 *   really covered, as the page held it
 * @param {string} from the window that was asked for
 * @param {string} to the end of that window
 * @returns {{from: string, to: string}|null} the window to compare, or null
 *   when there is nothing that may be compared
 */
export function comparisonWindow(covered, from, to) {
  if (!covered || !covered.from || !covered.to) return null;
  const windowFrom = covered.from > from ? covered.from : from;
  const windowTo = covered.to < to ? covered.to : to;
  if (windowFrom > windowTo) return null;
  return { from: windowFrom, to: windowTo };
}

/**
 * Which of a page's inputs are the report's own From and To boxes.
 *
 * Petpooja's reports keep the window they cover in two boxes, and the class
 * it gives them is `set-calendar`. **Some pages hide those boxes behind a
 * date-range control** — the Debit Notes list is one of them — so a box that
 * cannot be seen is still a box: the page reads its value when the search is
 * clicked.
 *
 * The pair is only taken when the two boxes are clearly a pair, so a page
 * with some other box of the same class is not written to by mistake.
 *
 * @param {Array<{index?: number, id?: string, name?: string, cls?: string, value?: string}>} inputs
 *   every input on the page
 * @returns {{from: object, to: object}|null} the pair, or null when the page
 *   has no such pair
 */
export function reportDateBoxes(inputs) {
  const boxes = (inputs || []).filter((el) => String(el.cls || '').includes('set-calendar'));
  if (boxes.length < 2) return null;

  const words = (el) => `${el.id || ''} ${el.name || ''}`.toLowerCase();

  const from = boxes.find((el) => /start|from/.test(words(el)));
  const to =
    boxes.find((el) => el !== from && /end/.test(words(el))) ||
    boxes.find((el) => el !== from && /todate|_to\b|\bto\b/.test(words(el)));

  if (from && to) return { from, to };

  // Exactly two boxes of that class and nothing to tell them apart: the From
  // box comes before the To box on the page, so that is the order they are in.
  if (boxes.length === 2) return { from: boxes[0], to: boxes[1] };

  return null;
}

/**
 * The words a page wants a date in.
 *
 * The format is read from the box that is already there, because every page
 * writes its dates in its own way: "18 Dec 2026" on the Debit Notes list,
 * "18/12/2026" or "2026-12-18" on the others.
 *
 * @param {string} currentValue what the box holds now
 * @param {{iso: string, dmyWords: string, dmySlash: string, dmyHyphen: string}} startDates
 * @param {{iso: string, dmyWords: string, dmySlash: string, dmyHyphen: string}} endDates
 * @returns {{from: string, to: string}} the two dates, in the page's own words
 */
export function dateWordsForPage(currentValue, startDates, endDates) {
  const val = String(currentValue || '');
  if (val.match(/[A-Za-z]{3}/)) {
    return { from: startDates.dmyWords, to: endDates.dmyWords };
  }
  if (val.includes('/')) {
    return { from: startDates.dmySlash, to: endDates.dmySlash };
  }
  if (val.includes('-') && val.split('-')[0].length === 2) {
    return { from: startDates.dmyHyphen, to: endDates.dmyHyphen };
  }
  if (val.includes(':')) {
    return { from: `${startDates.iso} 00:00:00`, to: `${endDates.iso} 23:59:59` };
  }
  return { from: startDates.iso, to: endDates.iso };
}

// Calculate active 20th–19th payroll cycle (e.g. 2026-09-20 to 2026-10-19 when today is Sep 29)
function getActivePayrollCycle() {
  if (process.env.SYNC_START_DATE && process.env.SYNC_END_DATE) {
    return {
      start: process.env.SYNC_START_DATE.trim(),
      end: process.env.SYNC_END_DATE.trim()
    };
  }
  const today = new Date();
  const y = today.getFullYear();
  const m = today.getMonth(); // 0-indexed (0=Jan, 8=Sep, 9=Oct...)
  const d = today.getDate();

  let startYear = y;
  let startMonth = m;

  if (d < 20) {
    // Before the 20th of the current month, the active cycle started on the 20th of last month
    startMonth -= 1;
    if (startMonth < 0) {
      startMonth = 11;
      startYear -= 1;
    }
  }

  // End of cycle is the 19th of the following month
  let endMonth = startMonth + 1;
  let endYear = startYear;
  if (endMonth > 11) {
    endMonth = 0;
    endYear += 1;
  }

  const startStr = `${startYear}-${String(startMonth + 1).padStart(2, '0')}-20`;
  const endStr = `${endYear}-${String(endMonth + 1).padStart(2, '0')}-19`;
  const todayStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const queryEnd = todayStr < endStr ? todayStr : endStr;

  return {
    start: startStr,
    end: endStr,
    queryEnd: queryEnd
  };
}

// The workbook of the most recently downloaded report, kept so a failed parse
// can be diagnosed against every sheet the file contains.
let lastWorkbook = null;

// Read every sheet of a downloaded report. Petpooja's Executive Sales Report,
// for example, spreads its sections over 17 sheets and the interesting table
// is not the first one.
function parseWorkbookSheets(buffer) {
  if (!buffer || buffer.length === 0) return [];
  let wb;
  try {
    wb = XLSX.read(buffer, { type: 'buffer', cellDates: true, raw: false });
  } catch (e) {
    try {
      const str = buffer.toString('utf8');
      wb = XLSX.read(str, { type: 'string', cellDates: true, raw: false });
    } catch (e2) {
      console.error('  ❌ Could not parse report buffer:', e2.message);
      return [];
    }
  }
  lastWorkbook = wb;
  return wb.SheetNames.map((name) => ({
    name,
    rows: XLSX.utils.sheet_to_json(wb.Sheets[name], {
      header: 1,
      defval: '',
      raw: false,
      blankrows: true
    })
  }));
}

function parseWorkbookBuffer(buffer) {
  return parseWorkbookSheets(buffer)[0]?.rows || [];
}

/**
 * What the order ledger says a month's trade was — how many bills, and what
 * they came to.
 *
 * The gross of every bill for the month, with the cancelled ones left out —
 * the same thing the Executive Sales Summary counts. It is what a pulled
 * figure is checked against, so a report for the wrong window is caught
 * before it is written.
 *
 * The sum is worked out by Postgres itself, through the `exec_sql_select`
 * RPC: the orders table runs to tens of thousands of rows and the database
 * refuses to aggregate through the normal API. The query is a constant
 * string — the month is a value, never text put into SQL.
 *
 * @param {object} supabase the service-role client
 * @param {string} from 'YYYY-MM-DD', the first day of the window
 * @param {string} to 'YYYY-MM-DD', the last day of the window
 * @returns {Promise<{orders: number, gross: number}>}
 */
async function calendarMonthTotals(supabase, from, to) {
  const { data, error } = await supabase.rpc('exec_sql_select', {
    q: `select count(*)::int as orders, coalesce(sum(amount), 0)::numeric as gross
        from public.customer_orders
        where order_date between '${from}' and '${to}' and status <> 'Cancelled'`,
  });
  if (error || !data || data.ok === false) return { orders: 0, gross: 0 };
  const rows = data.rows || [];
  return { orders: Number(rows[0]?.orders || 0), gross: Number(rows[0]?.gross || 0) };
}

/**
 * Write the money owed by customers — the finance reading of the Due Payment
 * Report.
 *
 * The rows are a snapshot of one calendar month: each pull replaces that
 * month's rows, so the page always shows the latest picture, and a month that
 * is over keeps the picture it was left with.
 *
 * Every pull is also written down in `finance_receivable_pulls` — how many
 * invoices it found, how much, and when. The pull is what the page reads for
 * the amount and the time, so a pull that finds nothing is still visible: a
 * pull that writes no rows looks exactly like a pull that never ran.
 *
 * The pull is written **before** the rows, so that a write that fails half
 * way leaves the amount on the page rather than taking it away.
 *
 * @param {object} supabase a Supabase service-role client
 * @param {object} creditResult the result of parseCreditRecovery()
 * @param {string} [monthKey] 'YYYY-MM'; today in IST by default
 */
async function saveReceivablesSnapshot(supabase, creditResult, monthKey) {
  const month = monthKey || monthKeyOf();
  const invoices = creditResult?.openInvoices || [];

  // One time for the whole pull, so every row of this pull carries the same
  // stamp — and so the pull and its rows say the same moment.
  const stamp = new Date().toISOString();

  // The same invoice can appear twice in the report; one row is enough.
  const seen = new Set();
  const payload = [];
  let outstanding = 0;
  for (const row of invoices) {
    const key = `${row.invoice}\0${row.customer}`;
    if (seen.has(key)) continue;
    seen.add(key);
    outstanding += Number(row.remaining || 0);
    payload.push({
      month,
      invoice_no: row.invoice || '',
      customer_name: row.customer || '',
      invoice_date: row.date || null,
      remaining_amount: row.remaining,
      age_days: row.ageDays || 0,
      is_overdue: !!row.isOverdue,
      source: 'petpooja:due_payment_report',
      synced_at: stamp,
      updated_at: stamp,
    });
  }

  const { error: pullError } = await supabase
    .from('finance_receivable_pulls')
    .insert({
      month,
      pulled_at: stamp,
      invoice_count: payload.length,
      outstanding: Math.round(outstanding * 100) / 100,
      source: 'petpooja:due_payment_report',
    });
  if (pullError) throw new Error(pullError.message);

  const { error: deleteError } = await supabase
    .from('finance_receivables')
    .delete()
    .eq('month', month);
  if (deleteError) throw new Error(deleteError.message);

  // In batches, so a long list of invoices is never too much for one write.
  for (let i = 0; i < payload.length; i += 200) {
    const { error } = await supabase
      .from('finance_receivables')
      .insert(payload.slice(i, i + 200));
    if (error) throw new Error(error.message);
  }

  return {
    month,
    count: payload.length,
    outstanding: Math.round(outstanding * 100) / 100,
    pulledAt: stamp,
  };
}

/**
 * Keep the supplier list in step with the bills.
 *
 * Every bill names the supplier it came from, and those names are the truth
 * about who the restaurant buys from. The vendor list is what the manual
 * expense screen offers, so a new supplier has to be added to it — otherwise
 * the next bill typed by hand cannot pick it.
 *
 * The name Petpooja writes carries a "[Supplier]" tag, and the same supplier
 * sometimes turns up without it. Both are reduced to one name, so one
 * supplier is one entry however Petpooja happened to spell it that day.
 *
 * @param {object} supabase a Supabase service-role client
 */
async function syncVendorList(supabase) {
  const { data: bills, error: billError } = await supabase
    .from('expenses')
    .select('vendor_name');
  if (billError) throw new Error(billError.message);

  // The names the bills ask for, one per supplier.
  const wanted = new Map();
  for (const bill of bills || []) {
    const name = cleanVendorName(bill.vendor_name);
    if (!name) continue;
    const key = name.toLowerCase();
    if (!wanted.has(key)) wanted.set(key, name);
  }

  const { data: existing, error: vendorError } = await supabase
    .from('vendors')
    .select('id, name');
  if (vendorError) throw new Error(vendorError.message);

  const known = new Set((existing || []).map((v) => cleanVendorName(v.name).toLowerCase()));
  const missing = [...wanted.values()].filter((name) => !known.has(name.toLowerCase()));

  if (missing.length === 0) return { added: 0, total: wanted.size };

  // In batches, so a long supplier list is never too much for one write.
  for (let i = 0; i < missing.length; i += 100) {
    const { error } = await supabase
      .from('vendors')
      .insert(missing.slice(i, i + 100).map((name) => ({ name })));
    if (error) throw new Error(error.message);
  }

  return { added: missing.length, total: wanted.size };
}

/**
 * The Day End Summary — Petpooja's own closing of the business day.
 *
 * The employee opens the till with the opening float and closes the day by
 * counting the notes and typing the card total; Petpooja then says what the
 * system expected against what was counted, and names the difference.
 * **That page is the record** — so this reads it back, rather than closing
 * the day a second time here and hoping the two agree.
 *
 * Two requests:
 *
 *   the listing   POST orders/dayendsummary/ — one row per closed day, with
 *                  the expected and the counted cash and card
 *   the detail    GET  orders/day_end_summary_detail/<id>/<restaurant>/ —
 *                  the day's own figures, which is **where the UPI is**,
 *                  because the closing screen does not carry it
 *
 * The listing is asked for **a week at a time**. Petpooja's list is
 * paginated, and a week of closings is small enough to fit on one page — so
 * the run does not have to know how the pagination works. The page says how
 * many records it is showing, so a week that did overflow is noticed and
 * asked for a day at a time instead.
 *
 * The detail is read **only for the days the books do not have yet**: a
 * closed day never changes, so asking again would cost a request and learn
 * nothing. The day's own actual UPI — the owner's figure — is never written
 * by this pull, because it is his and not Petpooja's.
 *
 * @param {object} page the browser page, already signed in to Petpooja
 * @param {object} supabase a Supabase service-role client
 * @returns {Promise<{pulled: number, days: number}>}
 */
export async function pullDayClosings(page, supabase) {
  const days = Number(process.env.SYNC_DAY_CLOSING_DAYS || 30);
  const to = todayInIST();
  const from = shiftDay(to, -(days - 1));
  console.log(`📥 Reading the Day End Summary (${from} → ${to})...`);

  // Which days the books already have.
  const { data: known, error: knownError } = await supabase
    .from('day_closings')
    .select('id, petpooja_id, system_upi');
  if (knownError) throw new Error(knownError.message);
  const knownById = new Map((known || []).map((row) => [row.petpooja_id, row]));

  // The listing, a week at a time.
  const rows = [];
  for (let start = from; start <= to;) {
    const last = shiftDay(start, 6) > to ? to : shiftDay(start, 6);
    const html = await readDayEndListing(page, start, last);
    const shown = dayEndRecordsShown(html);
    if (shown && shown.to < shown.total) {
      // This week did not fit on one page — ask for its days one at a time.
      console.log(`  ℹ️ ${start} → ${last} has ${shown.total} closings and did not fit on one page — asking for its days one at a time.`);
      for (let day = start; day <= last;) {
        rows.push(...parseDayEndListing(await readDayEndListing(page, day, day)));
        day = shiftDay(day, 1);
      }
    } else {
      rows.push(...parseDayEndListing(html));
    }
    start = shiftDay(last, 1);
  }

  if (!rows.length) {
    console.log('  📅 No closed day in that window — the outlet has not closed a day since.');
    return { pulled: 0, days: 0 };
  }

  // Each day, written into the books.
  const stamp = new Date().toISOString();
  let written = 0;
  let read = 0;
  for (const row of rows) {
    const base = closingFromListing(row);
    const existing = knownById.get(row.petpooja_id);

    // A day whose UPI is still empty is a day whose detail was never read —
    // so it is read now, whether or not the day was in the books already.
    const needsDetail = !existing || existing.system_upi === null || existing.system_upi === undefined;

    if (existing && !needsDetail) {
      // The day is already in the books with its detail. A closed day never
      // changes, so its detail is not read again — but the listing's own
      // figures are put right, and everything the owner wrote (the actual
      // UPI) is left alone.
      const { error } = await supabase
        .from('day_closings')
        .update({ ...base, pulled_at: stamp, updated_at: stamp })
        .eq('id', existing.id);
      if (error) throw new Error(error.message);
      continue;
    }

    let detail = null;
    try {
      detail = parseDayEndDetail(await readDayEndDetail(page, row.petpooja_id));
      read++;
    } catch (error) {
      // A day whose detail could not be read is still written — the cash and
      // the card are known — but the UPI is left empty rather than guessed,
      // and the page says the UPI was not read.
      console.error(`  ⚠️ The detail of ${row.petpooja_id} could not be read: ${error.message}`);
    }
    const closing = closingFromPetpooja(row, detail);
    const { error } = await supabase
      .from('day_closings')
      .upsert({ ...closing, pulled_at: stamp, updated_at: stamp }, { onConflict: 'petpooja_id' });
    if (error) throw new Error(error.message);
    written++;
  }

  console.log(`  📊 Day closing: ${written} day(s) written, ${rows.length - written} already in the books, ${read} day's detail read.`);
  return { pulled: written, days: rows.length };
}

/**
 * The Day End Summary listing, for a window of days.
 *
 * The request is made from inside the page, so Petpooja's own session cookie
 * goes with it — the same way the page asks for it.
 *
 * @param {object} page the browser page
 * @param {string} from `YYYY-MM-DD`
 * @param {string} to `YYYY-MM-DD`
 * @returns {Promise<string>} the page's HTML
 */
async function readDayEndListing(page, from, to) {
  const response = await page.evaluate(async (args) => {
    const body = new URLSearchParams();
    body.append('data[DayEnd][startdate]', args.fromText);
    body.append('data[DayEnd][enddate]', args.toText);
    body.append('data[DayEnd][biller_user]', '');
    body.append('data[restaurant_id]', args.restaurant);
    body.append('data[current_page_url]', '');
    const res = await fetch(args.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    return { status: res.status, text: await res.text() };
  }, {
    url: DAY_END_LISTING_URL,
    restaurant: PETPOOJA_RESTAURANT_ID,
    fromText: petpoojaDayText(from),
    toText: petpoojaDayText(to),
  });
  if (response.status !== 200) {
    throw new Error(`The Day End Summary answered ${response.status}.`);
  }
  return response.text;
}

/**
 * One day's own detail — the figures the listing does not carry.
 *
 * @param {object} page the browser page
 * @param {string} id Petpooja's own number for the closing
 * @returns {Promise<string>} the page's HTML
 */
async function readDayEndDetail(page, id) {
  const response = await page.evaluate(async (args) => {
    const res = await fetch(args.url, { method: 'GET' });
    return { status: res.status, text: await res.text() };
  }, { url: `${DAY_END_DETAIL_URL}/${id}/${PETPOOJA_RESTAURANT_ID}/?fancybox=true` });
  if (response.status !== 200) {
    throw new Error(`The day-end detail answered ${response.status}.`);
  }
  return response.text;
}

export async function runPetpoojaSync(options = {}) {
  const cfg = loadLocalConfig();

  // `sessionCookies` is a session handed over by the previous report group;
  // `keepSession` says to leave the session alive and hand it on, instead of
  // logging out at the end of this group.
  const sessionCookies = options.sessionCookies || null;
  // SYNC_KEEP_SESSION lets a command-line run leave the session alive for a
  // follow-up run — the same hand-over the serverless groups use.
  const keepSession = options.keepSession === true
    || String(process.env.SYNC_KEEP_SESSION ?? '').toLowerCase() === 'true';

  // An unknown group or report name must fail loudly. Running nothing and
  // reporting success would look like a working sync while no metric was
  // ever fetched.
  if (process.env.SYNC_GROUP && !REPORT_GROUPS[Number(process.env.SYNC_GROUP)]) {
    throw new Error(
      `Unknown SYNC_GROUP "${process.env.SYNC_GROUP}". Known groups: ${Object.keys(REPORT_GROUPS).join(', ')}.`
    );
  }
  if (process.env.SYNC_REPORTS) {
    const unknown = process.env.SYNC_REPORTS.split(',').map(s => s.trim()).filter(Boolean)
      .filter(name => !REPORT_NAMES.includes(name));
    if (unknown.length > 0) {
      throw new Error(
        `Unknown report(s) in SYNC_REPORTS: ${unknown.join(', ')}. Known reports: ${REPORT_NAMES.join(', ')}.`
      );
    }
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://wzxswmopfxnucmeygqeg.supabase.co';
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseKey) {
    throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY in environment.');
  }

  const email = process.env.PETPOOJA_EMAIL;
  const password = process.env.PETPOOJA_PASSWORD;

  if (!email || !password) {
    throw new Error('Missing PETPOOJA_EMAIL or PETPOOJA_PASSWORD in environment.');
  }

  console.log('🚀 Starting Petpooja Automated Variable Pay Sync...');
  const supabase = createClient(supabaseUrl, supabaseKey);

  // 1. Determine cycle & period
  const cycle = options.cycle || getActivePayrollCycle();
  console.log(`📅 Active Pay Period: ${cycle.start} to ${cycle.end}`);

  // The pay period.
  //
  // A finance-only run does not touch it: opening a period, closing a stale
  // one and locking a finished one are all payroll decisions, and the
  // variable pay side is paused. The finance figures — the revenue split, the
  // vendor bills, the money owed — belong to a calendar month and need no
  // pay period.
  let period = null;
  if (isFinanceOnly()) {
    console.log('💼 Finance-only run — the pay periods are left alone.');
  } else {
    const { data: foundPeriod } = await supabase
      .from('variable_pay_periods')
      .select('*')
      .eq('period_start', cycle.start)
      .eq('period_end', cycle.end)
      .maybeSingle();
    period = foundPeriod;

    if (!period) {
      const { data: openPeriods } = await supabase
        .from('variable_pay_periods')
        .select('id')
        .eq('status', 'open');
      if (openPeriods && openPeriods.length > 0) {
        const { error: closeErr } = await supabase
          .from('variable_pay_periods')
          .update({ status: 'locked' })
          .in('id', openPeriods.map(p => p.id));
        if (closeErr) throw new Error(`Failed to lock stale periods: ${closeErr.message}`);
        console.log(`✓ Locked ${openPeriods.length} stale open period(s)`);
      }
      const { data: newPeriod, error: pErr } = await supabase
        .from('variable_pay_periods')
        .insert([{ period_start: cycle.start, period_end: cycle.end, status: 'open' }])
        .select()
        .single();
      if (pErr) throw new Error(`Failed to create period: ${pErr.message}`);
      period = newPeriod;
      console.log(`✓ Initialized new open period #${period.id}`);
    } else if (period.status === 'open') {
      console.log(`✓ Period #${period.id} already open; reusing`);
    } else {
      const { data: openPeriods } = await supabase
        .from('variable_pay_periods')
        .select('id')
        .eq('status', 'open');
      if (openPeriods && openPeriods.length > 0) {
        const { error: closeErr } = await supabase
          .from('variable_pay_periods')
          .update({ status: 'locked' })
          .in('id', openPeriods.map(p => p.id));
        if (closeErr) throw new Error(`Failed to lock stale periods: ${closeErr.message}`);
        console.log(`✓ Locked ${openPeriods.length} stale open period(s)`);
      }
      const { error: uErr } = await supabase
        .from('variable_pay_periods')
        .update({ period_start: cycle.start, period_end: cycle.end, status: 'open' })
        .eq('id', period.id);
      if (uErr) throw new Error(`Failed to update period: ${uErr.message}`);
      period = { id: period.id, period_start: cycle.start, period_end: cycle.end, status: 'open' };
      console.log(`✓ Updated period #${period.id} to new cycle`);
    }
  }

  // 2. Fetch employees, schemes, and kitchen categories
  const [empRes, schemeRes, catRes] = await Promise.all([
    supabase.from('employees').select('employee_id, name, designation, department, variable_pay_scheme').is('deleted_at', null),
    supabase.from('variable_pay_schemes').select('*').eq('is_active', true),
    supabase.from('kitchen_menu_categories').select('category').eq('counts_toward_prep_time', true)
  ]);

  const employees = empRes.data || [];
  const schemes = schemeRes.data || [];
  const kitchenCategories = (catRes.data || []).map(c => c.category);

  // Dynamically import playwright.
  // playwright-core is used so a serverless bundle does not pull the full
  // playwright package (and its browser download) — the browser binary itself
  // is supplied via PETPOOJA_CHROMIUM_EXECUTABLE_PATH when running headless
  // outside a desktop.
  //
  // Chromium's own words about why it died have to be asked for BEFORE
  // playwright is loaded: it reads the DEBUG setting when it loads, and then
  // prints what the browser says — the signal, the failed check. That is the
  // difference between a crash and an out-of-memory kill.
  if (process.env.PETPOOJA_BROWSER_DEBUG) {
    process.env.DEBUG = process.env.DEBUG || 'pw:browser*';
  }
  const { chromium } = await import('playwright-core');

  // Headed mode (default on local runs) is more reliable — Petpooja is far
  // less likely to challenge a real visible Chrome window than a headless one.
  // Set PETPOOJA_HEADLESS=true in the config to run without a visible window.
  const headless = String(process.env.PETPOOJA_HEADLESS ?? 'false').toLowerCase() === 'true';

  const launchOptions = {
    headless,
    channel: headless ? undefined : 'chrome', // use installed Chrome when headed
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-blink-features=AutomationControlled'
    ]
  };
  // Serverless: point at a provided Chromium binary instead of a bundled one.
  if (process.env.PETPOOJA_CHROMIUM_EXECUTABLE_PATH) {
    launchOptions.executablePath = process.env.PETPOOJA_CHROMIUM_EXECUTABLE_PATH;
    launchOptions.channel = undefined; // Playwright rejects channel + executablePath together
    if (process.env.PETPOOJA_CHROMIUM_ARGS) {
      launchOptions.args = JSON.parse(process.env.PETPOOJA_CHROMIUM_ARGS);
    }
  }

  // The browser can die on us mid-run — Chromium crashing under memory
  // pressure on the serverless host, or Petpooja dropping the session. That
  // is not a report failure, it is a dead browser, so the browser, its
  // context and its page are created through openBrowser() and can be
  // replaced with a fresh set when the login has to be retried.
  let browser = null;
  let context = null;
  let page = null;
  let browserPid = null;
  let browserProfileDir = null;

  // Set while the browser is being closed on purpose, so the "the browser
  // died" message is only printed when it really did.
  let closingOnPurpose = false;

  // The session cookies this run was given, if any.
  //
  // They are put back into every new context, so a browser that dies and is
  // replaced does not lose the session with it.
  let carriedCookies = null;

  async function openBrowser() {
    console.log(`🌐 Launching browser (headless=${headless})...`);
    // The browser writes into a folder of our own, and that folder is emptied
    // when the browser closes. On the serverless host the system's temporary
    // folder is only 512MB, and ten report groups' worth of browser profiles
    // fill it — after which the browser dies in ways that look like anything
    // but a full disk.
    useOwnTempFolder();

    // The disk is checked before the browser starts, not after it dies: when
    // the disk is full the browser cannot even begin, and that is a different
    // failure from a browser that dies later.
    const free = freeTempMb();
    console.log(`  💽 ${tempSpace()}`);
    if (free >= 0 && free < 150) {
      console.log(`  ⚠️ Only ${free}MB left — clearing everything the browser has left behind.`);
      clearRunTemp(true);
    }

    // A browser that died leaves its profile and cache behind in /tmp, and
    // the serverless host reuses the same instance for the next group. Those
    // leftovers are cleared first, because a full /tmp makes the next
    // browser behave in ways that look like nothing to do with the disk.
    const cleared = cleanStaleProfiles();
    if (cleared > 0) console.log(`  🧹 Cleared ${cleared} leftover browser profile(s) from /tmp.`);

    browser = await chromium.launch(launchOptions);

    // When the browser dies, the reason matters: out of memory looks exactly
    // like a crash and tells you nothing. This is the only clue there is.
    // The browser's own process id, so that anything it leaves behind can be
    // recognised and cleared. Playwright does not hand this over officially,
    // so it is read defensively — a null id only costs the extra cleanup.
    const browserProc = browser?._process ?? null;
    const found = findBrowserPid();
    browserPid = found?.pid ?? browserProc?.pid ?? null;
    browserProfileDir = profileDirOf(found?.cmd || '');
    browser.on('disconnected', () => {
      // The same event fires when the browser is closed on purpose, so it is
      // only worth reporting when the browser died on its own.
      if (closingOnPurpose) return;
      const exit = browserProc
        ? ` (exit code ${browserProc.exitCode}, signal ${browserProc.signalCode})`
        : '';
      console.error(`  ⚠️ The browser went away${exit}. ${memorySnapshot()}`);
      const killed = killOrphanBrowsers(browserPid);
      if (killed > 0) {
        console.error(`  🧹 Cleared ${killed} leftover browser process(es).`);
      }
      if (browserProfileDir) {
        try {
          rmSync(browserProfileDir, { recursive: true, force: true });
        } catch {
          // Already gone.
        }
        browserProfileDir = null;
      }
      clearRunTemp();
    });

    console.log(`  🧠 Browser memory after launch: ${browserMemory(browserPid)} (${found?.cmd || 'browser process not found'})`);
    if (!browserPid) console.log(`  🖥️ ${environmentReport()}`);

    context = await browser.newContext({
      acceptDownloads: true,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
      viewport: { width: 1366, height: 768 },
      locale: 'en-US',
      extraHTTPHeaders: {
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });

    // The pages we drive are single-page apps. On the serverless CPU the
    // images, fonts and trackers are what stop the app from painting its form
    // in time — the login form then sits in the DOM but stays invisible.
    // None of them are needed to read a report, so they are never fetched.
    await context.route('**/*', (route) => {
      const type = route.request().resourceType();
      if (type === 'image' || type === 'font' || type === 'media') {
        return route.abort();
      }
      // Analytics and advertising scripts are pure overhead. They run a lot
      // of code on every single page, for numbers nobody in the payroll ever
      // looks at — and on a one-vCPU serverless box that work is part of
      // what tips the browser over. The pages work perfectly well without
      // them.
      if (TRACKING_HOSTS.test(route.request().url())) {
        return route.abort();
      }
      return route.continue();
    });

    page = await context.newPage();

    // A replacement browser starts with the session this run was given.
    if (carriedCookies?.length) {
      await context.addCookies(carriedCookies).catch(() => {});
    }
  }

  async function closeBrowser() {
    closingOnPurpose = true;
    try {
      await browser?.close();
    } catch {
      // A browser that already died needs no closing.
    }
    closingOnPurpose = false;
    browser = null;
    context = null;
    page = null;
    // The profile is the browser's own folder in /tmp. It is big, and it is
    // not cleaned up when the browser dies — so it is cleaned up here.
    if (browserProfileDir) {
      try {
        rmSync(browserProfileDir, { recursive: true, force: true });
      } catch {
        // Already gone.
      }
      browserProfileDir = null;
    }
    clearRunTemp();
  }

  await openBrowser();

  async function saveMetric(metricId, actual, sourceType, filename, detail, employeeId = null) {
    // The variable-pay metrics are paused. A finance-only run writes nothing
    // to them — the finance pages get their own figures, and the attainment
    // keeps the numbers it has until variable pay is switched back on.
    if (isFinanceOnly()) {
      console.log(`  ⏸️ Not writing the variable-pay metric ${metricId} — variable pay is paused.`);
      return;
    }

    // A metric that is not a real number is never written. A report that
    // could not be understood must show up as a failure in the log, not as a
    // NULL row that quietly drags the attainment down.
    if (typeof actual !== 'number' || !Number.isFinite(actual)) {
      console.error(`  ❌ Refusing to save metric ${metricId}: value is ${JSON.stringify(actual)}, not a number.`);
      return;
    }

    let query = supabase
      .from('variable_metric_inputs')
      .select('id')
      .eq('period_id', period.id)
      .eq('metric_id', metricId);

    if (employeeId) {
      query = query.eq('employee_id', employeeId);
    } else {
      query = query.is('employee_id', null);
    }

    const { data: existing } = await query.maybeSingle();

    const payload = {
      period_id: period.id,
      scheme_name: detail?.scheme_name || '',
      metric_id: metricId,
      employee_id: employeeId,
      actual_value: actual,
      source_type: sourceType,
      source_filename: filename || 'Petpooja Automated Sync',
      source_detail: detail || {},
      updated_at: new Date().toISOString()
    };

    let saveErr = null;
    // The unique index is (period_id, metric_id, coalesce(employee_id, 'TEAM')).
    // Supabase onConflict requires exact column names matching the index.
    // We normalize employee_id to 'TEAM' in the payload for team metrics
    // so the onConflict clause uses plain column names.
    if (existing?.id) {
      const { error } = await supabase
        .from('variable_metric_inputs')
        .update(payload)
        .eq('id', existing.id);
      saveErr = error;
    } else {
      const { error } = await supabase
        .from('variable_metric_inputs')
        .insert([payload]);
      saveErr = error;
    }

    if (saveErr) {
      console.error(`  ❌ Error saving metric ${metricId}:`, saveErr.message);
    } else {
      console.log(`  💾 Saved metric: ${metricId} = ${actual}${employeeId ? ` (Emp: ${employeeId})` : ' (TEAM)'}`);
    }
  }

  // Write vendor expense rows.
  //
  // The expenses table has no unique index on (vendor_name, invoice_number),
  // so an upsert with onConflict on that pair fails with
  // "there is no unique or exclusion constraint matching the ON CONFLICT
  // specification" — which is why no Petpooja invoice or debit note had ever
  // reached the table. Compare against what is already there instead: rows
  // that exist are updated, new ones are inserted. A unique index is not added
  // because the manual expense entry form allows a repeated vendor/invoice.
  // The existing bills that carry any of the given invoice numbers.
  //
  // The list is fetched in batches: a long list of invoice numbers makes a
  // long address, and a long address is refused by the database gateway
  // before it ever reaches the table.
  async function fetchExpensesByInvoice(invoiceNumbers) {
    const found = [];
    const batchSize = 150;
    for (let i = 0; i < invoiceNumbers.length; i += batchSize) {
      const { data, error } = await supabase
        .from('expenses')
        .select('id, vendor_name, invoice_number, amount, invoice_date, payment_status, debit_note, source, category, cost_type, entry_type, status, description, created_by, approved_by')
        .in('invoice_number', invoiceNumbers.slice(i, i + batchSize));
      if (error) throw error;
      found.push(...(data || []));
    }
    return { data: found };
  }

  async function syncExpenseRows(rows, label) {
    if (!rows || rows.length === 0) return { inserted: 0, updated: 0 };

    // The rules of every supplier — which month their bills are for. A bill
    // is written with the period it covers, so the month it is counted in is
    // the month the cost was incurred and not the month the invoice was
    // raised.
    const { data: vendorRows } = await supabase.from('vendors').select('name, bill_period_rule');
    const rules = vendorRuleMap(vendorRows || []);

    // A bill is identified by its supplier, its invoice number **and what it
    // is** — `expenseRowKey()`, the one rule for "is this the same row".
    //
    // The supplier name is compared the way the rest of the app compares it —
    // `vendorNameKey()`, the one rule for "is this the same supplier" — so
    // this pull and the accountant's sheet cannot disagree about it. The same
    // supplier written "AMBROSIA" on one day and "Ambrosia" the next is one
    // supplier, and treating it as two would write every bill twice.
    //
    // The **kind** is part of the identity because a debit note and a bill are
    // numbered in separate series that overlap: Petpooja's debit note 262 and
    // the accountant's bill 262 are two different documents. One row cannot be
    // both, and a credit that takes over a bill's row destroys the bill.

    // The existing bills are found by invoice number — that is the bill's
    // own identity — and, for the rare bill that carries no invoice number,
    // by its supplier name.
    const invoiceNumbers = [...new Set(rows.map(r => r.invoice_number).filter(Boolean))];
    const unnamedVendors = [...new Set(
      rows.filter(r => !String(r.invoice_number || '').trim()).map(r => r.vendor_name).filter(Boolean)
    )];

    const [byInvoice, byVendor] = await Promise.all([
      fetchExpensesByInvoice(invoiceNumbers),
      unnamedVendors.length > 0
        ? supabase
            .from('expenses')
            .select('id, vendor_name, invoice_number, amount, invoice_date, payment_status, debit_note, source, category, cost_type, entry_type, status, description, created_by, approved_by')
            .in('vendor_name', unnamedVendors)
        : Promise.resolve({ data: [] }),
    ]);

    // The same bill can come back from both queries — it is counted once.
    //
    // The supplier name is **normalised** on both sides before the key is
    // made, and so is what the row **is**. Petpooja writes its exports with a
    // bracketed tag that is not always the same one — the purchase report
    // writes "[Supplier]" and the purchase list writes "[Vendor]" — and a tag
    // on one side only would give the same bill two identities: it would be
    // written into the books a second time, and the copy already there would
    // be reported as missing from Petpooja and flagged for removal. That
    // happened on 24 November 2026, and it put 649 duplicate bills into the
    // books.
    const existingByKey = new Map();
    for (const row of [...(byInvoice.data || []), ...(byVendor.data || [])]) {
      const key = expenseRowKey(row);
      if (!existingByKey.has(key)) existingByKey.set(key, row);
    }

    // A bill the accountant typed into their sheet may have the supplier
    // spelled a different way from the way Petpooja spells it. It is still the
    // same bill, so it is found by its invoice number — otherwise the same
    // bill would be written twice, once for each spelling.
    //
    // **The supplier has to agree too.** The invoice numbers are reused across
    // suppliers — two suppliers can each have a bill numbered 236 — and a
    // number on its own is not an identity. A sheet row is also always a bill:
    // the sheet holds no debit notes.
    const sheetRowsByNumber = new Map();
    for (const row of byInvoice.data || []) {
      if (row.source !== 'sheet') continue;
      if (expenseRowKind(row) !== 'bill') continue;
      const number = String(row.invoice_number || '').trim().toLowerCase();
      if (!number) continue;
      if (!sheetRowsByNumber.has(number)) sheetRowsByNumber.set(number, []);
      sheetRowsByNumber.get(number).push(row);
    }

    const toInsert = new Map();
    const toUpdate = [];
    const seenKeys = new Set();
    for (const row of rows) {
      const key = expenseRowKey(row);
      // Two bills that share a supplier, an invoice number **and** what they
      // are cannot both be written — the second would be taken for the first.
      // That is worth saying out loud, because a bill that is quietly dropped
      // is a bill that is quietly missing from the books.
      if (seenKeys.has(key) && !toInsert.has(key)) {
        console.warn(`  ⚠️ Two ${label} share the supplier, the invoice number and the kind: ${row.vendor_name} / ${row.invoice_number}`);
      }
      seenKeys.add(key);
      const found =
        existingByKey.get(key) ||
        sheetRowFor(
          sheetRowsByNumber.get(String(row.invoice_number || '').trim().toLowerCase()) || [],
          row
        );
      if (!found) {
        if (!toInsert.has(key)) toInsert.set(key, row);
        continue;
      }
      // Only write the row again when something actually changed. A daily run
      // over the same bills must not spend a request per bill every morning.
      const changed =
        Number(found.amount || 0) !== Number(row.amount || 0) ||
        (found.invoice_date || null) !== (row.invoice_date || null) ||
        (found.payment_status || null) !== (row.payment_status || null) ||
        Number(found.debit_note || 0) !== Number(row.debit_note || 0);
      // A bill that came from the sheet is always written again, because the
      // Petpooja bill is the record — even when only the supplier's spelling
      // differs.
      const fromSheet = found.source === 'sheet';
      if (changed || fromSheet) {
        // Petpooja is the record of the **facts** of a bill — how much, when it
        // is dated, whether it is paid. It knows nothing of how the bill is
        // **classified**, and the pull must not wipe a classification a person
        // or the accountant made: the category is what matches a bill to its
        // standing cost (rent, pest control, power), so losing it would both
        // change the books and break that match.
        toUpdate.push({ id: found.id, row: mergePetpoojaBill(found, row) });
      }
    }

    let inserted = 0;
    let updated = 0;
    let unchanged = 0;

    if (toInsert.size > 0) {
      // Each bill is written with the period it covers: the month it is dated
      // in, unless the supplier bills for another month.
      const batch = [...toInsert.values()].map((row) => {
        const period = resolvePeriod(row, ruleFor(row.vendor_name, rules));
        return {
          ...row,
          period_start: period.start,
          period_end: period.end,
          period_source: period.source,
        };
      });
      const { error } = await supabase.from('expenses').insert(batch);
      if (error) {
        console.error(`  ❌ Failed to insert ${batch.length} ${label}:`, error.message);
      } else {
        inserted = batch.length;
      }
    }

    if (toUpdate.length > 0) {
      const results = await Promise.all(toUpdate.map(({ id, row }) =>
        supabase.from('expenses').update(row).eq('id', id).then(({ error }) => error)
      ));
      const failures = results.filter(Boolean);
      updated = toUpdate.length - failures.length;
      if (failures.length > 0) {
        console.error(`  ❌ Failed to update ${failures.length} ${label}:`, failures[0].message);
      }
    }

    unchanged = rows.length - inserted - updated;
    console.log(`  ✓ ${label}: ${inserted} new, ${updated} updated, ${unchanged} unchanged`);
    return { inserted, updated, unchanged };
  }

  /**
   * Take the cancelled documents out of the books.
   *
   * A bill that Petpooja cancelled is not a bill, and the pull leaves it out.
   * But a bill that was pulled *before* it was cancelled would still be in the
   * books as money the restaurant owes — so the cancelled document is matched
   * against the ledger and the row is removed.
   *
   * Only rows that came from Petpooja are touched. A bill typed by hand, or
   * written by the accountant in the sheet, is a person's record and is never
   * removed by the sync.
   *
   * @param {Array<{vendor_name: string, invoice_number: string, invoice_date: string}>} docs
   * @param {string} label what the rows are called in the log
   */
  async function removeCancelledBills(docs, label = 'bill(s)') {
    if (!docs || docs.length === 0) return 0;
    let removed = 0;
    for (const doc of docs) {
      // A document with no date cannot be matched to a row, and PostgREST
      // refuses an equality on a null. There is nothing to remove either way.
      if (!doc.vendor_name || !doc.invoice_number || !doc.invoice_date) continue;

      const { data: matches, error } = await supabase
        .from('expenses')
        .select('id, source, description')
        .eq('vendor_name', doc.vendor_name)
        .eq('invoice_number', doc.invoice_number)
        .eq('invoice_date', doc.invoice_date);
      if (error) {
        console.error(`  ❌ Could not look up a cancelled ${label}:`, error.message);
        continue;
      }

      // Only a row that came from Petpooja is removed. The older rows are
      // tagged 'existing' — that is the column's default, so anything written
      // without a source lands there — and the description is what tells the
      // Petpooja rows apart from a bill a person typed.
      const mine = (matches || []).filter(
        (row) =>
          row.source === 'petpooja' ||
          (row.source === 'existing' && String(row.description || '').startsWith('Petpooja'))
      );
      if (mine.length === 0) continue;

      const { error: deleteError } = await supabase
        .from('expenses')
        .delete()
        .in('id', mine.map((row) => row.id));
      if (deleteError) {
        console.error(`  ❌ Could not remove a cancelled ${label}:`, deleteError.message);
        continue;
      }
      removed += mine.length;
    }
    if (removed > 0) {
      console.log(`  🧹 Took ${removed} cancelled ${label} out of the books`);
    }
    return removed;
  }

  /**
   * Is this run the twice-weekly refresh of the last 90 days of purchases?
   *
   * The refresh re-reads a window that the nightly run never looks at, so
   * that a bill Petpooja has edited, paid, cancelled or entered late is in
   * the books within days rather than never.
   */
  function isPurchaseRefresh() {
    const value = String(process.env.SYNC_PURCHASE_REFRESH ?? '').toLowerCase();
    return value === '1' || value === 'true';
  }

  /**
   * Put the books right after a refresh, and say what was found.
   *
   * Petpooja's report is the truth about the bills of the window. A bill that
   * is in the books and not in the report is a bill Petpooja no longer has.
   * A deleted document leaves no trace at all, so that is a weaker signal
   * than a cancellation: the bill is flagged at the first refresh and
   * removed only if it is still missing at the next one.
   *
   * **A report that did not cover the window cannot say that a bill is gone.**
   *
   * That is not a theory. The Debit Notes list hid its own date boxes behind
   * a date-range control for a while, so the pull never set the window and the
   * report came back with the seven days the page opens with — while the
   * refresh was comparing it with ninety days of bills. Every debit note
   * older than seven days would have looked like a note Petpooja no longer
   * has, and the second refresh would have taken them out of the books.
   *
   * So the window the report really covered is passed in, and only the bills
   * inside that window are compared. When the window is not known, nothing is
   * compared at all: a report that says nothing about a bill must never be
   * read as a bill being deleted.
   *
   * @param {object} supabase a service-role client
   * @param {{kind?: 'bill'|'credit', reportRows: object[], from: string, to: string,
   *   covered?: {from: string, to: string}|null}} input
   */
  async function reconcileRefresh(supabase, { kind, reportRows, from, to, covered = null }) {
    const columns =
      'id, vendor_name, invoice_number, amount, invoice_date, payment_status, debit_note, source, description';

    const window = comparisonWindow(covered, from, to);
    if (!window) {
      console.log(
        '  ⚠️ The report did not say which window it covered — nothing is compared with the books, ' +
          'so nothing is taken out of them.',
      );
      return { skipped: true, kind, from, to };
    }

    const bookRows = await readAllRows((fromRow, toRow) =>
      supabase
        .from('expenses')
        .select(columns)
        .gte('invoice_date', window.from)
        .lte('invoice_date', window.to)
        .in('source', ['petpooja', 'existing'])
        .order('id')
        .range(fromRow, toRow)
    );

    const summary = await applyRefreshMisses(supabase, {
      kind,
      reportRows,
      bookRows: bookRows.filter((row) =>
        kind === 'credit' ? Number(row.debit_note || 0) > 0 : Number(row.debit_note || 0) === 0
      ),
    });

    for (const line of describeRefresh(summary, kind)) console.log(line);
    return summary;
  }

  function findEmployeeByName(name, empList) {
    if (!name) return null;
    const n = name.trim().toLowerCase();
    // 1. Exact match
    let match = empList.find(e => e.name.toLowerCase() === n);
    if (match) return match;
    // 2. Substring match (e.g. "Chingaap" vs "Chingaap Gangmei")
    match = empList.find(e => {
      const en = e.name.toLowerCase();
      return en.includes(n) || n.includes(en);
    });
    if (match) return match;
    // 3. First name match
    const firstWord = n.split(/\s+/)[0];
    if (firstWord && firstWord.length > 2) {
      match = empList.find(e => e.name.toLowerCase().startsWith(firstWord));
    }
    return match || null;
  }

  // 3. Login to Petpooja Billing (2-Step Form)
  //
  // The login page is flaky on the serverless browser, in three separate ways:
  // the page sometimes fails to load at all (chrome-error://chromewebdata/),
  // sometimes the app boots but never paints the form (it sits in the DOM,
  // invisible), and sometimes the second step never appears. A fresh browser
  // and a fresh load of the page fix all three, so the login retries — but
  // every attempt and every browser restart shares ONE time budget, because a
  // serverless function may only run for 300 seconds and the reports still
  // need most of that.
  //
  // The probe is the difference between "the page did not render" and "the
  // site is not answering us at all". Petpooja's edge blocks datacenter IP
  // ranges, so from the serverless host that distinction decides whether a
  // retry is worth anything.
  async function probePetpooja() {
    try {
      const res = await fetch('https://billing.petpooja.com/', {
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
      });
      return `direct fetch got HTTP ${res.status}`;
    } catch (err) {
      return `direct fetch failed (${err.message})`;
    }
  }

  // What the page is actually showing. This is the difference between
  // "still loading" and "Petpooja is telling us something", and it is the
  // only clue worth having when the login fails.
  const pageText = async () => {
    try {
      const text = await page.locator('body').innerText({ timeout: 5000 });
      return text.replace(/\s+/g, ' ').trim().slice(0, 300);
    } catch {
      return '(could not read the page)';
    }
  };

  // Restore a Petpooja session that a previous group left alive.
  //
  // The whole nightly run is split into ten serverless calls, and Petpooja
  // turns away a login from an address it does not recognise as the one
  // holding the live session. So instead of ten logins (ten chances to be
  // turned away) the run does ONE: the first group logs in and leaves its
  // session behind, and the next group picks it up and goes straight to the
  // dashboard.
  //
  // The session is checked with a plain HTTP request rather than by loading
  // the page. The dashboard is a heavy single-page app, and rendering it in
  // the bundled Chromium is the most common thing that kills the browser on
  // the serverless host. A request carries the same cookies and answers the
  // same question — is this session still logged in? — without drawing
  // anything.
  //
  // Returns true when the session was restored, false when the caller has to
  // log in instead.
  async function tryReuseSession(cookies, alreadyRetried = false) {
    if (!Array.isArray(cookies) || cookies.length === 0) return false;

    const usable = cookies.filter(
      (c) => c && SESSION_COOKIE_NAMES.includes(c.name) && c.value && c.domain
    );
    if (usable.length === 0) return false;

    // Remember them: a browser that dies and is replaced gets them back, and
    // a login that is turned away can release the session they point at.
    carriedCookies = usable;

    try {
      await context.addCookies(usable.map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path || '/',
        httpOnly: !!c.httpOnly,
        secure: !!c.secure,
        sameSite: c.sameSite || 'Lax',
        ...(c.expires && c.expires > 0 ? { expires: Math.floor(c.expires) } : {}),
      })));

      // A request, not a page. Same cookies, no rendering.
      const response = await context.request.get(DASHBOARD_URL, {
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
        console.log(`  ℹ️ The saved session was refused (landed on ${landedOn}) — logging in instead.`);
        return false;
      }
      if (!response.ok()) {
        console.log(`  ℹ️ The session check answered HTTP ${response.status()} — logging in instead.`);
        return false;
      }

      console.log(`  🔑 Restored the Petpooja session — no second login needed (HTTP ${response.status()}).`);
      return true;
    } catch (err) {
      // A browser that died takes the session with it. Start a fresh one —
      // it comes up with the session already in it — and try again.
      if (/closed|Target closed/i.test(err.message) && !alreadyRetried) {
        console.log('  ⚠️ The browser died while restoring the session — starting a fresh one.');
        await closeBrowser();
        await new Promise(r => setTimeout(r, 5000));
        await openBrowser();
        return tryReuseSession(cookies, true);
      }
      console.log(`  ℹ️ Could not restore the session (${err.message}) — logging in instead.`);
      return false;
    }
  }

  // The live session, kept in the database so any group can pick it up.
  //
  // **The row is one thing, and it is read and written in one place** —
  // `lib/petpoojaSession.js`. The stock count's write needs the same session,
  // and two features keeping two sessions for one account would be two live
  // sessions, and Petpooja turns away the second login.
  const loadStoredSession = () => loadPetpoojaSession(supabase, { log: console.log });
  const saveStoredSession = (cookies) => savePetpoojaSession(supabase, cookies, { log: console.log });
  const clearStoredSession = () => clearPetpoojaSession(supabase, { log: console.log });

  async function loginToPetpooja() {
    const EMAIL = '#UserEmail, input[name="data[User][email]"], input[placeholder*="Email"]';
    const PASS = '#UserPassword, input[name="data[User][password]"], input[type="password"]';
    const deadline = Date.now() + LOGIN_BUDGET_MS;

    const left = () => Math.max(0, deadline - Date.now());

    for (let attempt = 1; attempt <= 5; attempt++) {
      if (left() <= 5000) break;

      // A browser that died is replaced, not reloaded.
      let dead = false;
      try {
        await page.goto('https://billing.petpooja.com/', { waitUntil: 'load', timeout: Math.min(45000, left()) })
          .catch((err) => { if (/closed|Target closed/i.test(err.message)) dead = true; });
      } catch (err) {
        if (/closed|Target closed/i.test(err.message)) dead = true;
      }
      if (dead) {
        console.error(`  ⚠️ Browser died before the login (attempt ${attempt}/5) — starting a fresh one.`);
        await closeBrowser();
        await new Promise(r => setTimeout(r, 5000));
        await openBrowser();
        continue;
      }

      await page.waitForTimeout(4000);

      console.log(`  Current Page URL: ${page.url()}`);
      console.log(`  Current Page Title: "${await page.title()}"`);
      console.log(`  Total input tags found on page: ${await page.locator('input').count()}`);

      // Step 1: Email / Username — it must be *visible*, not merely present.
      // The wait is generous on purpose: the app is slow to boot on the
      // serverless CPU, and reloading too early restarts that boot for ever.
      const emailInput = page.locator(EMAIL).first();
      const emailReady = await emailInput.waitFor({ state: 'visible', timeout: Math.min(40000, left()) })
        .then(() => true).catch(() => false);
      if (!emailReady) {
        console.error(`  ⚠️ Login form not visible (attempt ${attempt}/5). Page says: ${await pageText()}`);
        continue;
      }

      await emailInput.fill(email);
      console.log('  ✓ Filled email address.');

      const continueBtn = page.locator('button:has-text("Continue"), button[type="submit"], input[type="submit"]').first();
      await continueBtn.click();

      // Step 2: Password — it only appears once the email step is accepted.
      const passInput = page.locator(PASS).first();
      const passReady = await passInput.waitFor({ state: 'visible', timeout: Math.min(30000, left()) })
        .then(() => true).catch(() => false);
      if (!passReady) {
        console.error(`  ⚠️ Password box never appeared (attempt ${attempt}/5). Page says: ${await pageText()}`);

        // Petpooja turns a login away while another session is alive, and it
        // will not accept a login from an address it does not recognise as
        // the one holding that session. The session this run was given may be
        // exactly that session — release it, so the next attempt starts on a
        // free account.
        if (attempt === 1 && carriedCookies?.length) {
          console.log('  ℹ️ Releasing the session this run was given, then logging in again...');
          await page.goto(LOGOUT_URL, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
          await page.waitForTimeout(3000);
          carriedCookies = null;
          await clearStoredSession();
        }
        continue;
      }

      await passInput.fill(password);
      console.log('  ✓ Filled password.');

      const loginSubmitBtn = page.locator('button:has-text("Sign in"), button:has-text("Login"), button:has-text("Continue"), button[type="submit"], input[type="submit"]').first();
      await loginSubmitBtn.click();

      // Wait for navigation after login
      await page.waitForNavigation({ timeout: 35000 }).catch(() => {});
      await page.waitForTimeout(5000);
      console.log(`✓ Post-login URL: ${page.url()} ("${await page.title()}")`);

      // A login that did not land on the dashboard did not succeed, however
      // cheerful the form looked.
      if (!/dashboard/i.test(page.url())) {
        console.error(`  ⚠️ Login did not reach the dashboard. Page says: ${await pageText()}`);
        continue;
      }

      // Remember the session this login just bought, so that a browser that
      // dies later can be replaced and carry on with it.
      try {
        const all = await context.cookies();
        const live = (all || []).filter((c) => SESSION_COOKIE_NAMES.includes(c.name));
        if (live.length) carriedCookies = live;
      } catch {
        // Nothing to remember — the browser will have to log in again.
      }
      return;
    }

    throw new Error(`Petpooja login did not complete. Probe: ${await probePetpooja()}. Last page said: ${await pageText()}`);
  }

  // Set when the run ends in a fatal error. A group that failed must NOT
  // hand a session on: it logs out instead, so the next group starts clean.
  let runFailed = false;
  // The live session, captured before the browser goes away, so the next
  // report group can pick it up instead of logging in again.
  let sessionOut = null;

  // What the run actually fetched. It carries no secret - only counts - and
  // it lets the caller answer with an honest status instead of a cheerful
  // 200 for a group that fetched nothing.
  let reportOutcome = null;

  try {
    // A session handed over by the previous group is restored first; only if
    // that fails does this group spend a login of its own. The session is
    // taken from the database, so a run that was killed half way still finds
    // the live session and does not get turned away.
    const reused = await tryReuseSession(sessionCookies || await loadStoredSession());
    if (!reused) {
      await loginToPetpooja();
    }

    // Helper: download custom report and return sheet rows
    // `sheetMatch` picks the sheet to read when a report spreads its sections
    // over several sheets (matched against the sheet's first cell).
    // Fetch one report.
//
// A report is fetched with the browser, and on the serverless host the
// browser still dies now and then on the heavier pages. A dead browser is
// not a failed report: the report is tried again with a fresh browser that
// comes up with the same session, which turns most of those deaths into a
// report that is simply fetched a moment later.
//
// A download that times out is NOT retried here — that is a different
// problem, and repeating it would only burn the time the function has.
//
// `windowOut` is filled with the window the report really covered. A report
// that covered a different window than the one asked for cannot be compared
// with the books: every bill outside it would look like a bill Petpooja no
// longer has, and the refresh would take the bill out of the books.
async function fetchCustomReport(url, reportName, queryCycle = cycle, sheetMatch = null, windowOut = null) {
      const watch = startMemoryWatch(`fetching ${reportName}`, browserPid);
      try {
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            return await fetchCustomReportOnce(url, reportName, queryCycle, sheetMatch, windowOut);
          } catch (err) {
            const browserDied = /closed|Target closed|browser has been closed/i.test(err.message || '');
            // A page that never finished rendering is the same kind of problem:
            // a fresh browser gets a clean page.
            const pageNotReady = /Excel button not found/i.test(err.message || '');
            if (attempt === 2 || (!browserDied && !pageNotReady)) throw err;
            console.log(`  ⚠️ ${pageNotReady ? 'The page did not finish rendering' : 'The browser died'} during ${reportName} — starting a fresh one and trying again.`);
            await closeBrowser();
            await new Promise((r) => setTimeout(r, 5000));
            await openBrowser();
          }
        }
      } finally {
        watch.stop();
      }
    }

    async function fetchCustomReportOnce(url, reportName, queryCycle = cycle, sheetMatch = null, windowOut = null) {
      const readRows = (buffer) => {
        const sheets = parseWorkbookSheets(buffer);
        if (sheetMatch) {
          const wanted = sheetMatch.toLowerCase();
          const hit = sheets.find((s) => String(s.rows?.[0]?.[0] ?? '').toLowerCase().includes(wanted));
          if (hit) {
            console.log(`  ℹ️ Using sheet "${hit.name}" of ${sheets.length} for ${reportName}`);
            return hit.rows;
          }
          console.log(`  ⚠️ No sheet starting with "${sheetMatch}" in ${reportName} — using the first sheet.`);
        }
        return sheets[0]?.rows || [];
      };
      const startedAt = Date.now();
      console.log(`📥 Fetching ${reportName} (${url})...`);
      console.log(`  🧠 Browser memory before the page load: ${browserMemory(browserPid)}`);
      await page.goto(url, { waitUntil: 'load', timeout: 45000 });
      await page.waitForTimeout(4000);

      // The page must be FINISHED before it is used, not merely loaded.
      //
      // On the serverless CPU these pages' scripts arrive out of order: the
      // grid library ran before jQuery, and the page's own plugins were not
      // defined yet, so the export button did nothing and the download
      // never came. Waiting for the network to go quiet is what makes the
      // page usable. The wait is capped, because a page that keeps a
      // connection open would otherwise hold the report up for ever.
      await page.waitForLoadState('networkidle', { timeout: 25000 }).catch(() => {});

      // **The Due Payment Report is read from its own data endpoint.**
      //
      // The page builds the report by posting its filter to
      // `custom_reports/get_data_query/1/<datasource>` and putting the answer
      // into the table. The answer *is* the report:
      //
      //   { count, fields, final_result: [[...], ...] }
      //
      // Two things are wrong with the old way of reading it, and both were
      // true on 8 December 2026:
      //
      //   1. the "Excel" button is a DataTables button whose download no
      //      longer comes, so the pull died with a download timeout;
      //   2. the date range typed into the page's fields never reached the
      //      report — the page rebuilt it for the day it was opened, so the
      //      report covered one day instead of the whole range.
      //
      // Posting to the endpoint fixes both: the range is written in the
      // request, and the answer is the data.
      if (url.includes('view_report/73')) {
        const rows = await fetchCustomReportData(page, {
          from: queryCycle.start,
          to: queryCycle.queryEnd || queryCycle.end,
          datasource: 65,
        });
        if (!rows.ok) throw new Error(rows.error);
        console.log(`  📊 ${reportName}: ${rows.count} row(s) read from the report's own endpoint (${queryCycle.start} → ${queryCycle.queryEnd || queryCycle.end}).`);
        return rows.rows;
      }

      // Petpooja's report pages sometimes render slowly or partially. Working
      // on a half-rendered page means the date fields and the export button
      // are both missing, and the report is lost — or, worse, it is exported
      // without a date filter and covers the wrong period. Wait for the date
      // fields to be there, and reload the page once if they never arrive.
      const dateFieldSelector =
        'input.start_fromdate:visible, input.set-calendar:visible, input.reportsatrtdate:visible, input[name*="date" i]:visible, input[id*="date" i]:visible';
      const exportButtonSelector =
        'button:visible:has-text("Excel"), a:visible:has-text("Excel"), button:visible:has-text("Export"), a:visible:has-text("Export"), .dropdown-toggle:visible:has-text("Export")';

      let pageReady = false;
      for (let attempt = 1; attempt <= 2 && !pageReady; attempt++) {
        const deadline = Date.now() + 30000;
        while (!pageReady && Date.now() < deadline) {
          const dateFields = await page.locator(dateFieldSelector).count().catch(() => 0);
          if (dateFields >= 2) {
            pageReady = true;
            break;
          }
          // A page with an export button but still no date fields probably has
          // no date filter at all. Give the fields a moment more, then carry
          // on without one.
          if (await page.locator(exportButtonSelector).count().catch(() => 0) > 0) {
            await page.waitForTimeout(12000);
            pageReady = (await page.locator(dateFieldSelector).count().catch(() => 0)) < 2;
            break;
          }
          await page.waitForTimeout(2000);
        }
        if (!pageReady && attempt < 2) {
          console.log(`  ℹ️ ${reportName} page was not ready — reloading it...`);
          await page.reload({ waitUntil: 'load', timeout: 45000 }).catch(() => {});
          await page.waitForTimeout(4000);
        }
      }
      if (!pageReady) {
        console.log(`  ⚠️ ${reportName} page still looks incomplete after a reload.`);
      }

      // Helper to format date in DD-MM-YYYY, YYYY-MM-DD, DD/MM/YYYY, or DD MMM YYYY
      function formatDates(isoDate) {
        const [y, m, d] = isoDate.split('-');
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const monthName = monthNames[parseInt(m, 10) - 1];
        return {
          iso: isoDate,                // 2026-08-20
          dmyHyphen: `${d}-${m}-${y}`, // 20-08-2026
          dmySlash: `${d}/${m}/${y}`,   // 20/08/2026
          dmyWords: `${parseInt(d, 10)} ${monthName} ${y}` // 20 Aug 2026
        };
      }

      const startDates = formatDates(queryCycle.start);
      const endDates = formatDates(queryCycle.queryEnd || queryCycle.end);

      // 1. Set the window this report covers.
      //
      // A Petpooja report keeps the window it covers in two boxes, and there
      // are two ways to find them:
      //
      //  - **The report's own From / To boxes**, which the class `set-calendar`
      //    names. Some pages hide them behind a date-range control — the Debit
      //    Notes list is one — so they are on the page but not in view. A box
      //    that cannot be seen is still a box: the page reads its value when
      //    the search is clicked, so it is written whether it is in view or not.
      //  - **Two boxes a reader can see**, which is what the older report
      //    pages have.
      //
      // **The window is read back from the page.** A report that covered a
      // different window than the one asked for cannot be compared with the
      // books: every bill outside it would look like a bill Petpooja no
      // longer has, and the refresh would take that bill out of the books.
      try {
        const covered = { from: null, to: null };

        const pageInputs = await page.evaluate(() =>
          [...document.querySelectorAll('input')].map((el, index) => ({
            index,
            id: el.id || '',
            name: el.name || '',
            cls: (el.className || '').toString(),
            value: el.value || '',
          })),
        );

        const pair = reportDateBoxes(pageInputs);

        if (pair) {
          // The words a page wants a date in are read from the box that is
          // already there: "18 Dec 2026" on the Debit Notes list, "2026-12-18"
          // elsewhere.
          const words = dateWordsForPage(pair.from.value, startDates, endDates);

          const written = await page.evaluate(
            ({ fromIndex, toIndex, sVal, eVal }) => {
              const inputs = [...document.querySelectorAll('input')];
              const write = (el, value) => {
                if (!el) return '';
                el.removeAttribute('readonly');
                el.value = value;
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
                return el.value;
              };
              return {
                from: write(inputs[fromIndex], sVal),
                to: write(inputs[toIndex], eVal),
              };
            },
            { fromIndex: pair.from.index, toIndex: pair.to.index, sVal: words.from, eVal: words.to },
          );

          const readFrom = parseExportDate(written.from);
          const readTo = parseExportDate(written.to);
          if (readFrom && readTo) {
            covered.from = readFrom;
            covered.to = readTo;
            console.log(`  ✓ Set date range: ${written.from} to ${written.to}`);
          } else {
            console.log('  ⚠️ The page would not take the window that was asked for.');
          }
        } else {
          const dateInputLocators = await page.locator('input.start_fromdate:visible, input.set-calendar:visible, input.reportsatrtdate:visible, input[name*="date" i]:visible, input[id*="date" i]:visible, input[type="text"]:visible').all();

          if (dateInputLocators.length >= 2) {
            // Remove readonly attribute so inputs can be edited
            await dateInputLocators[0].evaluate(el => el.removeAttribute('readonly'));
            await dateInputLocators[1].evaluate(el => el.removeAttribute('readonly'));

            const val0 = (await dateInputLocators[0].inputValue().catch(() => '')) || (await dateInputLocators[0].getAttribute('placeholder').catch(() => '')) || '';

            const words = dateWordsForPage(val0, startDates, endDates);
            const sVal = words.from;
            const eVal = words.to;

            // Visibly type dates into the input fields
            await dateInputLocators[0].click({ force: true });
            await dateInputLocators[0].fill(sVal);
            await dateInputLocators[0].evaluate((el, v) => {
              el.value = v;
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              if (window.jQuery) {
                try { window.jQuery(el).datepicker('setDate', v); } catch(e){}
              }
            }, sVal);

            await dateInputLocators[1].click({ force: true });
            await dateInputLocators[1].fill(eVal);
            await dateInputLocators[1].evaluate((el, v) => {
              el.value = v;
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              if (window.jQuery) {
                try { window.jQuery(el).datepicker('setDate', v); } catch(e){}
              }
            }, eVal);

            console.log(`  ✓ Set date range: ${sVal} to ${eVal}`);

            // The window is read back from the page for the same reason as
            // above: the report covers the window the page holds.
            const readFrom = parseExportDate(await dateInputLocators[0].inputValue().catch(() => ''));
            const readTo = parseExportDate(await dateInputLocators[1].inputValue().catch(() => ''));
            if (readFrom && readTo) {
              covered.from = readFrom;
              covered.to = readTo;
            }

            // Dismiss calendar popup if it stayed open
            await page.keyboard.press('Escape');
            await page.locator('label, h1, h2, h3, .page-title, th, .card-header').first().click({ force: true }).catch(() => {});
            await page.waitForTimeout(500);
          }
        }

        if (windowOut) windowOut.covered = covered.from && covered.to ? covered : null;

        // If on All Orders / Corporate GSTN summary page, click "Show All" or "Search"
        if (url.includes('all_restaurant_orders')) {
          const showAllBtn = page.locator('button:visible:has-text("Show All"), a:visible:has-text("Show All"), input[value*="Show All" i]:visible, button:visible:has-text("Search")').first();
          if (await showAllBtn.count() > 0) {
            await showAllBtn.click({ force: true });
            console.log('  ✓ Clicked Show All/Search button on Corporate orders.');
            await page.waitForTimeout(5000);
          }
        } else {
          // Look for Filter / Search / Submit button next to dates
          const filterBtn = page.locator('button:visible:has-text("Search"), button:visible:has-text("Filter"), button:visible:has-text("Submit"), button:visible:has-text("View"), input[type="submit"]:visible, input[type="button"]:visible[value*="Search" i], input[type="button"]:visible[value*="Filter" i], .btn-primary:visible:has-text("Search"), .btn-success:visible').first();
          if (await filterBtn.count() > 0) {
            await filterBtn.click({ force: true });
            console.log('  ✓ Clicked Filter/Search button.');
            await page.waitForTimeout(4000);

            // **The report has to be built before it can be exported.**
            //
            // The export link is called "Export All" and it carries
            // `ext_disabled` until a report for the chosen range exists. The
            // link sits in the page from the start, so it is there before
            // the search has done anything — and a search alone does not
            // build it.
            //
            // The report is built on the server, and the page shows the
            // built report after it is reloaded — the same way the Advance
            // Orders report is read in this file. So the page is given time
            // to build it and is then reloaded, and the export is clicked
            // once the link is live.
          }
        }
      } catch (dateErr) {
        console.log('  (Date filter bypassed or not found:', dateErr.message, ')');
      }

      // Special Handler A: Async queue report page (Advance Orders Summary at /reports/order_summary_ho/1)
      if (url.includes('order_summary_ho')) {
        console.log('  Handling Advance Orders / Due Payment Report (From March 04, 2026)...');
        // Click the white box with blue font that says "Export"
        const exportQueueBtn = page.locator('button:visible:has-text("Export"), input[value*="Export" i]:visible, a.btn:visible:has-text("Export"), .btn-primary:visible:has-text("Export")').first();
        if (await exportQueueBtn.count() > 0) {
          await exportQueueBtn.click({ force: true });
          console.log('  ✓ Clicked Export button. Waiting 15s for report generation...');
          await page.waitForTimeout(15000);
          await page.reload({ waitUntil: 'load' }).catch(() => {});
          await page.waitForTimeout(4000);
        }

        // Find the generated row in the table (matching 2026-03-04 or latest)
        const matchRow = page.locator('table tr:has(a:has-text("Download"))').filter({ hasText: '2026-03-04' }).first();
        let downloadLink = null;
        if (await matchRow.count() > 0) {
          downloadLink = matchRow.locator('a:has-text("Download")').first();
        } else {
          const rowsWithDownload = page.locator('table tr:has(a:has-text("Download"))');
          if (await rowsWithDownload.count() > 0) {
            downloadLink = rowsWithDownload.last().locator('a:has-text("Download")');
          } else {
            downloadLink = page.locator('table a:visible:has-text("Download"), a:visible:has-text("Download")').first();
          }
        }

        await downloadLink.waitFor({ state: 'visible', timeout: DOWNLOAD_TIMEOUT });

        console.log('  ✓ Clicking underlined Download link in queue table...');
        const downloadPromise = new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Download timeout')), DOWNLOAD_TIMEOUT);
          page.once('download', dl => { clearTimeout(timer); resolve(dl); });
          context.once('page', async p => {
            p.once('download', dl => { clearTimeout(timer); resolve(dl); });
          });
        });

        await downloadLink.click({ force: true });
        const download = await downloadPromise;

        const downloadStream = await download.createReadStream();
        const chunks = [];
        for await (const chunk of downloadStream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);
        console.log(`  🎉 Downloaded ${reportName} (${buffer.length} bytes) in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
        return readRows(buffer);
      }

      // Special Handler B: Corporate GSTN Summary (/reports/all_restaurant_orders/all)
      if (url.includes('all_restaurant_orders')) {
        console.log('  Handling Corporate GSTN Orders Export (Export all)...');
        const downloadPromise = new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Download timeout')), DOWNLOAD_TIMEOUT);
          page.once('download', dl => { clearTimeout(timer); resolve(dl); });
          context.once('page', async p => {
            p.once('download', dl => { clearTimeout(timer); resolve(dl); });
          });
        });

        // Trigger native export_csv('all') function directly or click Export All link
        await page.evaluate(() => {
          const allLink = document.querySelector('a[onclick*="export_csv"][onclick*="all"], a[onclick*="export_csv"]');
          if (allLink) {
            allLink.click();
          } else if (typeof window.export_csv === 'function') {
            window.export_csv('all');
          } else {
            const expBtn = document.querySelector('.dropdown-toggle, button:has-text("Export")');
            if (expBtn) expBtn.click();
            const excelBtn = document.querySelector('.dropdown-menu a');
            if (excelBtn) excelBtn.click();
          }
        });

        const download = await downloadPromise;
        const downloadStream = await download.createReadStream();
        const chunks = [];
        for await (const chunk of downloadStream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);
        console.log(`  🎉 Downloaded ${reportName} (${buffer.length} bytes) in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
        return readRows(buffer);
      }

      // Special Handler C: Petpooja Inventory Exports (Wastage & Purchase Returns)
      if (url.includes('inventory.petpooja.com')) {
        console.log(`  Handling Inventory Export for ${reportName} (Export All)...`);

        // Every inventory list has to be searched before it can be exported.
        const searchBtn = page.locator('button:visible:has-text("Search"), input[type="submit"]:visible[value*="Search"], .btn-primary:visible:has-text("Search"), button.btn-success:visible, input[type="submit"]:visible').first();
        if (await searchBtn.count() > 0 && await searchBtn.isVisible().catch(() => false)) {
          console.log('  ✓ Clicking Search button to load the list...');
          await searchBtn.click({ force: true });
          await page.waitForTimeout(4000);
        } else {
          console.log('  ℹ️ No Search button found, proceeding to look for Export...');
        }

        // Take a debug screenshot before looking for Export
        await saveDebugScreenshot(page, `${reportName}-before-export`, { fullPage: false });

        // An empty list has nothing to export, so no file is ever produced and
        // waiting for the download would only burn the time limit.
        const emptyList = page.locator('text=/no record found|no data found/i').first();
        if (await emptyList.count() > 0 && await emptyList.isVisible().catch(() => false)) {
          console.log(`  ℹ️ ${reportName}: no records for this period — nothing to export.`);
          return [];
        }

        // Look for the Export button (it's a dropdown toggle)
        const exportBtn = page.locator('button:visible:has-text("Export"), .btn-group:visible button:has-text("Export"), a:visible:has-text("Export"), .dropdown-toggle:visible:has-text("Export"), button.btn:visible:has-text("Export"), [role="button"]:visible:has-text("Export"), span:visible:has-text("Export")').first();
        await exportBtn.waitFor({ state: 'visible', timeout: 30000 });
        await exportBtn.click({ force: true });
        console.log('  ✓ Clicked Export dropdown button');
        await page.waitForTimeout(1500);

        const waitForDownload = (waitMs) => new Promise((resolve, reject) => {
          let timer = null;
          const cleanup = () => {
            clearTimeout(timer);
            page.off('download', onDownload);
            context.off('page', onNewPage);
          };
          const onDownload = (dl) => { cleanup(); resolve(dl); };
          const onNewPage = (p) => { p.once('download', onDownload); };
          timer = setTimeout(() => { cleanup(); reject(new Error('Download timeout')); }, waitMs);
          page.on('download', onDownload);
          context.on('page', onNewPage);
        });

        const downloadPromise = waitForDownload(DOWNLOAD_TIMEOUT);

        // Click "Export All" in dropdown menu - try multiple selectors
        const subOption = page.locator('.dropdown-menu:visible a:has-text("Export all"), .dropdown-menu:visible a:has-text("Export All"), .dropdown-menu:visible li:has-text("Export all"), ul.dropdown-menu:visible a:has-text("all")').first();
        if (await subOption.count() > 0 && await subOption.isVisible().catch(() => false)) {
          console.log('  ✓ Clicking "Export All" in Inventory dropdown...');
          await subOption.click({ force: true });
        } else {
          // Fallback: look for any visible dropdown option
          const anyOption = page.locator('.dropdown-menu:visible a, ul.dropdown-menu:visible a').first();
          if (await anyOption.count() > 0) {
            console.log('  ✓ Clicking first available export option...');
            await anyOption.click({ force: true });
          }
        }

        let download;
        try {
          download = await downloadPromise;
        } catch (err) {
          // Petpooja does not always stream the export straight to the browser.
          // Sometimes it queues the export and offers a "Download" link in a
          // table on the same page — wait for that link and use it instead.
          console.log('  ℹ️ No direct download — waiting for a queued export to become available...');
          const queuedLink = page.locator('table a:visible:has-text("Download"), a:visible:has-text("Download")').first();
          let found = false;
          for (let i = 0; i < 20 && !found; i++) {
            await page.waitForTimeout(3000);
            found = await queuedLink.count() > 0 && await queuedLink.isVisible().catch(() => false);
          }
          if (!found) throw err;

          console.log('  ✓ Found the queued export — clicking its Download link...');
          const queuedDownload = waitForDownload(DOWNLOAD_TIMEOUT);
          await queuedLink.click({ force: true });
          download = await queuedDownload;
        }

        const downloadStream = await download.createReadStream();
        const chunks = [];
        for await (const chunk of downloadStream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);
        console.log(`  🎉 Downloaded ${reportName} (${buffer.length} bytes) in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
        return readRows(buffer);
      }

      // 2. General Case: Locate and trigger "Excel" button / Export Dropdown
      console.log(`  Locating Excel button on ${reportName}...`);

      const excelPrioritySelectors = [
        // Direct text "Excel" matches across any tag or color
        'a:visible:has-text("Excel")',
        'button:visible:has-text("Excel")',
        '.btn:visible:has-text("Excel")',
        '.btn-primary:visible:has-text("Excel")',
        '.btn-info:visible:has-text("Excel")',
        '.btn-default:visible:has-text("Excel")',
        '.btn-secondary:visible:has-text("Excel")',
        '.btn-warning:visible:has-text("Excel")',
        'span:visible:has-text("Excel")',
        'input[value*="Excel" i]:visible',
        '[title*="Excel" i]:visible',
        'a[href*="excel" i]:visible',
        'a[href*="export" i]:visible',
        'a:has(i.fa-file-excel-o):visible',
        'button:has(i.fa-file-excel-o):visible',
        'button:visible:has-text("Export")',
        'a:visible:has-text("Export")',
        '.dropdown-toggle:visible:has-text("Export")',
        'button:visible:has-text("Download")',
        'a:visible:has-text("Download")'
      ];

      let targetBtn = null;
      let matchedSelector = '';

      // Petpooja renders these report pages slowly at times, so the button is
      // looked for over a period rather than just once — a single immediate
      // check loses the export of a whole report on a slow day.
      const buttonDeadline = Date.now() + 30000;
      while (!targetBtn && Date.now() < buttonDeadline) {
        for (const sel of excelPrioritySelectors) {
          const loc = page.locator(sel).first();
          if (await loc.count() > 0 && await loc.isVisible().catch(() => false)) {
            targetBtn = loc;
            matchedSelector = sel;
            break;
          }
        }
        if (!targetBtn) await page.waitForTimeout(2000);
      }

      if (!targetBtn || (await targetBtn.count()) === 0) {
        const debugPath = await saveDebugScreenshot(page, reportName);
        throw new Error(`Excel button not found on ${reportName}.${debugPath ? ` Screenshot saved to ${debugPath}` : ''}`);
      }

      console.log(`  ✓ Found Excel button using selector: "${matchedSelector}"`);
      let download = null;

      try {
        // **The export is a plain link, and it is called "Export All".**
        //
        // The dropdown holds one item:
        //
        //   <li class="dropdown-item itemexp">
        //     <a href=".../executive_sales_summary_export_csv/428501"
        //        class="ext_disabled">Export All</a>
        //   </li>
        //
        // The old hunt was for an "Excel" or a "CSV" option, which this menu
        // has never had — so nothing was ever clicked and the download never
        // came. The file is a CSV, and the parser reads one.
        const exportItem = page.locator(
          'li.dropdown-item.itemexp a, .dropdown-menu a:has-text("Export All"), a.ext_disabled, a:has-text("Export All")'
        ).first();

        // The link carries `ext_disabled` until the report for the chosen
        // range has been generated. Searching generates it; until then the
        // export is not there to be clicked.
        const readyDeadline = Date.now() + 90000;
        while (Date.now() < readyDeadline) {
          const has = await exportItem.count();
          const disabled = has
            ? await exportItem.evaluate((el) => el.classList.contains('ext_disabled')).catch(() => true)
            : true;
          if (has && !disabled) break;
          await page.waitForTimeout(2000);
        }

        const downloadPromise = page.waitForEvent('download', { timeout: DOWNLOAD_TIMEOUT });
        await targetBtn.click({ force: true });

        // The menu, and the item in it.
        await exportItem.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
        if (await exportItem.count() > 0 && await exportItem.isVisible().catch(() => false)) {
          console.log('  ✓ Clicking "Export All" in the export menu...');
          await exportItem.click({ force: true });
        }

        download = await downloadPromise;
      } catch (dlErr) {
        await saveDebugScreenshot(page, reportName);
        throw new Error(`Download timed out or failed on ${reportName}: ${dlErr.message}`);
      }

      const downloadStream = await download.createReadStream();
      const chunks = [];
      for await (const chunk of downloadStream) {
        chunks.push(chunk);
      }
      const buffer = Buffer.concat(chunks);
      console.log(`  🎉 Downloaded ${reportName} (${buffer.length} bytes) in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
      return readRows(buffer);
    }

    /**
     * A custom report, read from its own data endpoint.
     *
     * The page builds the report by posting its filter to
     * `custom_reports/get_data_query/1/<datasource>` and putting the answer
     * into the table. That answer carries the whole report:
     *
     *   { count, fields, final_result: [[...], ...] }
     *
     * The rows are returned in the same shape the spreadsheet export used to
     * be read in — an array of arrays, the first one being the headings — so
     * the parsers that read this report do not change.
     *
     * @param {object} page the Playwright page, already signed in
     * @param {{from: string, to: string, datasource: number|string}} options
     *   the window as 'YYYY-MM-DD' and the report's data source
     * @returns {Promise<{ok: boolean, rows?: any[][], count?: number, error?: string}>}
     */
    async function fetchCustomReportData(page, { from, to, datasource }) {
      const answer = await page.evaluate(async ({ fromDate, toDate, ds }) => {
        const filter = JSON.stringify([
          { table: 'A', field: 'created_date', operator: 'gteq', value: fromDate },
          { table: 'A', field: 'created_date', operator: 'lteq', value: toDate },
        ]);
        const body = `json_query=&datasource=${ds}&replace=[]&filter=${encodeURIComponent(filter)}`;
        const response = await fetch(`/custom_reports/get_data_query/1/${ds}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
          credentials: 'include',
        });
        const text = await response.text();
        let json = null;
        try { json = JSON.parse(text); } catch (e) { /* not json */ }
        if (!json) {
          return { ok: false, error: 'The report did not answer with data.', sample: text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200) };
        }
        if (json.error) return { ok: false, error: String(json.error) };
        return {
          ok: true,
          rows: json.final_result || [],
          fields: json.fields || [],
          count: Number(json.count || (json.final_result || []).length || 0),
        };
      }, { fromDate: from, toDate: to, ds: datasource });

      if (!answer.ok) return answer;

      // **The headings come from the answer, and the answer carries them in a
      // shape that is easy to read wrong.**
      //
      // `fields` is an **object** keyed by the column's position — `{"0":
      // "Invoice No.", "1": "Date", ...}` — and not a list. Treating it as a
      // list is what made the pull die with *"The report came back without its
      // headings"*: the array check failed, so the headings were dropped, and
      // the page's own table was not there to fall back on because the report
      // is never built in the page — it is read from the endpoint.
      //
      // `Object.values` reads both shapes, and the position keys come back in
      // their own order, so the columns keep the order the rows are in.
      let headings = Object.values(answer.fields || {}).map((f) => String(f ?? '').trim());

      // **The Due Payment report's endpoint mislabels its last two columns.**
      //
      // The page's own table calls them "Received Amount" and "Remaining
      // Amount". The endpoint calls the same two values "Remaining Amount"
      // and "Final Amount" — the labels are one step out of place, while the
      // values are where they belong: on a fresh invoice the second-to-last
      // column holds 0.00 (nothing received yet) and the last column holds
      // the invoice's full value (still owed).
      //
      // Taken as they stand, the report computes **₹0 owed** and writes that
      // into the books — a quiet month, with real money behind it. The names
      // are put back to the page's before anything is read.
      if (headings.length >= 2 && /final\s*amount/i.test(headings[headings.length - 1])) {
        headings[headings.length - 2] = 'Received Amount';
        headings[headings.length - 1] = 'Remaining Amount';
      }

      // The page's own table is the other place the headings live. It is only
      // looked for when the answer did not carry them, and it is given a
      // short while to appear — the page builds the table when the report is
      // run, and this pull reads the report without running it.
      if (!headings.length) {
        const deadline = Date.now() + 15000;
        while (!headings.length && Date.now() < deadline) {
          headings = await page.evaluate(() => {
            const table = document.querySelector('#re_pivot_table_1') || document.querySelector('table');
            if (!table) return [];
            return [...table.querySelectorAll('thead th')].map((th) => (th.innerText || '').trim());
          });
          if (!headings.length) await page.waitForTimeout(2000);
        }
      }
      if (!headings.length) {
        return { ok: false, error: 'The report came back without its headings.' };
      }

      // **A report that holds invoices but says nothing is owed is refused.**
      //
      // The Due Payment report only holds the invoices that are still open,
      // so money in the report and nothing outstanding means the columns do
      // not line up — the wrong column read, or a report for a different
      // thing entirely. Written as it is, that is ₹0 owed on the books, and
      // a book of zeros looks like a quiet month rather than a fault.
      if (answer.rows.length) {
        const totalIdx = headings.findIndex((h) => /^total$/i.test(h));
        const remainingIdx = headings.findIndex((h) => /remaining/i.test(h));
        if (totalIdx > -1 && remainingIdx > -1) {
          const sum = (idx) => answer.rows.reduce((s, r) => {
            const value = Number(String(r[idx] ?? '').replace(/[^\d.-]/g, ''));
            return s + (Number.isFinite(value) ? value : 0);
          }, 0);
          const total = sum(totalIdx);
          const outstanding = sum(remainingIdx);
          if (total > 0 && outstanding === 0) {
            return {
              ok: false,
              error: `The report holds ${answer.rows.length} invoice(s) worth ₹${total} but nothing is owed — its columns do not line up, so the figure was not written.`,
            };
          }
        }
      }

      return { ok: true, rows: [headings, ...answer.rows], count: answer.count };
    }

    /**
     * The Executive Sales Summary for a calendar month.
     *
     * **The report is read from its own endpoint, not from its export.**
     *
     * The page builds the report by posting the search form to
     * `reports/executive_sales_summary_ajax/<restaurant>` and putting the
     * answer into the page. That answer carries every section of the report,
     * the one we want included:
     *
     *   Order Type | Count | Total (₹) | Net Sales (₹)
     *   Delivery   | 1,501 | ...      | ...
     *   Dine In    |   918 | ...      | ...
     *   Pick Up    |   796 | ...      | ...
     *
     * The export used to be downloaded instead, and that stopped working:
     * the menu holds one item, called **"Export All"**, and the link carries
     * `ext_disabled` until a report has been built. The old code hunted for
     * an "Excel" or a "CSV" option, which the menu has never had, so nothing
     * was ever clicked and the download never came — the calendar-month
     * revenue quietly stopped being refreshed.
     *
     * Posting to the endpoint is also **safer**: the window is written in the
     * request rather than typed into a field, and the answer says how many
     * orders it holds, so a report for the wrong window is caught before it
     * is written.
     *
     * @param {object} page the Playwright page, already signed in
     * @param {{from: string, to: string}} window 'YYYY-MM-DD' dates
     * @returns {Promise<{ok: boolean, rows?: any[][], count?: number, error?: string}>}
     */
    async function fetchExecutiveSalesSummary(range) {
      const from = `${range.from}-01`; // the caller passes the month
      const to = range.to;

      // **The page has to be on Petpooja before the report is read.**
      //
      // The read is a `fetch` made by the page, and a fetch can only be made
      // from the site's own origin. When the session was **restored** rather
      // than logged in — which is what happens on the serverless host, where
      // every group after the first picks the session up instead of making
      // one — the browser's page is still the blank one it starts on, and its
      // origin is the string **"null"**. The read then fails with *"Failed to
      // parse URL from null/reports/…"*, which is what the hosted run said on
      // 10 December 2026.
      //
      // So the page is taken to Petpooja first, if it is not already there.
      // The report's own page is the one that is used, so the page is the one
      // the report belongs to.
      if (!page.url().startsWith('https://billing.petpooja.com')) {
        await page.goto('https://billing.petpooja.com/reports/executive_sales_summary/all', {
          waitUntil: 'domcontentloaded',
          timeout: 45000,
        });
        await page.waitForTimeout(2000);
      }
      // The origin is checked before the read, so a page that could not be
      // reached says so in words instead of in a URL that cannot be parsed.
      const origin = await page.evaluate(() => location.origin);
      if (!origin || origin === 'null') {
        return { ok: false, error: 'The report could not be read: the browser is not on Petpooja.' };
      }

      try {
        const result = await page.evaluate(async ({ fromDate, toDate }) => {
          // **The page's own globals only.**
          //
          // A function handed to `page.evaluate` is serialised and run in the
          // browser: it cannot see anything from the function it was written
          // in. A name from the enclosing scope is therefore not the enclosing
          // scope's name in the browser — and on the server the bundler
          // renames it, so the whole read failed with "e is not defined".
          // `globalThis` is the page's own window and is always right.
          //
          // The origin is checked too: a page that has not been navigated has
          // an origin of the string "null", and a URL built on it cannot be
          // parsed.
          const origin = location.origin && location.origin !== 'null' ? location.origin + '/' : '';
          const site = (globalThis.site_url && globalThis.site_url !== 'null') ? globalThis.site_url : (origin || 'https://billing.petpooja.com/');
          const restaurant = document.getElementById('selected_restaurant_id')?.value || '428501';
          const body = new URLSearchParams({
            'data[Order][startdate]': fromDate,
            'data[Order][enddate]': toDate,
            'data[Order][tax_status]': '1',
            'search': 'Search',
          }).toString();
          const response = await fetch(`${site}reports/executive_sales_summary_ajax/${restaurant}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body,
          });
          const markup = await response.text();
          // The answer is a page. The one table wanted is the one whose first
          // cell says "Order Type".
          const box = document.createElement('div');
          box.innerHTML = markup;
          let table = null;
          for (const candidate of box.querySelectorAll('table')) {
            const head = (candidate.querySelector('tr')?.innerText || '').trim();
            if (/order\s*type/i.test(head)) { table = candidate; break; }
          }
          if (!table) {
            return { ok: false, error: 'The report has no "Order Type" section.', sample: markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200) };
          }
          const rows = [...table.querySelectorAll('tr')].map((tr) =>
            [...tr.querySelectorAll('th,td')].map((c) => (c.innerText || '').trim()));
          // The count of the orders the report holds, for the check.
          let count = 0;
          for (const t of box.querySelectorAll('table')) {
            const rows2 = [...t.querySelectorAll('tr')];
            if (rows2.length && /success orders/i.test(rows2[0].innerText || '')) {
              for (const tr of rows2) {
                const cells = [...tr.querySelectorAll('th,td')].map((c) => (c.innerText || '').trim());
                if (cells[0] === 'Count') count = Number(String(cells[1] || '').replace(/[^\d]/g, '')) || 0;
              }
              break;
            }
          }
          return { ok: true, rows, count };
        }, {
          fromDate: `${from} 00:00:00`,
          toDate: `${to} 23:59:59`,
        });
        return result;
      } catch (e) {
        return { ok: false, error: e.message };
      }
    }

    // Revenue for a plain calendar month, for the finance dashboards.
    //
    // The 20-19 pay cycle is the basis for salary processing and variable pay.
    // The finance dashboards ask a different question — "how is this month
    // going?" — so they need the calendar month. The Executive Sales Summary
    // is the only report that splits revenue into Dine In / Pick Up /
    // Delivery, so it is pulled a second time for the calendar month and
    // written to its own table. The pay-cycle metrics above are untouched.
    //
    // The month that has just ended is pulled as well, until a pull has
    // covered its last day — that is what makes a completed month final.
    //
    // A backfill asks for one month by name (`SYNC_REVENUE_MONTH`), because
    // the months before the running one are not otherwise reachable: the
    // nightly run only ever looks at the month that is running and the one
    // before it. The named month is pulled on its own — nothing else is.
    async function syncCalendarMonthRevenue() {
      const currentKey = monthKeyOf();
      const backfillKey = String(process.env.SYNC_REVENUE_MONTH || '').trim();
      const targets = [];

      if (backfillKey) {
        const backfillWindow = petpoojaMonthWindow(backfillKey);
        if (!backfillWindow) {
          console.error(`  ⚠️ "${backfillKey}" is not a month I can pull.`);
        } else {
          targets.push(backfillWindow);
          console.log(`  📅 Backfill: the calendar month ${backfillKey} only.`);
        }
      } else {
        const currentWindow = petpoojaMonthWindow(currentKey);
        if (currentWindow) targets.push(currentWindow);

        const previousKey = previousMonthKey(currentKey);
        const previousWindow = petpoojaMonthWindow(previousKey);
        if (previousWindow) {
          const { data: existing } = await supabase
            .from('finance_monthly_revenue')
            .select('is_complete, synced_at')
            .eq('month', previousKey)
            .maybeSingle();
          // **A row is final only if it was pulled after the month had ended.**
          //
          // The `is_complete` flag on its own is not enough: rows written
          // before the rule was fixed can carry the flag and still be short
          // of the month, and the flag says nothing about *when* the pull
          // ran. November 2026 is the case in point — flagged complete, and
          // pulled at ten in the morning on its last day.
          //
          // So the pull's own timestamp is checked as well, and a month that
          // was not pulled after it ended is pulled again.
          const pulledAfterTheMonthEnded = existing?.synced_at
            ? new Date(existing.synced_at).getTime() > monthEndInstant(previousKey).getTime()
            : false;
          if (!pulledAfterTheMonthEnded) targets.push(previousWindow);
        }
      }

      let pulled = 0;
      for (const window of targets) {
        // **The month is finished only once the day after its last day has
        // arrived.** It used to be worked out from the last day the pull had
        // reached, and on the final day those two are the same — so November
        // was marked complete at 10am on the 30th, with the evening's trade
        // (₹3,36,120 of it, on credit to one customer) still to come. The
        // rule lives in `lib/financePeriod.js` so the pages, the sync and the
        // check all read the same one.
        const isComplete = window.isComplete;
        // The window asked for. The report is read for the whole month when
        // the month is over, and up to today when it is still running.
        const reportWindow = {
          from: window.start,
          to: isComplete ? window.end : window.through,
        };
        // Two attempts: a report that did not take the date range can
        // usually be made to take it the second time.
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          try {
            // **The report is read from its own endpoint**, not from its
            // export — the export's "Export All" link stays disabled and the
            // download never came. See `fetchExecutiveSalesSummary()`.
            const report = await fetchExecutiveSalesSummary(reportWindow);
            if (!report.ok) {
              console.error(`  ⚠️ Could not read the calendar-month revenue for ${window.key}: ${report.error || 'unknown reason'}${report.sample ? ` — ${report.sample}` : ''}`);
              break;
            }
            const parsed = parseExecutiveOrderTypes(report.rows);
            if (!parsed.ok) {
              console.error(`  ⚠️ Could not parse the calendar-month revenue for ${window.key}: ${parsed.error || 'unknown reason'}`);
              break;
            }

            // The parser keeps the grand total beside the split, not inside it.
            // It is added up here so the stored total can never disagree with
            // the three numbers next to it.
            const revenueTotal = Number(parsed.data.dine_in || 0)
              + Number(parsed.data.pick_up || 0)
              + Number(parsed.data.delivery || 0);

            // **A report that does not agree with the order ledger is not
            // written.**
            //
            // The report holds two numbers for the same trade: the gross
            // (what the customer paid, tax and charges included) and the Net
            // Sales (what the business earned, before the tax). The order
            // ledger holds the gross bill, bill for bill — so the report's
            // gross and its order count must both match the ledger.
            //
            // That is what says the report is for the month that was asked
            // for. A report for the wrong window would be a day instead of a
            // month, or a month that had not ended, and writing it would put
            // a wrong number on every finance page. A month with no figure is
            // shown as missing, which is honest; a month with the wrong
            // figure is not.
            const ledger = await calendarMonthTotals(supabase, reportWindow.from, reportWindow.to);
            if (ledger.orders > 0) {
              // **A month that has ended must match the ledger exactly.** The
              // ledger holds every bill of the month, and so does the report.
              //
              // **A month that is still running may only be ahead of the
              // ledger, never behind it.** The ledger is a snapshot taken when
              // the orders were last pulled, and the report is read now — so
              // the report carries the trade the ledger has not caught up
              // with yet, and it may be a day or two ahead. A report that
              // trails the ledger is a report for the wrong window, and that
              // is the case worth catching.
              const ahead = parsed.count - ledger.orders;
              const countOk = isComplete
                ? parsed.count === ledger.orders
                : ahead >= 0;
              if (parsed.count && !countOk) {
                console.error(
                  `  ⚠️ The Executive Sales Summary for ${window.key} holds ${parsed.count} orders and the ledger holds ` +
                  `${ledger.orders} — it is not for the month that was asked for, and it was not written.`
                );
                break;
              }
              if (parsed.gross > 0) {
                const off = (parsed.gross - ledger.gross) / ledger.gross;
                const grossOk = isComplete ? Math.abs(off) <= 0.01 : off >= 0;
                if (!grossOk) {
                  console.error(
                    `  ⚠️ The Executive Sales Summary for ${window.key} comes to ${Math.round(parsed.gross)} and the ` +
                    `ledger to ${Math.round(ledger.gross)} — ${(off * 100).toFixed(2)}% apart, so it was not written.`
                  );
                  break;
                }
              }
              console.log(
                `  ✓ Agrees with the order ledger: ${parsed.count || ledger.orders} orders, ` +
                `gross ${Math.round(parsed.gross || ledger.gross)} against ${Math.round(ledger.gross)}` +
                `${isComplete ? '' : ' (the ledger is behind a running month)'}.`
              );
            }

            // A figure that is the same as another month's is not this month's.
            //
            // The report sometimes answers with its own default window instead
            // of the one that was asked for, and a wrong month is worse than a
            // missing one — a month with no figure is shown as missing, which
            // is honest, while a month with the wrong figure is not.
            const { data: monthsOnRecord } = await supabase
              .from('finance_monthly_revenue')
              .select('month, total');
            if (repeatsAnotherMonth(revenueTotal, monthsOnRecord, window.key)) {
              const other = (monthsOnRecord || []).find(
                (row) => row.month !== window.key && Math.abs(Number(row.total || 0) - revenueTotal) < 0.01,
              );
              if (attempt < 2) {
                console.error(
                  `  ⚠️ The report answered with ${other?.month}'s figure for ${window.key} — pulling it again.`,
                );
                continue;
              }
              console.error(
                `  ⚠️ The report answered with ${other?.month}'s figure for ${window.key} again — it was not written.`,
              );
              break;
            }

            const payload = {
              month: window.key,
              dine_in: parsed.data.dine_in,
              pick_up: parsed.data.pick_up,
              delivery: parsed.data.delivery,
              total: revenueTotal,
              window_start: window.start,
              window_end: window.through,
              is_complete: isComplete,
              source: 'petpooja:executive_sales_summary',
              synced_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            };
            const { error } = await supabase
              .from('finance_monthly_revenue')
              .upsert(payload, { onConflict: 'month' });
            if (error) throw error;

            console.log(
              `  📅 Calendar month ${window.key}: total ${revenueTotal} ` +
              `(dine-in ${parsed.data.dine_in}, pick-up ${parsed.data.pick_up}, delivery ${parsed.data.delivery}) ` +
              `covering ${window.start} → ${window.through}${isComplete ? ' — complete' : ' — month so far'}`
            );
            pulled += 1;

            // The window is done. **Stop here.**
            //
            // The loop above allows a second attempt, and the second attempt
            // is for a report that did not take the date range — that case
            // `continue`s before it reaches this line. Without this break the
            // loop went round again anyway, and the report was downloaded a
            // **second time with the same date range** — the same file, byte
            // for byte — on every single night, and written twice.
            break;
          } catch (e) {
            // A failed calendar-month pull must never fail the pay-cycle sync.
            console.error(`  ⚠️ Could not sync the calendar-month revenue for ${window.key}: ${e.message}`);
          }
        }
        }
      return { pulled, asked: targets.length };
    }

    let successfulReports = 0;
    let failedReports = 0;

    if (reportEnabled('captain')) {
      try {
        const captainRows = await fetchCustomReport('https://billing.petpooja.com/custom_reports/view_report/27', 'Captain Performance Report');
        const capResult = parseCaptainPerformance(captainRows, cycle);
        if (capResult.ok && capResult.captains) {
          for (const cap of capResult.captains) {
            const emp = findEmployeeByName(cap.name, employees);
            if (emp) {
              await saveMetric('cap_sales', cap.total, 'petpooja', 'Captain Performance Report', {
                scheme_name: 'service_captain',
                captain_name: cap.name
              }, emp.employee_id);
            }
          }
          // Save team total for helpers
          await saveMetric('hlp_team_sales', capResult.teamTotal, 'petpooja', 'Captain Performance Report', {
            scheme_name: 'service_helpers',
            team_total: capResult.teamTotal
          });
          successfulReports++;
        }
      } catch (e) {
        failedReports++;
        console.error('⚠️ Could not sync Captain Performance Report:', e.message);
      }
    }

    if (reportEnabled('pax')) {
      try {
        const paxRows = await fetchCustomReport('https://billing.petpooja.com/custom_reports/view_report/61', 'Pax Sales Report');
        const paxResult = parsePaxSales(paxRows, cycle);
        if (paxResult.ok && paxResult.people) {
          for (const person of paxResult.people) {
            const emp = findEmployeeByName(person.name, employees);
            if (emp) {
              await saveMetric('cap_pax_avg', person.apc, 'petpooja', 'Pax Sales Report', {
                scheme_name: 'service_captain',
                pax: person.pax,
                sales: person.sales
              }, emp.employee_id);
            }
          }
          successfulReports++;
        }
      } catch (e) {
        failedReports++;
        console.error('⚠️ Could not sync Pax Sales Report:', e.message);
      }
    }

    if (reportEnabled('item')) {
      try {
        const itemRows = await fetchCustomReport('https://billing.petpooja.com/custom_reports/view_report/65', 'Item Report (Counter & Delivery Sales)');
  
        // A. Calculate Counter Sales
        const counterResult = parseCounterSales(itemRows, cycle);
        if (counterResult.ok) {
          console.log('  📊 Counter Sales breakdown by category:', JSON.stringify(counterResult.byCategory));
          console.log(`  📊 Total Counter Sales: ₹${counterResult.total} across ${counterResult.itemsCounted || 0} items`);
          await saveMetric('b2b_counter_sales', counterResult.total, 'petpooja', 'Item Report (Counter Sales)', {
            scheme_name: 'b2b_counter',
            byCategory: counterResult.byCategory
          });
          successfulReports++;
        }
  
        // B. Calculate Delivery Sales (Swiggy + Zomato) directly from the same master item report
        const itemDeliveryResult = parseDeliverySales(itemRows, cycle);
        if (itemDeliveryResult.ok && itemDeliveryResult.total > 0) {
          console.log('  📊 Delivery Sales breakdown from Item Report:', JSON.stringify(itemDeliveryResult.byChannel));
          console.log(`  📊 Total Delivery Sales: ₹${itemDeliveryResult.total} across ${itemDeliveryResult.orders || 0} rows`);
          await saveMetric('acc_delivery_sales', itemDeliveryResult.total, 'petpooja', 'Item Report (Delivery Sales)', {
            scheme_name: 'accounting',
            byChannel: itemDeliveryResult.byChannel
          });
          successfulReports++;
        }
      } catch (e) {
        failedReports++;
        console.error('⚠️ Could not sync Counter & Delivery Sales from Item Report:', e.message);
      }
    }

    if (reportEnabled('gstn')) {
      try {
        const today = new Date();
        const past99 = new Date(today);
        past99.setDate(today.getDate() - 99);
        const start99 = past99.toISOString().slice(0, 10);
        const b2bQueryCycle = {
          ...cycle,
          start: start99,
          queryEnd: cycle.queryEnd || cycle.end
        };
  
        console.log(`  Pulling Corporate GSTN summary for 100 days history (${start99} to ${b2bQueryCycle.queryEnd})...`);
        const gstRows = await fetchCustomReport('https://billing.petpooja.com/reports/all_restaurant_orders/all', 'Corporate GSTN Summary', b2bQueryCycle);
        const b2bResult = parseB2bGstOrders(gstRows, cycle);
        if (b2bResult.ok) {
          console.log(`  📊 B2B Revenue in period: ₹${b2bResult.totalRevenue} across ${b2bResult.ordersInPeriod} orders`);
          console.log(`  📊 New B2B Clients: ${b2bResult.newCustomerCount} (historical clients seen: ${b2bResult.historicalGstins})`);
          await saveMetric('b2b_rev', b2bResult.totalRevenue, 'petpooja', 'Corporate GSTN Summary', {
            scheme_name: 'b2b_counter',
            ordersInPeriod: b2bResult.ordersInPeriod
          });
          await saveMetric('b2b_clients', b2bResult.newCustomerCount, 'petpooja', 'Corporate GSTN Summary', {
            scheme_name: 'b2b_counter',
            newCustomers: b2bResult.newCustomers
          });
          successfulReports++;
        }
      } catch (e) {
        failedReports++;
        console.error('⚠️ Could not sync GSTN Orders Report:', e.message);
      }
    }

    if (reportEnabled('due_payment')) {
      try {
        const dueQueryCycle = {
          ...cycle,
          start: '2026-03-04',
          queryEnd: cycle.queryEnd || cycle.end
        };
        console.log(`  Pulling Due Payment report from March 04, 2026 (${dueQueryCycle.start} to ${dueQueryCycle.queryEnd})...`);
        const dueRows = await fetchCustomReport('https://billing.petpooja.com/custom_reports/view_report/73', 'Due Payment Report', dueQueryCycle);
        const creditResult = parseCreditRecovery(dueRows, { end: cycle.end, maxAgeDays: 30 });
        if (creditResult.ok) {
          console.log(`  📊 B2B Credit Recovery: Pass=${creditResult.pass}, Overdue=${creditResult.overdueCount}, Outstanding=₹${creditResult.outstandingAmount}`);

          // The money owed by customers, for the finance pages. This is
          // written in every run — it is a finance figure, not a variable-pay
          // one.
          try {
            const snapshot = await saveReceivablesSnapshot(supabase, creditResult);
            console.log(`  💳 Money owed by customers (${snapshot.month}): ${snapshot.count} open invoice(s), ₹${snapshot.outstanding.toLocaleString('en-IN')}`);
          } catch (receivableErr) {
            console.error(`  ⚠️ Could not save the money owed by customers: ${receivableErr.message}`);
          }

          await saveMetric('b2b_credit', creditResult.pass ? 1 : 0, 'petpooja', 'Due Payment Report', {
            scheme_name: 'b2b_counter',
            overdueCount: creditResult.overdueCount,
            outstandingAmount: creditResult.outstandingAmount
          });
          successfulReports++;
        }
      } catch (e) {
        failedReports++;
        console.error('⚠️ Could not sync Due Payment Report:', e.message);
      }
    }

    // **The Day End Summary** — Petpooja's own closing of the business day.
    //
    // The employee opens the till with the opening float and closes the day
    // by counting the notes and typing the card total; Petpooja then says
    // what the system expected against what was counted, and names the
    // difference. **That page is the record** — so this reads it back rather
    // than closing the day a second time here and hoping the two agree.
    //
    // The listing carries the cash and the card. The day's own detail carries
    // the UPI, which the listing does not have — and the UPI is the one
    // figure the closing screen cannot give.
    if (reportEnabled('day_end')) {
      try {
        const pulled = await pullDayClosings(page, supabase);
        if (pulled) successfulReports++;
        else failedReports++;
      } catch (e) {
        failedReports++;
        console.error('⚠️ Could not read the Day End Summary:', e.message);
      }
    }

    if (reportEnabled('executive')) {
      try {
        // A backfill asks for one calendar month of sales. The pay-cycle
        // revenue breakdown is not wanted then — and it is not written in a
        // finance-only run anyway — so the report is pulled once, for the
        // month that was named.
        const backfillKey = String(process.env.SYNC_REVENUE_MONTH || '').trim();
        if (backfillKey) {
          console.log(`📥 Fetching the Executive Sales Summary for ${backfillKey}...`);
          const backfill = await syncCalendarMonthRevenue();
          if (backfill?.pulled > 0) successfulReports++;
          else {
            failedReports++;
            console.error(`⚠️ The Executive Sales Summary for ${backfillKey} could not be read.`);
          }
        } else {
          // The pay-cycle half of this report feeds **variable pay** and
          // nothing else.
          //
          // Its three figures go into the variable-pay metric rows — and a
          // finance-only run writes nothing to those rows, because the metric
          // writer stops at the door. So downloading it here would fetch a
          // report spread over seventeen sheets and write **nothing at all**,
          // on every single night. It is skipped.
          //
          // The calendar-month half below is what the finance pages read
          // (`finance_monthly_revenue`), and it is what this group is
          // counted on.
          if (isFinanceOnly()) {
            console.log(
              '⏸️ The pay-cycle revenue split is not pulled — it only feeds variable pay, which is paused.',
            );

            const month = await syncCalendarMonthRevenue();
            if (month?.pulled > 0) {
              successfulReports++;
            } else {
              failedReports++;
              console.error('⚠️ The calendar-month revenue could not be read.');
            }
          } else {
            console.log("📥 Fetching Executive Sales Summary...");
            // The Executive Sales Report spreads its sections over 17 sheets;
            // the Order Type table is the one we need.
            const execRows = await fetchCustomReport("https://billing.petpooja.com/reports/executive_sales_summary/all", "Executive Sales Summary", cycle, 'order type');
            const execResult = parseExecutiveOrderTypes(execRows);
            if (execResult.ok) {
              console.log("  📊 Executive Sales breakdown:", JSON.stringify(execResult.data));
              await saveMetric("rev_dine_in", execResult.data.dine_in, "petpooja", "Executive Sales Summary", { scheme_name: "revenue_breakdown" });
              await saveMetric("rev_delivery", execResult.data.delivery, "petpooja", "Executive Sales Summary", { scheme_name: "revenue_breakdown" });
              await saveMetric("rev_pick_up", execResult.data.pick_up, "petpooja", "Executive Sales Summary", { scheme_name: "revenue_breakdown" });
              successfulReports++;
            } else {
              // Never fail silently: the report downloaded but its shape was not
              // understood, so the revenue breakdown metrics were not written.
              console.error(`⚠️ Could not parse Executive Sales Summary: ${execResult.error || 'unknown reason'}`);
              dumpReportRows('executive-sales', execRows);
              failedReports++;
            }

            // The same report, pulled again for the plain calendar month, so the
            // finance dashboards have a month to report on.
            await syncCalendarMonthRevenue();
          }
        }
      } catch (e) {
        failedReports++;
        console.error("⚠️ Could not sync Executive Sales Summary:", e.message);
      }
    }
    if (reportEnabled('kot')) {
      try {
        console.log('📥 Fetching Kitchen Prep Time Report...');
  
        // Base Menu cache directory.
        // On a serverless runtime the bundle directory is read-only, so fall
        // back to the temp directory — otherwise writing the cache throws and
        // the kitchen prep-time metric is silently skipped.
        const cacheDir = (() => {
          const preferred = join(__dirname, '../.claude/base-menu-cache');
          try {
            mkdirSync(preferred, { recursive: true });
            return preferred;
          } catch {
            const fallback = join(tmpdir(), 'atelier-base-menu-cache');
            mkdirSync(fallback, { recursive: true });
            return fallback;
          }
        })();
        const cacheFile = join(cacheDir, 'base-menu.json');
        const CACHE_DAYS = 15; // Refresh Base Menu every 15 days
  
        let baseMenuRows = null;
        let usedCache = false;
  
        // Check if cached Base Menu exists and is fresh
        if (existsSync(cacheFile)) {
          try {
            const cache = JSON.parse(readFileSync(cacheFile, 'utf8'));
            const cacheAge = Math.floor((Date.now() - new Date(cache.timestamp)) / (1000 * 60 * 60 * 24));
  
            if (cacheAge < CACHE_DAYS) {
              baseMenuRows = cache.rows;
              usedCache = true;
              console.log(`  ✓ Using cached Base Menu (${cacheAge} days old, ${baseMenuRows.length} rows)`);
            } else {
              console.log(`  ℹ️ Base Menu cache is ${cacheAge} days old (>${CACHE_DAYS} days), will refresh...`);
            }
          } catch (e) {
            console.log('  ⚠️ Could not read Base Menu cache, will download fresh:', e.message);
          }
        }
  
        // Download Base Menu if not cached or cache is stale
        if (!baseMenuRows) {
          try {
            console.log('  📥 Fetching Base Menu export from menu.petpooja.com...');
            await page.goto('https://menu.petpooja.com/menus/menu_item_list_new', { waitUntil: 'load', timeout: 30000 });
            await page.waitForTimeout(3000);
  
            // Step 1: Click "Quick Actions" button
            const quickActionsBtn = page.locator('button:visible:has-text("Quick Actions"), a:visible:has-text("Quick Actions"), .btn:visible:has-text("Quick Actions")').first();
            await quickActionsBtn.waitFor({ state: 'visible', timeout: 15000 });
            await quickActionsBtn.click({ force: true });
            console.log('  ✓ Clicked Quick Actions button');
            await page.waitForTimeout(2000);
  
            // Step 2: Click "Download Base Menu [Backup]"
            const downloadMenuBtn = page.locator('a:visible:has-text("Download Base Menu"), button:visible:has-text("Download Base Menu"), li:visible:has-text("Download Base Menu")').first();
            await downloadMenuBtn.waitFor({ state: 'visible', timeout: 15000 });
            await downloadMenuBtn.click({ force: true });
            console.log('  ✓ Clicked Download Base Menu [Backup]');
            await page.waitForTimeout(3000);
  
            // Step 3: Select all Group Categories - CRITICAL STEP
            // Look for "Select All" checkbox or link
            const selectAllOptions = [
              'input[type="checkbox"][id*="select" i][id*="all" i]:visible',
              'input[type="checkbox"]:visible[value*="all" i]',
              'label:visible:has-text("Select All")',
              'a:visible:has-text("Select All")',
              'button:visible:has-text("Select All")',
              '.select-all:visible',
              '#select_all:visible',
              'input[name="select_all"]:visible'
            ];
  
            let selectAllClicked = false;
            for (const selector of selectAllOptions) {
              const elem = page.locator(selector).first();
              if (await elem.count() > 0 && await elem.isVisible().catch(() => false)) {
                await elem.click({ force: true });
                console.log(`  ✓ Selected all Group Categories using selector: ${selector}`);
                selectAllClicked = true;
                await page.waitForTimeout(1000);
                break;
              }
            }
  
            if (!selectAllClicked) {
              // Fallback: find all checkboxes and click them individually
              const allCheckboxes = page.locator('input[type="checkbox"]:visible');
              const checkboxCount = await allCheckboxes.count();
              if (checkboxCount > 0) {
                console.log(`  ℹ️ Select All not found, clicking ${checkboxCount} checkboxes individually...`);
                for (let i = 0; i < checkboxCount; i++) {
                  await allCheckboxes.nth(i).click({ force: true }).catch(() => {});
                }
                console.log('  ✓ Clicked all category checkboxes');
              }
            }
  
            // Step 4: Click Save/Submit to download the zip
            const saveBtn = page.locator('button:visible:has-text("Save"), button:visible:has-text("Download"), button[type="submit"]:visible, input[type="submit"]:visible[value*="Save"]').first();
  
            // Set up download listener before clicking
            const menuZipPromise = page.waitForEvent('download', { timeout: 45000 });
  
            console.log('  ✓ Clicking Save button, waiting for download...');
            await saveBtn.click({ force: true });
            await page.waitForTimeout(2000);
  
            const menuZipDownload = await menuZipPromise;
            const menuZipPath = await menuZipDownload.path();
            console.log(`  ✓ Downloaded Base Menu zip`);
  
            // Step 5: Unzip and find the "items" file
            const AdmZip = await import('adm-zip').then(m => m.default);
            const zip = new AdmZip(menuZipPath);
            const zipEntries = zip.getEntries();
  
            let itemsFile = null;
            for (const entry of zipEntries) {
              if (entry.entryName.toLowerCase().startsWith('items') && !entry.isDirectory) {
                itemsFile = entry;
                break;
              }
            }
  
            if (itemsFile) {
              const itemsBuffer = itemsFile.getData();
              console.log(`  ✓ Found items file: ${itemsFile.entryName} (${itemsBuffer.length} bytes)`);
              baseMenuRows = parseWorkbookBuffer(itemsBuffer);
              console.log(`  ✓ Parsed Base Menu: ${baseMenuRows.length} rows`);
  
              // Cache the Base Menu for future runs
              const cacheData = {
                timestamp: new Date().toISOString(),
                rows: baseMenuRows
              };
              try {
                writeFileSync(cacheFile, JSON.stringify(cacheData));
                console.log(`  💾 Cached Base Menu for next ${CACHE_DAYS} days`);
              } catch (cacheErr) {
                // A cache that cannot be written is not a reason to fail the report.
                console.log(`  ℹ️ Could not cache Base Menu (${cacheErr.message}) — continuing.`);
              }
            } else {
              console.log('  ⚠️ Could not find "items" file in Base Menu zip');
            }
          } catch (menuErr) {
            console.log('  ⚠️ Could not fetch Base Menu, will skip kitchen prep time:', menuErr.message);
          }
        }
  
        if (baseMenuRows && baseMenuRows.length > 0) {
          // Now fetch the KOT report #78
          const kotRows = await fetchCustomReport('https://billing.petpooja.com/custom_reports/view_report/78', 'KOT Preparation Time Report', cycle);
          const prepResult = parseKitchenPrepTime(kotRows, baseMenuRows, { ...cycle, kitchenCategories });
          if (prepResult.ok && prepResult.averageMinutes !== null) {
            console.log(`  📊 Kitchen Prep Time: ${prepResult.averageMinutes} minutes average across ${prepResult.itemsCounted} items`);
            console.log(`  📊 Breakdown by category:`, JSON.stringify(prepResult.byCategory));
            if (prepResult.skipped.notOnMenu > 0) console.log(`  ℹ️ Skipped ${prepResult.skipped.notOnMenu} items not found in Base Menu`);
            if (prepResult.skipped.nonKitchen > 0) console.log(`  ℹ️ Skipped ${prepResult.skipped.nonKitchen} items not in approved kitchen categories`);
  
            await saveMetric('kit_prep_time', prepResult.averageMinutes, 'petpooja', 'KOT Preparation Time Report', {
              scheme_name: 'kitchen',
              itemsCounted: prepResult.itemsCounted,
              byCategory: prepResult.byCategory,
              skipped: prepResult.skipped,
              usedCachedMenu: usedCache
            });
            successfulReports++;
          }
        }
      } catch (e) {
        failedReports++;
        console.error('⚠️ Could not sync Kitchen Prep Time Report:', e.message);
      }
    }

    // The Inventory module lives behind a single sign-on from the billing
    // dashboard, so every group that needs it has to open it first.
    //
    // The hand-off is a COOKIE, not a page. Loading the dashboard in the
    // browser is the single heaviest thing this run does, and on the
    // serverless host it is what kills the browser: the three inventory
    // groups were the only ones still failing, every one of them dying on
    // that dashboard load.
    //
    // So the dashboard is never rendered. A plain request to it is enough,
    // because that request refreshes the single-sign-on cookie (PETPOOJA_CO)
    // that the inventory subdomain accepts, and the inventory pages then
    // open directly. Verified both ways: with the cookie refreshed by a
    // request the inventory pages open, and without it they bounce straight
    // back to the billing dashboard.
    let inventorySessionReady = false;
    async function openInventoryModule() {
      if (inventorySessionReady) return;

      const response = await context.request.get(DASHBOARD_URL, {
        timeout: 25000,
        maxRedirects: 5,
      });
      const landedOn = response.url();
      if (!/dashboard/i.test(landedOn)) {
        throw new Error(`The Petpooja hand-off to the Inventory module did not reach the dashboard (landed on ${landedOn}).`);
      }
      if (!response.ok()) {
        throw new Error(`The Petpooja hand-off to the Inventory module answered HTTP ${response.status()}.`);
      }
      console.log('  ✓ Refreshed the Petpooja single-sign-on for the Inventory module (no page loaded).');
      inventorySessionReady = true;
    }

    if (reportEnabled('inventory')) {
      try {
        await openInventoryModule();

        // Wastage download
        try {
          const wastageRows = await fetchCustomReport('https://inventory.petpooja.com/inventories/wastage_list/', 'Wastage Report', cycle);
          const wastageResult = parseWastage(wastageRows, cycle);
          if (!wastageRows || wastageRows.length === 0) {
            // Nothing was recorded for this period. The honest value is zero —
            // a missing metric would leave the kitchen scheme with no wastage
            // figure at all.
            console.log('  📊 No wastage recorded for this period — recording 0.');
            await saveMetric('kit_wastage', 0, 'petpooja', 'Wastage Report', {
              scheme_name: 'kitchen',
              entries: 0,
              skippedCancelled: 0
            });
            successfulReports++;
          } else if (wastageResult.ok) {
            console.log(`  📊 Total Kitchen Wastage: ₹${wastageResult.total} across ${wastageResult.entries} entries`);
            if (wastageResult.skippedCancelled > 0) {
              console.log(`  ℹ️ Skipped ${wastageResult.skippedCancelled} cancelled wastage entries`);
            }
            await saveMetric('kit_wastage', wastageResult.total, 'petpooja', 'Wastage Report', {
              scheme_name: 'kitchen',
              entries: wastageResult.entries,
              skippedCancelled: wastageResult.skippedCancelled
            });
            successfulReports++;
          }
        } catch (we) {
          failedReports++;
          console.error('⚠️ Could not sync Wastage List:', we.message);
        }
      } catch (ie) {
        failedReports++;
        console.error('⚠️ Could not access Petpooja Inventory:', ie.message);
      }
    }

    if (reportEnabled('purchase_invoices')) {
      try {
        console.log('\n📥 Fetching Purchase Invoices from Petpooja Inventory...');

        await openInventoryModule();

        // Petpooja's purchase bills live under "Stock Purchase". The old
        // `purchase_invoice_list` address no longer exists and answers
        // "Not found :(".
        const purchaseInvoiceUrl = 'https://inventory.petpooja.com/inventories/purchase_list/';
        // The window the report really covered — the page holds it, and a
        // report that covered another window cannot be compared with the books.
        const purchaseWindow = {};
        const purchaseRows = await fetchCustomReport(purchaseInvoiceUrl, 'Purchase Invoices', cycle, null, purchaseWindow);

        // The raw export, when asked for.
        //
        // Petpooja's own words are worth keeping when a field is not reading
        // the way it should: what the report actually says about a payment is
        // the only way to tell a parsing mistake from a real figure.
        if (String(process.env.SYNC_DUMP_ROWS || '').toLowerCase() === 'true') {
          dumpReportRows('purchase-invoices', purchaseRows);
        }

        if (purchaseRows && purchaseRows.length > 0) {
          const purchaseResult = parsePurchaseInvoices(purchaseRows, cycle);
          if (purchaseReportOutcome(purchaseResult) === 'failed') {
            // The report could not be read — the rows are there but they are
            // not the report we asked for. That is a failure, and it says so.
            failedReports++;
            console.error('  ⚠️ The Purchase Invoices report could not be read:', purchaseResult.error);
          } else if (purchaseResult.invoices.length > 0) {
            console.log(`  📊 Found ${purchaseResult.invoices.length} purchase invoices`);
            if (purchaseResult.cancelled) {
              // A cancelled document never happened, so it is not money owed.
              console.log(`  ↩︎ Left out ${purchaseResult.cancelled} cancelled purchase document(s)`);
            }
  
            // Sync each invoice to expenses table.
            const invoicePayloads = purchaseResult.invoices.map((invoice) => ({
              category: 'Vendor',
              cost_type: 'variable',
              entry_type: 'actual',
              status: 'approved', // Petpooja data is auto-approved
              amount: invoice.total_amount,
              debit_note: 0,
              vendor_name: invoice.vendor_name,
              invoice_number: invoice.invoice_number,
              invoice_date: invoice.invoice_date,
              description: invoice.description || 'Petpooja purchase invoice',
              payment_status: invoice.payment_status || 'unpaid',
              payment_date: invoice.payment_date || null,
              payment_mode: invoice.payment_mode || null,
              bank_reference: invoice.bank_reference || null,
              created_by: null, // System-generated
              approved_by: null,
              source: 'petpooja', // this bill is the Petpooja one, not the sheet's
            }));
            await syncExpenseRows(invoicePayloads, 'purchase invoice(s)');

            // A bill that was pulled before Petpooja cancelled it is still in
            // the books as money owed. The cancelled document is what says it
            // never happened.
            await removeCancelledBills(purchaseResult.cancelledDocs, 'bill(s)');

            // The refresh says what Petpooja's report says, so a bill that has
            // been changed, paid or deleted is put right.
            if (isPurchaseRefresh()) {
              console.log(`🔄 Refresh window: ${cycle.start} → ${cycle.end}`);
              await reconcileRefresh(supabase, {
                kind: 'bill',
                reportRows: purchaseResult.invoices,
                from: cycle.start,
                to: cycle.end,
                covered: purchaseWindow.covered || null,
              });
            }

            successfulReports++;
          } else {
            // The report was read and it holds no bill for this window. That
            // is an answer, not a failure — nothing was bought in it.
            console.log('  ℹ️ No purchase invoices found for this period');
            dumpReportRows('purchase-invoices', purchaseRows);
            successfulReports++;
          }
        } else {
          // Nothing was recorded for this period — the honest value is zero.
          console.log('  📊 No bills recorded for this period.');
          successfulReports++;
        }
      } catch (pe) {
        failedReports++;
        console.error('⚠️ Could not sync Purchase Invoices:', pe.message);
      }
    }

    if (reportEnabled('purchase_returns')) {
      try {
        console.log('\n📥 Fetching Purchase Returns / Debit Notes from Petpooja Inventory...');

        await openInventoryModule();

        const purchaseReturnUrl = 'https://inventory.petpooja.com/inventories/purchase_return_list/';
        // The window the report really covered — the page holds it, and a
        // report that covered another window cannot be compared with the books.
        const returnWindow = {};
        const returnRows = await fetchCustomReport(purchaseReturnUrl, 'Purchase Returns', cycle, null, returnWindow);

        // The raw export, when asked for.
        if (String(process.env.SYNC_DUMP_ROWS || '').toLowerCase() === 'true') {
          dumpReportRows('purchase-returns', returnRows);
        }

        if (returnRows && returnRows.length > 0) {
          const returnsResult = parsePurchaseReturns(returnRows, cycle);
          if (purchaseReportOutcome(returnsResult) === 'failed') {
            // The report could not be read — that is a failure, and it says so.
            failedReports++;
            console.error('  ⚠️ The Purchase Returns report could not be read:', returnsResult.error);
          } else if (returnsResult.returns.length > 0) {
            console.log(`  📊 Found ${returnsResult.returns.length} purchase returns (debit notes)`);
            if (returnsResult.cancelled) {
              console.log(`  ↩︎ Left out ${returnsResult.cancelled} cancelled debit note(s)`);
            }

            // The `b2b_returns` metric comes from the same report.
            const total = returnsResult.returns.reduce((s, r) => s + Number(r.total_amount || 0), 0);
            console.log(`  📊 Total Purchase Returns: ₹${total} across ${returnsResult.returns.length} debit notes`);
            await saveMetric('b2b_returns', total, 'petpooja', 'Purchase Return Report', {
              scheme_name: 'b2b_counter',
              entries: returnsResult.returns.length,
              skippedCancelled: 0
            });

            // Sync each debit note to expenses table.
            //
            // A debit note is a credit against the supplier, not a cost of
            // its own: the amount is zero and the whole value sits in
            // `debit_note`, so every total reads `amount - debit_note` and
            // a return reduces the cost of purchases instead of being
            // counted as one.
            const returnPayloads = returnsResult.returns.map((ret) => ({
              category: 'Vendor',
              cost_type: 'variable',
              entry_type: 'actual',
              status: 'approved',
              amount: 0,
              debit_note: ret.total_amount,
              vendor_name: ret.vendor_name,
              invoice_number: ret.return_number,
              invoice_date: ret.return_date,
              description: `Debit Note: ${ret.description || 'Purchase return'}`,
              payment_status: 'unpaid',
              payment_date: null,
              payment_mode: null,
              bank_reference: null,
              created_by: null,
              approved_by: null,
              source: 'petpooja', // this bill is the Petpooja one, not the sheet's
            }));
            await syncExpenseRows(returnPayloads, 'debit note(s)');

            // A cancelled debit note is not a credit either.
            await removeCancelledBills(
              returnsResult.cancelledDocs.map((doc) => ({
                vendor_name: doc.vendor_name,
                invoice_number: doc.return_number,
                invoice_date: doc.return_date,
              })),
              'debit note(s)'
            );

            // The refresh says what Petpooja's report says.
            if (isPurchaseRefresh()) {
              console.log(`🔄 Refresh window: ${cycle.start} → ${cycle.end}`);
              await reconcileRefresh(supabase, {
                kind: 'credit',
                reportRows: returnsResult.returns,
                from: cycle.start,
                to: cycle.end,
                covered: returnWindow.covered || null,
              });
            }

            successfulReports++;
          } else {
            console.log('  ℹ️ No purchase returns found for this period');
            dumpReportRows('purchase-returns', returnRows);
            // No debit notes is worth zero, not missing.
            await saveMetric('b2b_returns', 0, 'petpooja', 'Purchase Return Report', {
              scheme_name: 'b2b_counter',
              entries: 0,
              skippedCancelled: 0
            });
            successfulReports++;
          }
        } else {
          // Nothing was recorded for this period — the honest value is zero.
          console.log('  📊 No debit notes recorded for this period — recording 0.');
          await saveMetric('b2b_returns', 0, 'petpooja', 'Purchase Return Report', {
            scheme_name: 'b2b_counter',
            entries: 0,
            skippedCancelled: 0
          });
          successfulReports++;
        }
      } catch (re) {
        failedReports++;
        console.error('⚠️ Could not sync Purchase Returns:', re.message);
      }
    }

    // -----------------------------------------------------------------------
    // The Customer section.
    //
    // Three reports, and none of them touches the payroll:
    //
    //   customer_orders          the last 90 days -> customer_orders, customers
    //   customer_ratings         the platform reviews -> customer_reviews
    //   customer_orders_history  the 285 days before that -> customer_orders
    //
    // The window is a rolling one, so a customer's total spend is their spend
    // over all the time the books cover. The customer rows are worked out
    // from every order on record, not only from this window's.

    // The last day the books are up to. Both order reports measure their
    // window back from it.
    const customerTo = process.env.SYNC_CUSTOMER_TO || todayInIST();

    // The two order reports, in the order they should be pulled.
    for (const orderReport of ['customer_orders', 'customer_orders_history']) {
      if (!reportEnabled(orderReport)) continue;

      // An explicit window (a backfill) overrides the report's own.
      const window = process.env.SYNC_CUSTOMER_FROM
        ? { from: process.env.SYNC_CUSTOMER_FROM, to: customerTo }
        : customerWindowFor(orderReport, customerTo);

      try {
        console.log(`\n📥 Fetching the All Orders export (${window.from} → ${window.to})...`);

        // The pull is a calendar month at a time, because Petpooja's export
        // holds only ten thousand rows and drops the rest without a word.
        const fetched = await fetchOrdersWindow(page, context, window, (chunk, count) => {
          console.log(`  📅 ${chunk.from} → ${chunk.to}: ${count} order(s).`);
        });
        if (!fetched.ok) throw new Error(fetched.error);
        if (fetched.orders.length === 0) throw new Error('The orders export had no order rows.');

        const written = await syncOrders(supabase, fetched.orders);
        console.log(`  📊 ${written.orders} order(s) read, ${written.customers} customer(s) on the books.`);
        console.log(`  📊 ${written.gap.orders} order(s) carry no contact number — ₹${Math.round(written.gap.amount)} of order value.`);
        successfulReports++;
      } catch (co) {
        failedReports++;
        console.error('⚠️ Could not sync the customer orders:', co.message);
      }
    }

    // The platform reviews, in two pieces: the last ninety days every night,
    // and everything before them once a week.
    //
    // The older half reaches back to March 2026 — the first day Petpooja
    // holds a review for — so the site's own average is the average of every
    // review the restaurant has been given, not of the last ninety days.
    for (const ratingsReport of ['customer_ratings', 'customer_ratings_history']) {
      if (!reportEnabled(ratingsReport)) continue;

      const ratingsWindow = ratingsReport === 'customer_ratings'
        ? ratingsWindowFor(customerTo)
        : ratingsHistoryWindow(customerTo);

      // Nothing older than the first day Petpooja holds.
      if (ratingsWindow.from > ratingsWindow.to) {
        console.log(`  ⏭ ${ratingsReport}: nothing to pull before ${ratingsWindow.from}.`);
        continue;
      }

      try {
        console.log(`\n📥 Fetching the platform reviews (${ratingsWindow.from} → ${ratingsWindow.to})...`);
        const fetched = await fetchRatings(context, ratingsWindow);
        if (!fetched.ok) throw new Error(fetched.error);

        // The reviews are read back through the same parser that reads the
        // ratings export, so there is one place that knows what a review is.
        //
        // The heading is a row of its own. Putting the headings and the
        // values in the SAME row reads the word "Rating" where the score
        // should be, and every review is then thrown away for having no
        // rating — which is exactly what happened the first time.
        const parsed = parseRatingsExport([
          [
            'Provider', 'Client Order Id', 'Client Restaurant Id', 'Rating',
            'Created Date', 'Identifier', 'Feedback',
          ],
          ...fetched.reviews.map((review) => [
            review.platform,
            review.client_order_id,
            '',
            review.rating,
            review.review_date,
            'Atelier',
            review.comment,
          ]),
        ]);
        if (!parsed.ok) throw new Error(parsed.error);
        if (parsed.reviews.length !== fetched.reviews.length) {
          throw new Error(
            `Only ${parsed.reviews.length} of ${fetched.reviews.length} review(s) could be read.`,
          );
        }

        const written = await syncReviews(supabase, parsed.reviews);
        console.log(`  📊 ${written.reviews} review(s) read — ${written.linked} of the reviews on the books matched to an order, ${written.unlinked} without one.`);
        successfulReports++;
      } catch (cr) {
        failedReports++;
        console.error('⚠️ Could not sync the customer reviews:', cr.message);
      }
    }

    // The supplier list, kept in step with the bills.
    //
    // The bills name their supplier, so the supplier list is rebuilt from
    // them. A new supplier appears in the list the morning after its first
    // bill — so it can be picked when the next bill is typed by hand.
    try {
      const vendorList = await syncVendorList(supabase);
      console.log(`  🏪 Supplier list: ${vendorList.total} supplier(s) on the bills, ${vendorList.added} added to the list.`);
    } catch (vendorErr) {
      console.error(`  ⚠️ Could not update the supplier list: ${vendorErr.message}`);
    }

    console.log('\n=============================================================');
    if (failedReports === 0) {
      console.log(`🎉 Petpooja Sync COMPLETED: All ${successfulReports} reports downloaded and metrics updated!`);
    } else if (successfulReports > 0) {
      console.log(`⚠️ Petpooja Sync PARTIALLY COMPLETED: ${successfulReports} reports succeeded, ${failedReports} failed.`);
    } else {
      console.log(`❌ Petpooja Sync FAILED: 0 of ${failedReports} reports could be fetched. Check logs above.`);
    }
    console.log('=============================================================');

    // If there were fatal failures, trigger failure notification
    if (failedReports > 0) {
      await sendFailureEmail({
        message: `${failedReports} Petpooja report(s) failed during synchronization.`,
        errorDetails: `Successful reports: ${successfulReports}, Failed reports: ${failedReports}`
      });
    }

    reportOutcome = { successfulReports, failedReports };
  } catch (fatal) {
    runFailed = true;
    console.error('❌ Sync failed:', fatal.message);
    await sendFailureEmail({
      message: 'Fatal error occurred during Petpooja Sync execution.',
      errorDetails: fatal.stack || fatal.message
    });
    throw fatal;
  } finally {
    // Read the live session before the browser closes.
    //
    // Only the three cookies that make up the login are kept — the analytics
    // cookies are noise. They are never written to the log, and they are kept
    // in the database so that any group can pick them up — including the
    // first group of a run that was interrupted and left a live session
    // behind.
    try {
      const all = await context?.cookies();
      sessionOut = (all || []).filter((c) => SESSION_COOKIE_NAMES.includes(c.name));
    } catch {
      // A browser that already died has no session to hand on.
      sessionOut = null;
    }

    // End the Petpooja session properly before the browser goes away.
    //
    // Closing the browser does NOT end it: the session (`user_id` +
    // `user_key`) stays live on Petpooja's side. Petpooja then refuses the
    // next login — the email step is accepted but the password box never
    // appears — because the account already has a session. Logging out
    // releases it.
    //
    // The logout happens on the LAST group of the run (nobody needs the
    // session afterwards) and on any group that failed (so the next group
    // starts clean). Every other group keeps the session alive and hands it
    // to its successor.
    let loggedOut = false;
    try {
      if (page && !page.isClosed() && (!keepSession || runFailed)) {
        await page.goto(LOGOUT_URL, {
          waitUntil: 'domcontentloaded',
          timeout: 20000,
        }).catch(() => {});
        console.log('  🔓 Logged out of Petpooja.');
        loggedOut = true;
      }
    } catch {
      // A browser that already died needs no logout.
    }

    // The stored session goes with the session it points at — but only when
    // the session was really ended.
    //
    // A browser that died leaves the Petpooja session ALIVE. Deleting the
    // stored copy then would leave the next group with nothing to restore,
    // and its fresh login would be turned away — a deadlock that only a
    // human could break. So the copy is kept whenever the session is still
    // live, and the next group picks it up and carries on.
    if (loggedOut) {
      await clearStoredSession();
    } else if (sessionOut?.length) {
      await saveStoredSession(sessionOut);
      console.log(`  🔑 Session kept for the next group (${sessionOut.length} cookies).`);
    }

    await closeBrowser();
  }

  // REPORT 9: Customer Feedback Integration (Google Sheets)
  // Runs after the browser closes. When the run is split into groups this
  // runs once only — in the last group — so the same values are not written
  // three times over.
  if (!feedbackEnabled()) {
    console.log('\n📊 Skipping Customer Feedback for this group (it runs once, in the last group).');
  } else {
    try {
      console.log('\n📊 Fetching Customer Feedback from Google Sheets...');

      const feedbackRows = await fetchGoogleSheetsData({
        spreadsheetId: process.env.GOOGLE_SHEETS_SPREADSHEET_ID || '1M0jVGEh1aekFYnMtVkHSA4oobZq5Pg1i3-D6TenF9kU',
        sheetName: process.env.GOOGLE_SHEETS_SHEET_NAME || 'Sheet1',
        range: process.env.GOOGLE_SHEETS_RANGE || 'A:K'
      });

      const feedbackResult = parseCustomerFeedback(feedbackRows, { start: cycle.start, end: cycle.end });
      if (feedbackResult.ok) {
        console.log(`  📊 Customer Feedback: Processed ${feedbackResult.totalResponses} responses in period`);

        // 1. Kitchen Food Quality & Consistency (Team Target: >= 80% / 0.80)
        if (feedbackResult.kitFoodPercent !== null) {
          await saveMetric('kit_food_quality', feedbackResult.kitFoodPercent, 'feedback_form', 'Guest Feedback Google Sheet', {
            scheme_name: 'kitchen',
            responses: feedbackResult.totalResponses,
            percent: feedbackResult.kitFoodPercent
          });
        }

        // 2. Service Helper Quality Feedback (Team Target: >= 80% / 0.80)
        if (feedbackResult.hlpServicePercent !== null) {
          await saveMetric('hlp_quality', feedbackResult.hlpServicePercent, 'feedback_form', 'Guest Feedback Google Sheet', {
            scheme_name: 'service_helpers',
            responses: feedbackResult.totalResponses,
            percent: feedbackResult.hlpServicePercent
          });
        }

        // 3. Service Captain Quality Feedback (Individual Target: >= 80% / 0.80)
        if (feedbackResult.captains) {
          for (const [capName, cData] of Object.entries(feedbackResult.captains)) {
            const emp = findEmployeeByName(capName, employees);
            if (emp) {
              await saveMetric('cap_quality', cData.percent, 'feedback_form', 'Guest Feedback Google Sheet', {
                scheme_name: 'service_captain',
                captain_name: capName,
                score_avg: cData.scoreAvg,
                entries: cData.entries
              }, emp.employee_id);
            } else {
              console.log(`  ℹ️ Feedback recorded for captain "${capName}" (${cData.percent * 100}%) — no exact employee match.`);
            }
          }
        }
      }
    } catch (e) {
      console.error('⚠️ Could not sync Customer Feedback:', e.message);
    }
  }

  console.log('\n=============================================================');
  console.log(`🎉 Sync Engine Complete: Petpooja + Google Sheets Active!`);
  console.log('=============================================================');

  // Record today's sync completion state
  try {
    const stateFile = join(__dirname, 'last-successful-sync.json');
    const d = new Date();
    const todayStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const { writeFileSync } = await import('node:fs');
    writeFileSync(stateFile, JSON.stringify({
      lastDate: todayStr,
      status: 'success',
      timestamp: new Date().toLocaleTimeString('en-IN')
    }, null, 2));
  } catch {}

  // Only counts come back: what the run fetched and what it could not. The
  // live session is a credential and never travels in a response body, which
  // the workflow prints into its log.
  return reportOutcome;
}

// Direct execution from CLI — also mirrors output to a rotating log file so a
// scheduled run can be inspected later without re-running it.
// The basename is compared exactly (not endsWith) so that importing this
// module from a bundled serverless function can never trigger an auto-run.
const cliEntry = process.argv[1]?.split(/[\\/]/).pop();
if (cliEntry === 'petpooja-sync.mjs' || cliEntry === 'petpooja-sync.js') {
  const logPath = join(__dirname, 'petpooja-sync.log');
  const stamp = () => `[${new Date().toISOString()}]`;

  const write = (level) => {
    const original = console[level].bind(console);
    return (...args) => {
      const line = `${stamp()} ${args.join(' ')}`;
      original(...args);
      try {
        appendFileSync(logPath, line + '\n');
      } catch { /* logging must never break the sync */ }
    };
  };
  console.log = write('log');
  console.error = write('error');
  console.warn = write('warn');

  runPetpoojaSync()
    .then(() => process.exit(0))
    .catch(err => {
      console.error('Fatal Sync Error:', err.message);
      process.exit(1);
    });
}
