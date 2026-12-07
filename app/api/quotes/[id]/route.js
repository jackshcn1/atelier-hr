/**
 * app/api/quotes/[id]/route.js — one quote.
 *
 * What it answers
 *   GET     the quote and its lines, in the same shape a saved quote answers
 *           in — so the page that opens a quote and the page that saves one
 *           cannot disagree
 *   DELETE  take the quote off the book (the number it carried is not reused)
 */
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { quoteShape } from '../../../../lib/quotes.js';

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

/** The word a person sees when the write was refused because of who they are. */
function writeRefused(error) {
  const message = error?.message || '';
  if (/row-level security|permission denied|not authorized/i.test(message)) {
    return 'Only an administrator, or somebody with the quotes permission, can work with the quote book.';
  }
  return message;
}

/**
 * Read one quote.
 */
export async function GET(req, { params }) {
  const { token, supabase } = clientFor(req);
  if (!token) {
    return NextResponse.json({ error: 'Sign in to read the quote book.' }, { status: 401 });
  }

  const id = params?.id;
  if (!id) {
    return NextResponse.json({ error: 'Which quote?' }, { status: 400 });
  }

  const { data: quote, error } = await supabase
    .from('quotes')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!quote) {
    return NextResponse.json({ error: 'That quote is not on the book.' }, { status: 404 });
  }

  const { data: lines, error: linesErr } = await supabase
    .from('quote_lines')
    .select('*')
    .eq('quote_id', quote.id)
    .order('position');

  if (linesErr) {
    return NextResponse.json({ error: linesErr.message }, { status: 500 });
  }

  return NextResponse.json(quoteShape(quote, lines || []));
}

/**
 * Take a quote off the book.
 *
 * The number it carried is not given back — a number that has been on a
 * document must never be on another one.
 */
export async function DELETE(req, { params }) {
  const { token, supabase } = clientFor(req);
  if (!token) {
    return NextResponse.json({ error: 'Sign in to change the quote book.' }, { status: 401 });
  }

  const id = params?.id;
  if (!id) {
    return NextResponse.json({ error: 'Which quote?' }, { status: 400 });
  }

  const { error } = await supabase.from('quotes').delete().eq('id', id);
  if (error) {
    return NextResponse.json({ error: writeRefused(error) }, { status: 403 });
  }
  return NextResponse.json({ removed: id });
}
