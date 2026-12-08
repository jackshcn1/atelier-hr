/**
 * lib/quoteSettings.js — our own details, as the proforma carries them.
 *
 * The billing address, the bank details, the default terms and the contact
 * details on the letterhead are **ours**, and they are ours to change. They
 * live in one row of one table — `quote_settings` — so the document, the
 * form and the route that raises a quote all read the same values. There is
 * one place for each thing.
 *
 * The values in `lib/quotes.js` are what the owner's own proforma carried, and
 * they are what a fresh install starts with. They are the **fallback**: if the
 * row is missing or a field is empty, the document prints what it printed
 * before, so a broken table can never leave a customer with a blank sheet.
 */

import { BANK, CONTACT, DEFAULT_TERMS, SELLER } from './quotes.js';

/** Our details, as the owner's own proforma carried them. */
export const DEFAULT_QUOTE_SETTINGS = {
  sellerName: SELLER.name,
  bandName: SELLER.bandName,
  address: SELLER.address,
  gstin: SELLER.gstin,
  bankName: BANK.name,
  bankAccount: BANK.account,
  bankIfsc: BANK.ifsc,
  contactEmail: CONTACT.email,
  contactPhone: CONTACT.phone,
  contactAddress: CONTACT.address,
  defaultTerms: DEFAULT_TERMS,
};

/**
 * The settings as the row holds them, with the fallback for anything empty.
 *
 * @param {object|null} row
 * @returns {typeof DEFAULT_QUOTE_SETTINGS}
 */
export function settingsFromRow(row) {
  if (!row) return { ...DEFAULT_QUOTE_SETTINGS };
  const address = Array.isArray(row.address) && row.address.length
    ? row.address
    : DEFAULT_QUOTE_SETTINGS.address;
  return {
    sellerName: row.seller_name || DEFAULT_QUOTE_SETTINGS.sellerName,
    bandName: row.band_name || DEFAULT_QUOTE_SETTINGS.bandName,
    address,
    gstin: row.gstin || DEFAULT_QUOTE_SETTINGS.gstin,
    bankName: row.bank_name || DEFAULT_QUOTE_SETTINGS.bankName,
    bankAccount: row.bank_account || DEFAULT_QUOTE_SETTINGS.bankAccount,
    bankIfsc: row.bank_ifsc || DEFAULT_QUOTE_SETTINGS.bankIfsc,
    contactEmail: row.contact_email || DEFAULT_QUOTE_SETTINGS.contactEmail,
    contactPhone: row.contact_phone || DEFAULT_QUOTE_SETTINGS.contactPhone,
    contactAddress: row.contact_address || DEFAULT_QUOTE_SETTINGS.contactAddress,
    defaultTerms: row.default_terms || DEFAULT_QUOTE_SETTINGS.defaultTerms,
  };
}

/**
 * Read the settings through a client.
 *
 * @param {object} client a Supabase client
 * @returns {Promise<typeof DEFAULT_QUOTE_SETTINGS>}
 */
export async function readQuoteSettings(client) {
  const { data } = await client
    .from('quote_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle();
  return settingsFromRow(data);
}

/**
 * The settings as the row holds them, ready to be written back.
 *
 * @param {object} settings
 * @returns {object} the columns of `quote_settings`
 */
export function settingsToRow(settings) {
  const s = { ...DEFAULT_QUOTE_SETTINGS, ...(settings || {}) };
  return {
    id: 1,
    seller_name: s.sellerName,
    band_name: s.bandName,
    address: Array.isArray(s.address) ? s.address : [],
    gstin: s.gstin,
    bank_name: s.bankName,
    bank_account: s.bankAccount,
    bank_ifsc: s.bankIfsc,
    contact_email: s.contactEmail,
    contact_phone: s.contactPhone,
    contact_address: s.contactAddress,
    default_terms: s.defaultTerms,
  };
}
