/**
 * tests/receivables-refresh-verify.mjs
 *
 * The button that brings the money owed by customers up to date, on the spot.
 *
 * Three things have to hold. It asks for the **Due Payment report and
 * nothing else** — the money owed by customers is a balance, and it comes from
 * one report. It asks for it **finance-only**, because the variable-pay
 * figures and the pay periods are paused and a refresh must never touch them.
 * And it is **not a purchase refresh** — a refresh may only ever pull the
 * purchase reports, so the sync route would refuse one beside group 5 before
 * it read anything.
 *
 * Run: npm run test:receivables
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RECEIVABLES_REPORT,
  RECEIVABLES_REPORT_GROUP,
  receivablesRefreshLines,
  receivablesRefreshUrl,
} from '../lib/receivablesRefresh.js';
import { parseRefreshRequest, REFRESH_REPORTS } from '../lib/purchaseRefresh.js';
import { REPORT_GROUPS, REPORT_NAMES } from '../scripts/petpooja-sync.mjs';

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

console.log('the refresh of the money owed by customers');

const url = new URL(receivablesRefreshUrl('https://atelier.test/finance/cash-record'));

await check('it asks for the Due Payment report and nothing else', () => {
  const group = url.searchParams.get('group');
  if (group !== RECEIVABLES_REPORT_GROUP) throw new Error(`group ${group}`);
  const reports = REPORT_GROUPS[Number(group)] || [];
  if (reports.length !== 1) throw new Error(`group ${group} holds ${reports.join(', ')}`);
  if (reports[0] !== RECEIVABLES_REPORT) throw new Error(`group ${group} holds ${reports[0]}`);
  if (!REPORT_NAMES.includes(RECEIVABLES_REPORT)) throw new Error(`${RECEIVABLES_REPORT} is not a report`);
});

await check('it asks for it finance-only, so the payroll is left alone', () => {
  if (url.searchParams.get('finance') !== '1') throw new Error('the run was not finance-only');
});

await check('it is not a purchase refresh — the sync route would refuse one here', () => {
  if (url.searchParams.has('refresh')) throw new Error('the request names a refresh');
  const parsed = parseRefreshRequest(url.searchParams, {
    groupReports: REPORT_GROUPS[Number(url.searchParams.get('group'))],
  });
  if (!parsed.ok) throw new Error(parsed.error);
  if (parsed.refresh) throw new Error('the request was taken for a refresh');
});

await check('a refresh beside this report is refused by the rules', () => {
  const result = parseRefreshRequest(new URLSearchParams('refresh=90'), {
    groupReports: REPORT_GROUPS[Number(RECEIVABLES_REPORT_GROUP)],
  });
  if (result.ok) throw new Error('a refresh beside the Due Payment report was allowed');
  if (result.status !== 400) throw new Error(`it answered ${result.status}`);
  // And the reason it would be refused is that it is not a purchase report.
  if (REFRESH_REPORTS.includes(RECEIVABLES_REPORT)) {
    throw new Error('the Due Payment report is a purchase report — the rules are wrong');
  }
});

await check('the address it calls is the sync route', () => {
  if (url.pathname !== '/api/sync') throw new Error(url.pathname);
});

await check('the lines worth reading are the ones about the money owed', () => {
  const logs = [
    '🚀 Starting Petpooja Automated Variable Pay Sync...',
    '  📅 Active Pay Period: 2026-11-20 to 2026-12-19',
    '  📦 Report group: 5 (due_payment)',
    '  Pulling Due Payment report from March 04, 2026 (2026-03-04 to 2026-12-11)...',
    '  📊 B2B Credit Recovery: Pass=true, Overdue=3, Outstanding=₹1006135',
    '  💳 Money owed by customers (2026-12): 16 open invoice(s), ₹10,06,135',
    '  ⏸️ Not writing the variable-pay metric b2b_credit — variable pay is paused.',
    '  🧭 Chromium mode: default',
  ];
  const lines = receivablesRefreshLines(logs);
  if (lines.length !== 3) throw new Error(`${lines.length} lines: ${lines.join(' | ')}`);
  if (!lines.some((line) => line.includes('16 open invoice(s)'))) {
    throw new Error('the amount found was not among the lines');
  }
  if (!lines.some((line) => line.includes('Overdue=3'))) {
    throw new Error('the overdue count was not among the lines');
  }
  if (!lines.some((line) => line.includes('March 04, 2026'))) {
    throw new Error('the window read was not among the lines');
  }
  // The noise is left out, and the emoji is taken off the front.
  if (lines.some((line) => /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(line))) {
    throw new Error('a line still carries its emoji');
  }
  if (lines.some((line) => line.includes('Chromium'))) throw new Error('the browser chatter came through');
});

await check('a failure is said out loud too', () => {
  const lines = receivablesRefreshLines([
    '  ⚠️ Could not save the money owed by customers: no rows returned',
    '  ⚠️ Could not sync Due Payment Report: the report timed out',
  ]);
  if (lines.length !== 2) throw new Error(`${lines.length} lines`);
  if (!lines[0].startsWith('Could not save')) throw new Error(lines[0]);
});

await check('the route asks for it the way it was tested here', () => {
  const source = readFileSync(
    new URL('../app/api/finance/sync/receivables/route.js', import.meta.url),
    'utf8',
  );
  if (!source.includes('receivablesRefreshUrl')) {
    throw new Error('the route does not use the shared address');
  }
  // The address is written in one place. A group number typed into the route
  // would be a second place, and the two could drift apart.
  if (/searchParams\.set\('group'/.test(source)) {
    throw new Error('the route writes the group itself');
  }
});

console.log(`\n${passed} checks pass.`);
