/**
 * lib/googleUserDrive.js — Google, as the restaurant's own account.
 *
 * A service account cannot put a file into Drive. Google gives a service
 * account no storage of its own, so an upload it makes is refused with
 * "Service Accounts do not have storage quota" — the account may be given
 * access to the folder, but it still owns nothing, and Drive will not store
 * the file.
 *
 * So a Google account connects to the site once, through Google's own
 * sign-in, and the upload is made **as that account**. The file is then owned
 * by the account, it lands in the folder, and the person who signed in can
 * open it.
 *
 * Which account connects is a choice, not a fixed one: the account has to be
 * able to write to the invoice folder, and it owns the files the site uploads.
 * Any other account is left untouched by the site.
 *
 * Only the refresh token is kept, in the database, and it never leaves the
 * server. The access token is not stored at all — it is fetched fresh each
 * time, and thrown away afterwards.
 *
 * ## Two connections
 *
 * The site now talks to Google in two ways: **Drive** (the invoice files) and
 * the **Business Profile** (our own listing's reviews). Each is a separate
 * connection with its own permission, kept apart so that one being refused or
 * expiring cannot take the other with it. The names and the permissions live
 * in `lib/googleConnections.js`; this file holds the parts that need Google's
 * client library.
 */

import { google } from 'googleapis';
import { Readable } from 'node:stream';
import { getSupabase } from './supabaseServer.js';
import { INVOICE_FOLDER_ID, driveFileLink } from './googleDrive.js';
import { oauthCredentials } from './googleOAuth.js';
import {
  DEFAULT_PROVIDER,
  connectionStatus,
  oauthConfigured,
  providerByKey,
  providerScopes,
} from './googleConnections.js';

export { oauthConfigured, connectionStatus };

/** Where Google sends the person back to. It has to match the console exactly. */
export function redirectUri() {
  return (
    process.env.GOOGLE_OAUTH_REDIRECT_URI ||
    'https://atelier-hr-inky.vercel.app/api/google-drive/callback'
  );
}

function oauthClient() {
  const credentials = oauthCredentials();
  if (!credentials) {
    throw new Error(
      'Google is not set up: GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET must both be set.',
    );
  }
  return new google.auth.OAuth2(
    credentials.clientId,
    credentials.clientSecret,
    redirectUri(),
  );
}

/**
 * The link that starts the sign-in.
 *
 * `access_type: offline` is what asks for a refresh token — without it the
 * connection would last an hour and then stop.
 *
 * Each connection asks for **its own** permissions. A person who agrees to
 * read our Business Profile listing has not agreed to hand over their Drive,
 * and the two are never asked for together by accident.
 *
 * @param {string} state
 * @param {string} [provider]
 */
export function consentUrl(state, provider = DEFAULT_PROVIDER) {
  return oauthClient().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: true,
    scope: providerScopes(provider),
    state,
  });
}

/** The saved connection, if there is one. */
async function tokenRow(provider = DEFAULT_PROVIDER) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('google_drive_tokens')
    .select('*')
    .eq('provider', providerByKey(provider))
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

/**
 * Is an account connected?
 *
 * @returns {Promise<{connected: boolean, email: string|null, reason?: string}>}
 */
export async function driveConnection() {
  return connectionStatus('google');
}

/**
 * The Drive client, acting as the connected account.
 *
 * The refresh token is exchanged for an access token here, in memory, and the
 * access token is never written down.
 *
 * A refresh token can stop working — Google expires the token of an app
 * whose consent screen is in *Testing* status after seven days, and a person
 * can revoke the connection at any time. That is caught here and said plainly
 * rather than surfacing as a failed upload.
 */
export async function userDriveClient() {
  const row = await tokenRow('google');
  if (!row?.refresh_token) {
    const error = new Error('A Google account is not connected to the site yet.');
    error.code = 'NOT_CONNECTED';
    throw error;
  }
  const client = oauthClient();
  client.setCredentials({ refresh_token: row.refresh_token });
  return {
    drive: google.drive({ version: 'v3', auth: client }),
    email: row.account_email || null,
  };
}

/**
 * An access token for one of the connections.
 *
 * The refresh token is exchanged here, in memory, and the access token is
 * never written down.
 *
 * **The permissions Google granted come back with it**, and that matters: a
 * person can agree to the sign-in and leave a permission unticked, and the
 * Business Profile API then turns the request away with "insufficient
 * authentication scopes" — a sentence that means nothing to the person
 * reading it. The scope is asked for so the site can say what is actually
 * missing.
 *
 * @param {string} [provider]
 * @returns {Promise<{accessToken: string, scope: string[], email: string|null}>}
 */
export async function accessTokenFor(provider = DEFAULT_PROVIDER) {
  const name = providerByKey(provider);
  const row = await tokenRow(name);
  if (!row?.refresh_token) {
    const error = new Error('That Google account is not connected to the site yet.');
    error.code = 'NOT_CONNECTED';
    throw error;
  }

  const client = oauthClient();
  client.setCredentials({ refresh_token: row.refresh_token });

  try {
    const { token, res } = await client.getAccessToken();
    const granted = String(res?.data?.scope || '').split(/\s+/).filter(Boolean);
    return { accessToken: token, scope: granted, email: row.account_email || null };
  } catch (error) {
    // A refresh token can stop working — Google expires the token of an app
    // whose consent screen is in *Testing* status after seven days, and a
    // person can revoke the connection at any time.
    if (isDeadConnection(error)) {
      const dead = new Error(
        'The Google connection has expired. Connect the account again and it will work.',
      );
      dead.code = 'DEAD_CONNECTION';
      throw dead;
    }
    throw error;
  }
}

/**
 * Which account a token belongs to.
 *
 * Google's Business Profile API does not say, and the site has to: a page
 * that shows a listing's reviews has to say whose reviews they are.
 *
 * @param {string} accessToken
 * @returns {Promise<string|null>}
 */
export async function userinfoEmail(accessToken) {
  if (!accessToken) return null;
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.email || null;
  } catch {
    return null;
  }
}

/**
 * Did Google turn the connection away?
 *
 * `invalid_grant` is what Google says when the refresh token has expired or
 * been revoked; `unauthorized` is what it says when the account has pulled
 * the connection apart.
 */
export function isDeadConnection(error) {
  const raw = String(error?.message || '') + String(error?.response?.data?.error || '');
  return /invalid_grant|unauthorized|token has been expired|revoked/i.test(raw);
}

/**
 * Forget a connection that no longer works.
 *
 * The token is then gone, so the site asks to connect again instead of
 * failing with an error nobody can act on.
 *
 * Only the connection named is forgotten — the Drive connection and the
 * Business Profile connection are apart, and neither takes the other with it.
 */
export async function clearConnection(provider = DEFAULT_PROVIDER) {
  const supabase = getSupabase();
  const { error } = await supabase
    .from('google_drive_tokens')
    .delete()
    .eq('provider', providerByKey(provider));
  if (error) throw error;
}

/**
 * Keep the connection. Re-connecting replaces it.
 *
 * @param {{provider?: string, refreshToken: string, accountEmail?: string, connectedBy?: string}} input
 */
export async function saveConnection({
  provider = DEFAULT_PROVIDER,
  refreshToken,
  accountEmail,
  connectedBy,
}) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('google_drive_tokens')
    .upsert(
      {
        provider: providerByKey(provider),
        refresh_token: refreshToken,
        account_email: accountEmail || null,
        connected_by: connectedBy || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'provider' },
    )
    .select()
    .maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * Which account signed in?
 *
 * The access token has to be carried by an OAuth client, not handed over as a
 * bare string: a string is read as an API key by the Drive library, and Drive
 * turns an API key away with "API keys are not supported by this API".
 *
 * The options are for the test, which points the client at a local server and
 * looks at what the request actually carries.
 *
 * @param {string} accessToken
 * @param {object} [options]
 * @returns {Promise<string|null>}
 */
export async function accountEmail(accessToken, options = {}) {
  const auth = new google.auth.OAuth2();
  auth.setCredentials({ access_token: accessToken });
  const drive = google.drive({ version: 'v3', auth, ...options });
  const res = await drive.about.get({ fields: 'user' });
  return res.data?.user?.emailAddress || null;
}

/**
 * Put a file into the invoice folder, as the connected account.
 *
 * @param {{folderId?: string, name: string, mimeType: string, body: Buffer}} input
 * @returns {Promise<{fileId: string, link: string, name: string, mimeType: string}>}
 */
export async function uploadInvoiceToDrive({ folderId, name, mimeType, body }) {
  const target = folderId || INVOICE_FOLDER_ID;
  if (!target) throw new Error('No Drive folder for the invoices.');

  const { drive } = await userDriveClient();

  const res = await drive.files.create({
    requestBody: { name, mimeType, parents: [target] },
    media: {
      mimeType,
      // The upload client wants a stream, not a buffer.
      body: Readable.from(body),
    },
    fields: 'id, name, mimeType, webViewLink',
  });

  const fileId = res.data.id;
  if (!fileId) throw new Error('The file was not saved to Drive.');

  return {
    fileId,
    link: driveFileLink(fileId),
    name: res.data.name || name,
    mimeType: res.data.mimeType || mimeType,
  };
}

/**
 * Where the photographs of finished work go.
 *
 * **Not into the invoice folder.** That folder is the accountant's own — it is
 * where a Google Form writes the bills in — and a picture of a welded plate
 * has no business sitting among them. The photographs get a folder of their
 * own, in the account connected to the site, where the owner will find them.
 */
export const JOB_PHOTO_FOLDER_NAME = 'Atelier - Maintenance job photos';

/**
 * Where an asset's own photograph goes.
 *
 * A folder of its own, apart from the repair photographs: one is "what the
 * work looked like when it was finished", the other is "what this thing is".
 */
export const ASSET_PHOTO_FOLDER_NAME = 'Atelier - Asset photos';

/**
 * Where an asset's purchase invoice goes.
 *
 * **Not into the accountant's folder.** That folder is where the bills from
 * the sheet live, and an asset's invoice is a different record — it belongs
 * with the assets, in a folder of its own.
 */
export const ASSET_INVOICE_FOLDER_NAME = 'Atelier - Asset invoices';

/**
 * Where a petty cash receipt goes.
 *
 * **Not into the accountant's folder.** That folder is where the bills from
 * the sheet live, and the receipt for ₹200 of vegetables is a different
 * record. The receipts get a folder of their own, and each file is named
 * after the voucher number it belongs to — so the folder reads as the voucher
 * book: EXP0001, EXP0002 and so on.
 */
export const PETTY_CASH_FOLDER_NAME = 'Atelier - Petty cash receipts';

/**
 * Where a logbook attachment goes.
 *
 * A folder of its own, for the same reason the receipts have one: a
 * photograph of the day's paper is a different record from the petty cash
 * receipt book, and the two must not be filed together.
 */
export const LOGBOOK_FOLDER_NAME = 'Atelier - Logbook attachments';

/**
 * Where a signed copy of an owner complimentary bill goes.
 *
 * **A folder of its own, for the same reason the receipts have one.** The
 * owner's own bills are a different record from a petty cash receipt or a
 * bill from the accountant's sheet, and each file is named after the bill it
 * belongs to — so the folder reads as the register does.
 */
export const OWNER_COMPLIMENTARY_FOLDER_NAME = 'Atelier - Owner complimentary bills';

/**
 * A folder in the connected account's Drive, found or made.
 *
 * Drive will make a second folder with the same name without being asked
 * twice, so the folder is looked for first and only made when it is not
 * there. The name is a fixed one, so it is safe to put in Drive's own query.
 *
 * @param {object} drive the Drive client
 * @param {string} name the folder's name
 * @returns {Promise<string>} the folder's id
 */
export async function ensureFolder(drive, name) {
  try {
    const found = await drive.files.list({
      q: `name = '${name}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: 'files(id, name)',
      pageSize: 5,
    });
    const hit = (found.data.files || [])[0];
    if (hit?.id) return hit.id;
  } catch (_) {
    // A folder that cannot be looked for is simply made.
  }

  const made = await drive.files.create({
    requestBody: { name, mimeType: 'application/vnd.google-apps.folder' },
    fields: 'id, name',
  });
  if (!made.data?.id) throw new Error('The folder for the job photographs could not be made.');
  return made.data.id;
}

/**
 * A photograph of a completed job, into the connected account's Drive.
 *
 * @param {{jobId: string, assetSerial?: string, name: string, mimeType: string, body: Buffer}} input
 * @returns {Promise<{fileId: string, link: string, name: string, mimeType: string}>}
 */
export async function uploadJobPhotoToDrive({ jobId, assetSerial, name, mimeType, body }) {
  const { drive } = await userDriveClient();
  const folderId = await ensureFolder(drive, JOB_PHOTO_FOLDER_NAME);

  // The file is named after the job, so the folder reads as a list of jobs.
  const fileName = `${assetSerial || 'JOB'}-${jobId}-${name}`;

  const res = await drive.files.create({
    requestBody: { name: fileName, mimeType, parents: [folderId] },
    media: { mimeType, body: Readable.from(body) },
    fields: 'id, name, mimeType, webViewLink',
  });

  const fileId = res.data.id;
  if (!fileId) throw new Error('The photograph was not saved to Drive.');

  return {
    fileId,
    link: driveFileLink(fileId),
    name: res.data.name || fileName,
    mimeType: res.data.mimeType || mimeType,
  };
}

/**
 * A file into a folder of its own, in the connected account's Drive.
 *
 * The folder is found or made, so the first upload makes it and every later
 * one lands in the same place.
 *
 * @param {{folderName: string, fileName: string, mimeType: string, body: Buffer}} input
 * @returns {Promise<{fileId: string, link: string, name: string, mimeType: string}>}
 */
export async function uploadFileToFolder({ folderName, fileName, mimeType, body }) {
  const { drive } = await userDriveClient();
  const folderId = await ensureFolder(drive, folderName);

  const res = await drive.files.create({
    requestBody: { name: fileName, mimeType, parents: [folderId] },
    media: { mimeType, body: Readable.from(body) },
    fields: 'id, name, mimeType, webViewLink',
  });

  const fileId = res.data.id;
  if (!fileId) throw new Error('The file was not saved to Drive.');

  return {
    fileId,
    link: driveFileLink(fileId),
    name: res.data.name || fileName,
    mimeType: res.data.mimeType || mimeType,
  };
}

/**
 * What to say when an upload to Drive fails.
 *
 * The same three things can go wrong whether the file is a bill's invoice, a
 * petty cash receipt or an asset's photograph, so the answer is worked out
 * once, here, and every route that uploads uses it.
 *
 * @param {Error} error the error Google raised
 * @returns {Promise<{status: number, body: object}>} what the route answers
 */
export async function driveUploadFailure(error) {
  // The account has not been connected yet — that is the one thing the person
  // can fix themselves, so it says exactly what to do.
  if (error?.code === 'NOT_CONNECTED') {
    return {
      status: 503,
      body: {
        success: false,
        error:
          'A Google account is not connected to the site yet. Open Settings → Google Drive and ' +
          'press "Connect Google Drive", then attach the file again.',
        connectUrl: '/api/google-drive/connect',
      },
    };
  }

  // The connection was there and has stopped working — Google expires the
  // token of an app whose consent screen is in Testing status, and a person
  // can revoke it. The token is forgotten, so the site asks to connect again.
  if (isDeadConnection(error)) {
    await clearConnection().catch(() => {});
    return {
      status: 503,
      body: {
        success: false,
        error:
          'The Google connection has stopped working — it may have expired or been revoked. ' +
          'Open Settings → Google Drive and press "Connect Google Drive" again.',
        connectUrl: '/api/google-drive/connect',
      },
    };
  }

  const status = error?.response?.status;
  if (status === 403) {
    const raw = String(error?.message || '');
    // Google says which of the two things is missing.
    const apiOff = raw.includes('Drive API has not been used');
    return {
      status: 503,
      body: {
        success: false,
        error: apiOff
          ? 'The Drive API is not switched on for the project. Turn it on at ' +
            'https://console.cloud.google.com/apis/library/drive.googleapis.com?project=atelier-hr-drive ' +
            'and try again.'
          : 'Google refused the upload (403). The connected account may not have access to the ' +
            'folder — share the folder with the connected account ' +
            '(Settings → Google Drive shows which one it is).',
      },
    };
  }
  if (status === 404) {
    return {
      status: 503,
      body: {
        success: false,
        error:
          'The folder was not found. The connected account has to have access to it — ' +
          'share the folder with the connected account ' +
          '(Settings → Google Drive shows which one it is).',
      },
    };
  }

  return {
    status: 500,
    body: { success: false, error: error?.message || 'The upload failed.' },
  };
}

/**
 * The file id inside a Drive link.
 *
 * Two shapes are in use: the one the site makes (`/file/d/<id>/view`) and the
 * one the Google Form writes (`open?id=<id>`). Anything that is not a Drive
 * link has no file id — that is the point of the check.
 *
 * @param {string} link
 * @returns {string|null}
 */export function driveFileId(link) {
  const raw = String(link || '').trim();
  if (!raw.startsWith('https://drive.google.com/')) return null;

  const byPath = raw.match(/\/d\/([A-Za-z0-9_-]{10,})/);
  if (byPath) return byPath[1];

  const byQuery = raw.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (byQuery) return byQuery[1];

  return null;
}

/**
 * The bytes of a file, whichever shape the library hands them over in.
 *
 * A download comes back as a Buffer, as a Blob, or as a stream, depending on
 * the library version and the response. All three have to end up as a Buffer:
 * the invoice route hands the bytes straight to the browser, and anything else
 * is a failed download.
 *
 * @param {Buffer|Blob|Readable|null} body
 * @returns {Promise<Buffer|null>}
 */
export async function fileBytes(body) {
  if (Buffer.isBuffer(body)) return body;

  if (body && typeof body.arrayBuffer === 'function') {
    return Buffer.from(await body.arrayBuffer());
  }

  if (body && typeof body.pipe === 'function') {
    const chunks = [];
    for await (const chunk of body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  return null;
}

/**
 * Read a file back from Drive, as the connected account.
 *
 * The file is served to the person through the site, so it does not matter
 * whether their own Google account could open it in Drive.
 *
 * @param {string} fileId
 * @returns {Promise<{body: Buffer, name: string, mimeType: string}>}
 */
export async function downloadFromDrive(fileId) {
  const { drive } = await userDriveClient();

  const meta = await drive.files.get({ fileId, fields: 'id, name, mimeType' });
  const res = await drive.files.get({ fileId, alt: 'media' });

  const body = await fileBytes(res.data);

  if (!body) {
    throw new Error('The invoice could not be read from Drive.');
  }

  return {
    body,
    name: meta.data.name || 'invoice',
    mimeType: meta.data.mimeType || 'application/octet-stream',
  };
}

