/**
 * app/api/quote-settings/route.js — our own details, as the proforma carries
 * them.
 *
 * One row holds them: the billing address, the bank details, the default
 * terms and the contact details on the letterhead. They are read by the
 * document and by the form, and written from the settings page.
 *
 *   GET    the details, for the document to print
 *   PUT    change them
 *
 * Reading them needs the quote book — the details are on every quote the
 * company sends. Changing them needs the permission to manage the quote
 * settings.
 */

import { NextResponse } from 'next/server';
import { requirePermission } from '../../../lib/access.js';
import { getSupabase } from '../../../lib/supabaseServer.js';
import { readQuoteSettings, settingsFromRow, settingsToRow } from '../../../lib/quoteSettings.js';

export const dynamic = 'force-dynamic';

/**
 * The details as they stand.
 */
export async function GET(req) {
  const { error: denied } = await requirePermission(req, 'view_quotes');
  if (denied) return denied;

  const settings = await readQuoteSettings(getSupabase());
  return NextResponse.json({ settings });
}

/**
 * Change them.
 */
export async function PUT(req) {
  const { profile, denied } = await requirePermission(req, 'manage_quote_settings');
  if (denied) return denied;

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'That could not be read.' }, { status: 400 });
  }
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'There was nothing to save.' }, { status: 400 });
  }

  const row = settingsToRow(body.settings || body);
  row.updated_at = new Date().toISOString();
  row.updated_by = profile?.id || null;

  const { data, error: writeError } = await getSupabase()
    .from('quote_settings')
    .upsert(row)
    .select()
    .maybeSingle();
  if (writeError) {
    return NextResponse.json({ error: writeError.message }, { status: 500 });
  }

  return NextResponse.json({ settings: settingsFromRow(data) });
}