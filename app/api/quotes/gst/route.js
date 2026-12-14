/**
 * app/api/quotes/gst/route.js — the quote form's one way to ask about a GST
 * number.
 *
 * **What it answers**
 *   GET              whether automatic lookup is set up, and with whom
 *   GET ?gstin=…     what the GST register says about that number
 *
 * ## Why the numbers are checked on the server and not only on the form
 *
 * The form tells the person straight away that a number is written wrongly.
 * But a form can be posted straight to, so **the route checks again** — the
 * same rules, from the same place (`lib/gstin.js`), so the two cannot
 * disagree.
 *
 * ## Why the lookup lives behind a key
 *
 * GSTN publishes no free, open API, and its public taxpayer search is a
 * captcha'd page for a person — so **this route never touches the portal**.
 * It talks to a GST verification API operated by a licensed provider, and only
 * when the owner has put a key in the environment. Without a key the route
 * still answers, and says plainly that automatic lookup is not set up.
 *
 * ## What it will not do
 *
 * It will not ask about a number that is not written correctly, and it will not
 * spend a provider's credits on one. A number that fails the check is
 * answered from our own records or not at all.
 */
import { requirePermission } from '../../../../lib/access.js';
import { NextResponse } from 'next/server';
import { getSupabase } from '../../../../lib/supabaseServer.js';
import {
  GST_LOOKUP_PROVIDER, lookupConfigured, lookupGstin,
} from '../../../../lib/gstLookup.js';

/**
 * Say what the register knows about a GST number.
 */
export async function GET(req) {
  const { denied } = await requirePermission(req, 'manage_quotes');
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const gstin = String(searchParams.get('gstin') || '').trim();

  // **No number asked for** — the form is only asking whether the register is
  // reachable, so it can show the right control.
  if (!gstin) {
    return NextResponse.json({
      configured: lookupConfigured(),
      provider: GST_LOOKUP_PROVIDER,
    });
  }

  let supabase = null;
  try {
    supabase = getSupabase();
  } catch {
    // **No service key** — the books cannot be asked, so the register is the
    // only way left, and it may not be set up either.
    supabase = null;
  }

  const result = await lookupGstin(gstin, { supabase });
  return NextResponse.json(result);
}
