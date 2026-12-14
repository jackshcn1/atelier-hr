/**
 * lib/gstLookup.js — asking the GST register about a number.
 *
 * ## Why this file exists at all
 *
 * The owner asked whether the GST portal could be plugged into the quote form,
 * so that an employee types a GST number and the legal address comes back by
 * itself. The honest answer is that **the portal itself cannot**:
 *
 *   - **GSTN publishes no free, open API.** Its APIs are issued only to
 *     licensed *GST Suvidha Providers* (GSPs) under a signed agreement.
 *   - **The public taxpayer search is deliberately a human form**, with a
 *     captcha, and it is documented as a page for a person — no request
 *     format, no rate contract, no support obligation.
 *   - **Automating it would be circumventing an anti-bot control**, in breach
 *     of GSTN's terms, brittle in the worst way (a silent break means a quote
 *     goes out with the wrong address), and it risks the outlet's own IP
 *     being blocked for its own filings.
 *
 * So **this file never touches the captcha'd portal**. It talks to a *sanctioned*
 * route: a GST verification API operated by a GSP, reached with a key the
 * owner holds. The key lives in the environment as `GST_LOOKUP_API_KEY`, and
 * **without it this file does nothing at all** — which is the honest state to
 * be in, and the state the app ships in.
 *
 * ## What it does without any key
 *
 * **It answers from our own records first.** The company master
 * (`quote_companies`) already holds the legal name, the address and the GST
 * number of every company we have quoted. A customer we have quoted before is
 * answered from that — instantly, for free, and with no third party involved.
 * That is the common case, and it costs nothing.
 *
 * ## What it does with a key
 *
 * It asks the provider, and hands back the **legal name** and the **registered
 * address** — the two things a quote has to get right.
 *
 * ## What it never claims
 *
 * **A number that comes back from the register is a number that is registered.**
 * The check digit in `lib/gstin.js` proves a number is *written* correctly;
 * the register proves the business *exists*. Neither proves that the address
 * is current — but the register's address is the one on file with the tax
 * department, which is the address a quote has to use.
 */

import { readGstin } from './gstin.js';

/**
 * The provider this file speaks to.
 *
 * **One provider, one shape.** A different provider is a different set of
 * field names, and the fields are read in exactly one place — here — so
 * changing provider is a change to this file and to nothing else.
 */
export const GST_LOOKUP_PROVIDER = 'gstinapi.in';

const PROVIDER_URL = 'https://gstinapi.in/v1/gstin';

/**
 * Is the register reachable?
 *
 * **The key is the whole of it.** No key means no automatic pull, and the
 * quote form says so plainly rather than pretending.
 *
 * @returns {boolean}
 */
export function lookupConfigured() {
  return Boolean(process.env.GST_LOOKUP_API_KEY);
}

/**
 * The plain words for a code, so the person reading the form is not reading
 * a code.
 *
 * @param {string} code
 * @returns {string}
 */
export function lookupReason(code) {
  switch (code) {
    case 'not_configured':
      return 'Automatic lookup is not set up — look the number up on the GST portal and type the address in.';
    case 'invalid':
      return 'That GST number is not written correctly.';
    case 'not_found':
      return 'The GST register has no business under this number.';
    case 'inactive':
      return 'This GST number is not active on the register.';
    case 'refused':
      return 'The GST lookup service refused the request. Try again in a moment.';
    case 'exhausted':
      return 'The GST lookup service has no free lookups left for now.';
    case 'unreachable':
      return 'The GST lookup service could not be reached.';
    default:
      return 'The GST number could not be looked up.';
  }
}

/**
 * Our own answer, from the company master.
 *
 * **A company we have quoted before is already on file** — its legal name,
 * its address and its GST number, kept by the quote book itself. This is the
 * free answer, and it is the answer for most customers.
 *
 * @param {object} supabase a service-role client
 * @param {string} gstin the number, already normalised
 * @returns {Promise<object|null>}
 */
async function fromOurRecords(supabase, gstin) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('quote_companies')
    .select('name, address, gst')
    .eq('gst', gstin)
    .limit(1);
  if (error) return null;
  const row = (data || [])[0];
  if (!row) return null;
  return {
    ok: true,
    source: 'our_records',
    gstin,
    legalName: row.name || '',
    tradeName: '',
    address: row.address || '',
    status: '',
    taxpayerType: '',
  };
}

/**
 * The register's answer.
 *
 * @param {string} gstin the number, already normalised
 * @returns {Promise<object>}
 */
async function fromTheRegister(gstin) {
  const key = process.env.GST_LOOKUP_API_KEY;
  if (!key) return { ok: false, code: 'not_configured' };

  let res;
  let body = {};
  try {
    res = await fetch(`${PROVIDER_URL}/${encodeURIComponent(gstin)}`, {
      headers: { 'x-api-key': key, accept: 'application/json' },
      cache: 'no-store',
    });
  } catch {
    return { ok: false, code: 'unreachable' };
  }

  if (res.status === 401 || res.status === 403) return { ok: false, code: 'refused' };
  if (res.status === 429) return { ok: false, code: 'exhausted' };

  try {
    body = await res.json();
  } catch {
    return { ok: false, code: 'unreachable' };
  }

  const data = body?.data || {};
  const failed = body?.success === false || body?.status === false || !res.ok;
  if (failed) {
    const message = String(body?.message || body?.error || '').toLowerCase();
    if (message.includes('invalid') || message.includes('not found') || message.includes('notfound')) {
      return { ok: false, code: 'not_found' };
    }
    if (message.includes('api key') || message.includes('unauthor') || message.includes('invalid key')) {
      return { ok: false, code: 'refused' };
    }
    if (message.includes('limit') || message.includes('quota') || message.includes('exhaust')) {
      return { ok: false, code: 'exhausted' };
    }
    return { ok: false, code: 'not_found' };
  }

  const status = String(data.status || '');
  if (status && !/active/i.test(status)) {
    return { ok: false, code: 'inactive', status };
  }

  // **The address comes as it is, and the pincode is put on the end** if the
  // provider kept it apart — a postal address without its pincode is not the
  // registered address.
  let address = String(data.address || '').trim();
  const pincode = String(data.pincode || '').trim();
  if (pincode && !address.replace(/\s/g, '').endsWith(pincode)) {
    address = address ? `${address}, ${pincode}` : pincode;
  }

  return {
    ok: true,
    source: 'register',
    gstin,
    legalName: String(data.legal_name || '').trim(),
    tradeName: String(data.trade_name || '').trim(),
    address,
    status,
    taxpayerType: String(data.taxpayer_type || '').trim(),
  };
}

/**
 * What the register says about a number.
 *
 * **Our own records are asked first**, so a customer we have quoted before
 * costs nothing and comes back instantly. The register is asked only for a
 * customer we have not seen.
 *
 * @param {string} value the number as it was typed
 * @param {object} [options]
 * @param {object} [options.supabase] a client to ask about our own records
 * @returns {Promise<object>} `{ ok, code, reason, source, legalName, address, ... }`
 */
export async function lookupGstin(value, options = {}) {
  const read = readGstin(value);
  if (!read.gstin) return { ok: false, code: '', reason: '' };
  if (!read.ok) {
    return { ok: false, code: 'invalid', reason: read.reason, gstin: read.gstin };
  }

  const ours = await fromOurRecords(options.supabase, read.gstin);
  if (ours) return { ...ours, reason: '' };

  const theirs = await fromTheRegister(read.gstin);
  if (theirs.ok) return { ...theirs, reason: '' };

  return { ...theirs, gstin: read.gstin, reason: lookupReason(theirs.code) };
}
