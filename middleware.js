import { createServerClient } from '@supabase/ssr';
import { NextResponse } from 'next/server';

// Runs before every page request. If there's no logged-in session, send
// the visitor to /login instead of letting any page render. This is the
// gate that was missing before — RLS protects the DATA, this protects
// the PAGES themselves.
export async function middleware(request) {
  let response = NextResponse.next({ request: { headers: request.headers } });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    }
  );

  const { data: { user } } = await supabase.auth.getUser();

  const isLoginPage = request.nextUrl.pathname.startsWith('/login');
  // The privacy policy and the terms are read by people who have no account
  // here — Google's consent screen asks for both, and a policy behind a
  // login is no policy.
  const isPublicPage =
    request.nextUrl.pathname === '/privacy' || request.nextUrl.pathname === '/terms';
  // The membership check asks whether an email may ask for a login code, and
  // the login-code route sends it. Both have to be answered **before** anybody
  // has signed in — that is the whole point of them — so they are the API
  // routes the session gate lets through.
  const isPublicApi = request.nextUrl.pathname.startsWith('/api/auth/');

  if (!user && !isLoginPage && !isPublicPage && !isPublicApi) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  return response;
}

// Apply to every route except static assets — including the homepage.
// /api/sync is excluded: it is the machine-to-machine Petpooja sync endpoint
// and authenticates with its own shared secret, not a Supabase session.
// The anchor matters — /api/sync-petpooja must stay behind the session gate.
// Anything with a file extension in its name is a static asset and is left
// out too — the letterhead's logo is one of them, and the document must
// still print when the session has just expired.
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/sync$|.*\\..*).*)'],
};
