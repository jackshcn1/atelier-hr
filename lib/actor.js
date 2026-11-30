// lib/actor.js — who is making the change.
//
// A record of what happened is only worth keeping if it says **who** did it.
// "Super Admin" on every line is not a record of who did what — it is a
// placeholder that reads like a fact.
//
// So the person is looked up from the token that made the request: their
// display name if the app knows one, and their email address if it does not.

import { createClient } from '@supabase/supabase-js';

/**
 * The person behind a token.
 *
 * @param {object} supabase a client (service-role or the person's own)
 * @param {string} token the access token from the request
 * @returns {Promise<string>} a name to write into a record
 */
export async function currentActor(supabase, token) {
  if (!token) return 'Someone';
  try {
    const { data: userData } = await supabase.auth.getUser(token);
    const user = userData?.user;
    if (!user) return 'Someone';
    const { data: profile } = await supabase
      .from('profiles')
      .select('display_name, email')
      .eq('id', user.id)
      .maybeSingle();
    return profile?.display_name || profile?.email || user.email || 'Someone';
  } catch {
    return 'Someone';
  }
}

/**
 * The same, straight from a request — for routes that build their own
 * client with the service key.
 *
 * @param {Request} req
 * @returns {Promise<string>}
 */
export async function actorFromRequest(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return 'Someone';
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false } },
  );
  return currentActor(supabase, token);
}
