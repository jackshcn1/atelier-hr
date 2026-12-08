import { requirePermission } from '../../../lib/access.js';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import {
  calendarEntries,
  calendarFigures,
  cadenceLabel,
  CADENCES,
  CALENDAR_WINDOW_DAYS,
  markOpenJobs,
  nextServiceDue,
} from '../../../lib/calendar.js';

/**
 * app/api/calendar/route.js — what is coming up.
 *
 * One reading of three sets of dates that are already on the books:
 *
 *   a routine service   an asset with a service schedule
 *   a compliance date   a licence that expires, a duty that comes round again
 *   a warranty          the last day of the maker's cover
 *
 * The planning is in `lib/calendar.js`, so the page and this route read the
 * same dates. **Nothing is created here**: a routine that comes due is
 * something the owner schedules, not something that appears on its own.
 */

export async function GET(req) {
  const { error: denied } = await requirePermission(req, 'view_calendar');
  if (denied) return denied;

  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return NextResponse.json({ error: 'Sign in to see the calendar.' }, { status: 401 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      global: { headers: { Authorization: 'Bearer ' + token } },
      auth: { persistSession: false },
    },
  );

  const [assetsRes, complianceRes, jobsRes] = await Promise.all([
    supabase.from('assets').select('*').order('asset_number'),
    supabase.from('compliance_items').select('*').order('id'),
    supabase.from('maintenance_jobs').select('id, asset_serial, status, service_type'),
  ]);

  const error = assetsRes.error || complianceRes.error || jobsRes.error;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const assets = assetsRes.data || [];
  const entries = markOpenJobs(
    calendarEntries({ assets, complianceItems: complianceRes.data || [] }),
    jobsRes.data || [],
  );

  // The service schedules, each with the date it is next due.
  const routines = assets
    .filter(asset => asset.maintenance_cadence)
    .map(asset => ({
      asset_number: asset.asset_number,
      name: asset.name,
      cadence: asset.maintenance_cadence,
      cadence_label: cadenceLabel(asset.maintenance_cadence),
      task: asset.maintenance_task || 'Routine service',
      since: asset.maintenance_since || null,
      next_due: nextServiceDue(asset),
    }))
    .sort((a, b) => String(a.next_due || '').localeCompare(String(b.next_due || '')));

  return NextResponse.json({
    entries,
    figures: calendarFigures(entries),
    routines,
    cadences: CADENCES,
    windowDays: CALENDAR_WINDOW_DAYS,
  });
}
