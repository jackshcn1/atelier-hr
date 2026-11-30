// lib/googleOAuth.js — where the Google OAuth client lives.
//
// The site asks Google to sign a person in, so it needs an OAuth client: an
// id and a secret.
//
// They are given two ways:
//
//   GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET   in the environment
//                                                              (Vercel)
//   scripts/google-oauth-client.json                        the file Google
//                                                              Cloud downloads
//
// The file is gitignored, so the secret in it is never committed — the same
// arrangement as the service account's key, and the same reason: the file
// stays on the machine that made it.
//
// This module deliberately does not import Google's client library. A page
// that only wants to say "the Google sign-in is not set up yet" should not
// pay for the whole of it.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** The client file Google Cloud downloads, on a machine that has it. */
const LOCAL_CLIENT_PATH = join(here, '..', 'scripts', 'google-oauth-client.json');

/**
 * The client's id and secret, from whichever of the two places holds them.
 *
 * @returns {{clientId: string, clientSecret: string}|null} null when neither
 *   place has them
 */
export function oauthCredentials() {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (clientId && clientSecret) return { clientId, clientSecret };

  if (!existsSync(LOCAL_CLIENT_PATH)) return null;

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(LOCAL_CLIENT_PATH, 'utf8'));
  } catch {
    return null;
  }

  // Google writes a web application's details under "web" and a desktop
  // application's under "installed". Either will do.
  const client = parsed.web || parsed.installed || {};
  if (!client.client_id || !client.client_secret) return null;

  return { clientId: client.client_id, clientSecret: client.client_secret };
}

/** Is the Google sign-in set up on this machine? */
export function oauthConfigured() {
  return Boolean(oauthCredentials());
}
