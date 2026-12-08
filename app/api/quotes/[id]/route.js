/**
 * app/api/quotes/[id]/route.js — one quote.
 *
 * What it answers
 *   GET     the quote and its lines, in the same shape a saved quote answers
 *           in — so the page that opens a quote and the page that saves one
 *           cannot disagree — and the versions of it, so the page can show
 *           what it was revised into
 *   PATCH   cancel the quote, or bring it back. A cancelled quote stays on
 *           the book with its status showing
 *   DELETE  take the quote off the book (the number it carried is not reused)
 */
import { requirePermission } from '../../../../lib/access.js';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { quoteShape, QUOTE_STATUSES } from '../../../../lib/quotes.js';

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
 * One quote, its lines, and every version of it.
 *
 * The versions are the point: a quote that has been revised is one quote with
 * a few versions, and the page has to be able to show them.
 *
 * @param {object} supabase
 * @param {string} id
 * @returns {Promise<{quote: object|null, lines: object[], versions: object[]}>}
 */
async function readQuote(supabase, id) {
  const { data: quote, error } = await supabase
    .from('quotes')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) return { error: error.message, status: 500 };
  if (!quote) return { error: 'That quote is not on the book.', status: 404 };

  const { data: lines, error: linesErr } = await supabase
    .from('quote_lines')
    .select('*')
    .eq('quote_id', quote.id)
    .order('position');

  if (linesErr) return { error: linesErr.message, status: 500 };

  // The quote itself, and every version of the quote it belongs to.
  const masterId = quote.master_id || quote.id;
  const { data: versions, error: versionsErr } = await supabase
    .from('quotes')
    .select('*')
    .or(`id.eq.${masterId},master_id.eq.${masterId}`)
    .order('version');

  if (versionsErr) return { error: versionsErr.message, status: 500 };

  return { quote, lines: lines || [], versions: versions || [] };
}

/**
 * Read one quote.
 */
export async function GET(req, { params }) {
  const { error: denied } = await requirePermission(req, 'view_quotes');
  if (denied) return denied;

  const { token, supabase } = clientFor(req);
  if (!token) {
    return NextResponse.json({ error: 'Sign in to read the quote book.' }, { status: 401 });
  }

  const id = params?.id;
  if (!id) {
    return NextResponse.json({ error: 'Which quote?' }, { status: 400 });
  }

  const { quote, lines, versions, error, status } = await readQuote(supabase, id);
  if (error) {
    return NextResponse.json({ error }, { status });
  }

  return NextResponse.json({ ...quoteShape(quote, lines), versions });
}

/**
 * Cancel a quote, or bring it back.
 *
 * **A cancelled quote stays on the book.** It was entered in error, and the
 * point of cancelling it is that it is still there to be seen and put right —
 * a quote that has been sent to a customer must never vanish.
 *
 * Cancelling a quote cancels every version of it: a revision of a cancelled
 * quote is cancelled too.
 */
export async function PATCH(req, { params }) {
  const { error: denied } = await requirePermission(req, 'manage_quotes');
  if (denied) return denied;

  const { token, supabase } = clientFor(req);
  if (!token) {
    return NextResponse.json({ error: 'Sign in to change the quote book.' }, { status: 401 });
  }

  const id = params?.id;
  if (!id) {
    return NextResponse.json({ error: 'Which quote?' }, { status: 400 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'The request could not be read.' }, { status: 400 });
  }

  const status = String(body?.status || '').trim();
  if (!QUOTE_STATUSES.includes(status)) {
    return NextResponse.json({ error: 'A quote is either active or cancelled.' }, { status: 400 });
  }

  const { data: quote, error: readErr } = await supabase
    .from('quotes')
    .select('id, master_id')
    .eq('id', id)
    .maybeSingle();
  if (readErr) {
    return NextResponse.json({ error: readErr.message }, { status: 500 });
  }
  if (!quote) {
    return NextResponse.json({ error: 'That quote is not on the book.' }, { status: 404 });
  }

  const masterId = quote.master_id || quote.id;
  const { error } = await supabase
    .from('quotes')
    .update({ status })
    .or(`id.eq.${masterId},master_id.eq.${masterId}`);

  if (error) {
    return NextResponse.json({ error: writeRefused(error) }, { status: 403 });
  }

  // The same shape the read of one quote answers in.
  const { quote: read, lines, versions } = await readQuote(supabase, id);
  return NextResponse.json({ ...quoteShape(read, lines), versions });
}

/**
 * Take a quote off the book.
 *
 * The number it carried is not given back — a number that has been on a
 * document must never be on another one.
 */
export async function DELETE(req, { params }) {
  const { error: denied } = await requirePermission(req, 'manage_quotes');
  if (denied) return denied;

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
