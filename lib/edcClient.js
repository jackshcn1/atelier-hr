/**
 * lib/edcClient.js — reading the two card machines.
 *
 * The machines are read over their own API. The portal at
 * `indusind.payswiff.com/selfy` is the same thing seen from the outside: it
 * logs in, opens the Transactions page, filters the dates and exports the
 * report. This reads the same report without a browser in the way.
 *
 * **What is asked for, and what comes back**
 *
 *   log in    the mobile number and the password, sent as the basic
 *             authorisation the portal sends
 *   the list  the payments of a window — a date, a date and a page at a time,
 *             until the machines have given up every row they hold
 *
 * **Only the successful payments are counted, and only once.** A declined
 * payment is not money, and the rules for that live in `lib/edcMachines.js`,
 * away from here.
 *
 * **The credentials are not in the code.** They come from the environment
 * first — which is where the hosted site keeps them — and from the local
 * credentials file second, so the office machine can run the same pull without
 * a second copy of a password.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { EDC_MACHINE_NAMES, edcRowsForTradingDay, edcTotals, edcWindow } from './edcMachines.js';

/** The machines' own API. */
export const EDC_API = 'https://ibl-api.payswiff.com';

/** Where a machine is asked to sign in. */
export const EDC_LOGIN_URL = `${EDC_API}/auth/secure/login`;

/** Where the payments are asked for. */
export const EDC_PAYMENT_LIST_URL = `${EDC_API}/txn-info/transactions/payment-list`;

/** How many payments are asked for at a time. */
const PAGE_SIZE = 200;

/** The most pages that will be asked for, so a wrong count cannot run away. */
const MAX_PAGES = 40;

/** How long the machines are given to answer a request for the day's payments. */
const TIMEOUT_MS = 45000;

/** How long the machines are given to answer a sign-in — the reachability test. */
const REACH_TIMEOUT_MS = 10000;

/**
 * The credentials of the two machines.
 *
 * **The environment first** — `EDC_MACHINE_1_USERNAME` and so on — because
 * that is where the hosted site keeps them. **The local credentials file
 * second**, which is the office machine's copy and is not in the repository.
 *
 * @returns {Array<{name: string, username: string, password: string}>}
 */
export function edcCredentials() {
  const fromEnv = [
    {
      name: EDC_MACHINE_NAMES[0],
      username: process.env.EDC_MACHINE_1_USERNAME,
      password: process.env.EDC_MACHINE_1_PASSWORD,
    },
    {
      name: EDC_MACHINE_NAMES[1],
      username: process.env.EDC_MACHINE_2_USERNAME,
      password: process.env.EDC_MACHINE_2_PASSWORD,
    },
  ];

  const local = localCredentials();
  return fromEnv.map((machine, index) => {
    const username = machine.username || local?.[index]?.username || '';
    const password = machine.password || local?.[index]?.password || '';
    return { name: machine.name, username, password };
  });
}

/**
 * The office machine's copy of the credentials, if it has one.
 *
 * The file is the same one the Petpooja pull keeps its credentials in, and it
 * is not in the repository — so this returns nothing on the hosted site, which
 * is right: the hosted site has them in the environment.
 *
 * @returns {Array<{username: string, password: string}>|null}
 */
function localCredentials() {
  try {
    const file = join(process.cwd(), 'scripts', 'petpooja-config.json');
    if (!existsSync(file)) return null;
    const config = JSON.parse(readFileSync(file, 'utf8'));
    const machines = [];
    for (let index = 1; index <= 2; index += 1) {
      const username = config[`EDC_MACHINE_${index}_USERNAME`];
      const password = config[`EDC_MACHINE_${index}_PASSWORD`];
      if (!username || !password) return null;
      machines.push({ username, password });
    }
    return machines;
  } catch {
    return null;
  }
}

/**
 * A request to the machines, with the reason a failure is a failure.
 *
 * **A network failure says what went wrong.** "fetch failed" is the browser's
 * way of saying nothing at all — the reason is in the cause, and the reason is
 * the difference between "the host could not be found" and "the connection was
 * refused" and "the certificate did not match". The page shows the reason, so
 * somebody can act on it.
 *
 * The request carries the headers a browser would send, because the machines'
 * own gateway treats a request that does not look like a browser's as one that
 * does not deserve an answer.
 *
 * **The first request has a short budget.** It is the one that says whether
 * the machines can be reached from here at all, and the owner should not wait
 * long to be told that they cannot.
 *
 * @param {string} url
 * @param {object} init
 * @param {number} [init.timeout] the budget for this request, in milliseconds
 * @returns {Promise<Response>}
 */
async function machineFetch(url, init = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-IN,en;q=0.9',
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        ...(init.headers || {}),
      },
      signal: init.signal || AbortSignal.timeout(init.timeout || TIMEOUT_MS),
    });
  } catch (error) {
    const cause = error?.cause || {};
    const reason = cause.code || cause.message || error.message;
    const failed = new Error(`The machines could not be reached (${reason}).`);
    // **The reason is marked, so the caller can tell this from a machine that
    // answered and said no.** The site cannot reach the machines at all — they
    // are only reachable from India — so it asks the office machine instead.
    failed.code = 'EDC_UNREACHABLE';
    throw failed;
  }
  return response;
}

/**
 * Sign in to a machine.
 *
 * @param {string} username
 * @param {string} password
 * @returns {Promise<object>} the session the machine answers to
 */
export async function edcLogin(username, password) {
  const basic = Buffer.from(`${username}:${password}`).toString('base64');
  const response = await machineFetch(EDC_LOGIN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    // **The sign-in is short-budgeted**: it says whether the machines can be
    // reached from here, and nobody should wait long to be told that they
    // cannot.
    timeout: REACH_TIMEOUT_MS,
  });

  if (!response.ok) {
    throw new Error(`The machine did not let us in (${response.status}).`);
  }

  const user = await response.json();
  if (!user || !user.authToken || !user.partyId) {
    throw new Error('The machine did not answer with a session.');
  }

  const cookies = (response.headers.getSetCookie?.() || [])
    .map((cookie) => cookie.split(';')[0])
    .join('; ');

  return {
    userId: String(user.userId || ''),
    authToken: user.authToken,
    merchantId: String(user.partyId || ''),
    cookie: cookies,
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': 'En',
      userId: String(user.userId || ''),
      authToken: user.authToken,
      merchantId: String(user.partyId || ''),
      ...(cookies ? { Cookie: cookies } : {}),
    },
  };
}

/**
 * The payments of a window, every page of them.
 *
 * @param {object} session the session from `edcLogin`
 * @param {number} fromMs
 * @param {number} toMs
 * @returns {Promise<Array<object>>}
 */
export async function edcPaymentRows(session, fromMs, toMs) {
  const rows = [];
  let expected = null;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const body = {
      fromDate: String(fromMs),
      toDate: String(toMs),
      pageId: page,
      recordsPerPage: PAGE_SIZE,
      countRequired: page === 0,
      userId: '',
      terminalId: '',
      serviceTypeList: [],
      paymentMethodList: [],
      transactionTypeList: [],
      statusList: [],
      merchantVPAsList: [],
    };

    const response = await machineFetch(EDC_PAYMENT_LIST_URL, {
      method: 'POST',
      headers: session.headers,
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      throw new Error(`The machine did not give its transactions (${response.status}).`);
    }

    const answer = await response.json();
    if (expected === null && answer.totalRecordsCount !== undefined) {
      expected = Number(answer.totalRecordsCount) || 0;
    }
    const list = Array.isArray(answer.list) ? answer.list : [];
    rows.push(...list);

    if (!list.length) break;
    if (expected !== null && rows.length >= expected) break;
  }

  return rows;
}

/**
 * What both machines took on a trading day.
 *
 * **Each machine is read on its own, and the two are added up** — the card
 * total is the card of both, and the UPI total is the UPI of both.
 *
 * @param {string} date `YYYY-MM-DD`
 * @param {Array<{name: string, username: string, password: string}>} machines
 * @returns {Promise<{card: number, upi: number, other: number, machines: Array<object>}>}
 */
export async function edcPullDay(date, machines) {
  const window = edcWindow(date);
  const rows = [];

  for (const machine of machines || []) {
    if (!machine.username || !machine.password) {
      throw new Error(`The credentials for ${machine.name} are not set.`);
    }
    const session = await edcLogin(machine.username, machine.password);
    const all = await edcPaymentRows(session, window.fromMs, window.toMs);
    const forDay = edcRowsForTradingDay(all, date);
    const totals = edcTotals(forDay);
    rows.push({
      name: machine.name,
      card: totals.card,
      upi: totals.upi,
      other: totals.other,
      counts: totals.counts,
      others: totals.others,
    });
  }

  return {
    card: Math.round(rows.reduce((total, row) => total + row.card, 0) * 100) / 100,
    upi: Math.round(rows.reduce((total, row) => total + row.upi, 0) * 100) / 100,
    other: Math.round(rows.reduce((total, row) => total + row.other, 0) * 100) / 100,
    machines: rows,
  };
}
