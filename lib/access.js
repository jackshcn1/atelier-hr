/**
 * lib/access.js — the server's answer to "may this person open this?".
 *
 * The navigation hides what a person may not open, so the menu and the access
 * agree. But a menu is not a lock: the URL can still be typed, and the route
 * can still be called. So **every route asks here before it hands anything
 * over**, and the answer comes from the same catalogue the menu reads — one
 * list of features, one answer, two places that ask.
 *
 * The person is found from the token that made the request, the same way the
 * rest of the server finds them.
 *
 * **The refusals are written with the plain `Response`, not with Next's own.**
 * `next/server` cannot be loaded outside the framework, and this module is
 * loaded outside it by the route checks — which is how the finance routes are
 * tested against the live books. The plain `Response` is what the other
 * routes use anyway, so this is the house way round.
 */

import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { can, PERMISSIONS } from './permissions.js';

/** The service client, made on first use — a route is loaded long before it is called. */
let service = null;

function serviceClient() {
  if (service) return service;
  service = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false } },
  );
  return service;
}

/**
 * The access token on a request.
 *
 * @param {Request} req
 * @returns {string}
 */
export function tokenFromRequest(req) {
  return (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
}

/**
 * The person's profile row.
 *
 * @param {string} userId
 * @returns {Promise<object|null>}
 */
async function profileById(userId) {
  const { data } = await serviceClient()
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  return data || null;
}

/**
 * The person behind a request — their profile row.
 *
 * **A request can say who it is in two ways.** A script or an API client
 * sends the access token in the `Authorization` header; a page in the browser
 * often sends nothing at all and lets the session cookie speak. Both are
 * read here, so a route can ask the same question whichever way it was
 * called.
 *
 * @param {Request} req
 * @returns {Promise<object|null>}
 */
export async function profileFromRequest(req) {
  const token = tokenFromRequest(req);
  if (token) {
    try {
      const { data: { user } } = await serviceClient().auth.getUser(token);
      if (user) {
        const profile = await profileById(user.id);
        if (profile) return profile;
      }
    } catch {
      // Fall through to the cookie.
    }
  }

  // The session cookie, as the browser sends it.
  try {
    const jar = req.cookies?.getAll?.() || [];
    if (!jar.length) return null;
    const client = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      {
        cookies: {
          getAll: () => jar,
          // Nothing is written here — this is a read.
          setAll: () => {},
        },
      },
    );
    const { data: { user } } = await client.auth.getUser();
    if (!user) return null;
    return await profileById(user.id);
  } catch {
    return null;
  }
}

/**
 * May this person open this feature?
 *
 * @param {object|null} profile
 * @param {string} key
 * @returns {boolean}
 */
export function allowed(profile, key) {
  return can(profile, key);
}

/**
 * The refusal a route returns when the person may not have what they asked
 * for. It says what is needed, and it does not say who may open it.
 *
 * @param {string} key
 * @returns {Response}
 */
export function refused(key) {
  const known = PERMISSIONS[key];
  const what = known ? known.label.toLowerCase() : 'that';
  return Response.json(
    { error: `You do not have access to ${what}. Ask an administrator for it.` },
    { status: 403 },
  );
}

/**
 * The gate every route with a permission goes through.
 *
 * It answers with the profile when the way is open, and with the refusal
 * when it is not — so a route reads as two lines and cannot forget to check.
 *
 * **A revoked account is refused before anything else.** An employee who has
 * left, or whose access has been taken away, must not be able to read
 * anything — not even the pages an administrator would open. The refusal
 * carries `signOut`, so the browser knows to end the session.
 *
 * The answer is called **denied**, not `error`: the routes already call their
 * own database error `error`, and two `const { error }` in one function is a
 * syntax error rather than a mistake.
 *
 * @param {Request} req
 * @param {string} key
 * @returns {Promise<{profile: object|null, denied: Response|null}>}
 */
export async function requirePermission(req, key) {
  const profile = await profileFromRequest(req);
  if (!profile) {
    return {
      profile: null,
      denied: Response.json({ error: 'Sign in to continue.' }, { status: 401 }),
    };
  }
  if (profile.access_status === 'revoked' || profile.access_status === 'inactive') {
    return {
      profile,
      denied: Response.json(
        { error: 'Your access has been revoked. Please sign in again.', signOut: true },
        { status: 401 },
      ),
    };
  }
  if (!allowed(profile, key)) return { profile, denied: refused(key) };
  return { profile, denied: null };
}
