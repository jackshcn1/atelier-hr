/**
 * app/api/quotes/companies/route.js — the companies we have quoted before.
 *
 * The quote form suggests these while the company name is being typed, and
 * choosing one fills in its address and GST number. So it answers with the
 * companies whose name contains what was typed, the ones we have quoted most
 * often first.
 *
 * What it answers
 *   GET ?q=guide     the companies that match, up to ten of them
 */
import { requirePermission } from '../../../../lib/access.js';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

/** A client that acts as the signed-in person, so the database's own rules apply. */
function clientFor(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return { token: null, supabase: null };
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    },
  );
  return { token, supabase };
}

/**
 * Read the companies on record.
 */
export async function GET(req) {
  const { error: denied } = await requirePermission(req, 'view_quotes');
  if (denied) return denied;

  const { token, supabase } = clientFor(req);
  if (!token) {
    return NextResponse.json({ error: 'Sign in to read the quote book.' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const query = String(searchParams.get('q') || '').trim();

  let asked = supabase
    .from('quote_companies')
    .select('id, name, address, gst, quote_count, last_quoted_at')
    .order('quote_count', { ascending: false })
    .order('last_quoted_at', { ascending: false })
    .limit(10);

  // An empty box still shows the ones we know, so the first quote for a
  // company we have quoted before is one click away.
  if (query) {
    asked = asked.ilike('name', `%${query}%`);
  }

  const { data, error } = await asked;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ companies: data || [] });
}
