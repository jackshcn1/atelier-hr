/**
 * app/api/finance/sync/receivables/route.js — bring the money owed by
 * customers up to date, now.
 *
 * The figure on the Cashflow page is what Petpooja's Due Payment report said
 * the last time it was read. The nightly pull reads it once a day, so a bill
 * paid during the day is still on the books as money owed until the next
 * morning.
 *
 * This route asks for that reading on the spot. It is the run the schedule
 * makes, for one report and nothing else.
 *
 * ## The request is the one the nightly makes, for one report
 *
 * `?group=5` is the Due Payment report. `finance=1` is required, because a
 * refresh must never touch the variable-pay figures or the pay periods:
 * closing a cycle is a payroll decision, and the variable pay side is paused.
 *
 * The sync route is called **in this process**, with the shared secret read
 * from this server's own environment. The secret never leaves the server and
 * never reaches the browser — the person who pressed the button is already
 * signed in, and this route asks *that* before it does anything.
 *
 * ## What the run leaves behind, and what is put back
 *
 * The sync engine is told its mode and its report through the environment, and
 * it does not clear them when it is done. A serverless instance is reused, so
 * a refresh that set them would leave them behind for the **next** request it
 * served — and the next request may be the nightly pull, which must read the
 * running cycle and not a one-off report. So every one of those settings is
 * put back the way it was found.
 */

import { requirePermission } from '../../../../../lib/access.js';
import { isAdmin } from '../../../../../lib/sessionUser.js';
import { restoreEngineSettings, snapshotEngineSettings } from '../../../../../lib/syncEngineSettings.js';
import {
  receivablesRefreshLines,
  receivablesRefreshUrl,
} from '../../../../../lib/receivablesRefresh.js';
import { POST as SYNC_POST } from '../../../sync/route.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request) {
  // The person has to be able to see the figure before they may pull it.
  const { profile, denied } = await requirePermission(request, 'view_finance');
  if (denied) return denied;

  // Only an administrator may run this: it opens a browser on Petpooja and
  // writes to the books.
  if (!isAdmin(profile)) {
    return Response.json(
      { success: false, error: 'Only an administrator can run this.' },
      { status: 403 },
    );
  }

  if (!process.env.SYNC_SECRET) {
    return Response.json(
      { success: false, error: 'The sync secret is not set on this server.' },
      { status: 500 },
    );
  }

  // The browser that reads Petpooja is the serverless one — a Linux build
  // that only runs on the hosted site. So this check is for the deployed
  // site, and it says so plainly rather than failing with a browser error.
  if (!process.env.VERCEL) {
    return Response.json(
      {
        success: false,
        error: 'This check runs on the deployed site — Petpooja is only reached from there.',
      },
      { status: 400 },
    );
  }

  // The same request the nightly makes, for the Due Payment report only.
  const url = receivablesRefreshUrl(request.url);

  // Save the engine's settings before the run, so they can be put back after.
  const saved = snapshotEngineSettings();

  let body;
  let status = 200;
  try {
    const response = await SYNC_POST(
      new Request(url, {
        method: 'POST',
        headers: { 'x-sync-secret': process.env.SYNC_SECRET },
      }),
    );
    status = response.status;
    body = await response.json();
  } catch (error) {
    body = { ok: false, error: error?.message || String(error) };
    status = 500;
  } finally {
    // Put the engine's settings back the way they were found, so the next
    // request this instance serves is not given this run's report.
    restoreEngineSettings(saved);
  }

  // The lines worth reading: what the money owed by customers now is, and
  // anything that went wrong with it. The rest of the engine's chatter is
  // left alone.
  const lines = receivablesRefreshLines(body?.logs);

  if (!body?.ok) {
    return Response.json(
      {
        success: false,
        error: body?.error || 'Petpooja could not be read.',
        lines,
      },
      { status: status >= 400 ? status : 500 },
    );
  }

  return Response.json({
    success: true,
    data: {
      durationMs: body.durationMs ?? null,
      lines,
    },
  });
}
