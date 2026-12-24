// lib/vendorName.js — one way to name a vendor.
//
// A bill carries its supplier's name as text, and the same supplier can be
// spelled more than one way: a branch tag in brackets ("COCHIN LIMRA SALES
// [BR]"), a missing apostrophe, a different space. Two spellings of one
// supplier are two vendors on the books — and the money splits between them,
// so each row shows less than it should and a certificate filed against one
// is invisible on the other.
//
// So a vendor's identity is its NORMALISED name, and the rule is applied to
// BOTH sides of every comparison: the name on the bill and the name on the
// vendor list. That is the same rule the purchase refresh already uses to
// stop a third party's tag giving a bill a second identity.
//
// The rule is deliberately conservative. It strips a trailing bracketed tag
// (the house rule, from `cleanVendorName`) and ignores case and punctuation.
// It does NOT guess that two different-looking names are the same company —
// that is a judgement the owner makes, and `scripts/merge-vendor-duplicates.mjs`
// is where it is recorded.
//
// A trailing legal form is stripped too ("& CO", "private limited"), because
// that is the same trick the bracketed tag is: a suffix added by whoever
// wrote the bill, which must not give a supplier a second identity. The
// common Indian trade words ("ENTERPRISES", "STORES", "TRADERS") are NOT
// stripped — they are part of the name, and two suppliers can carry them.
//
// Initials written apart are joined up too ("K R Agency" is "KR Agency"),
// because that is the same supplier spelled two ways and not a question about
// which company it is.

import { cleanVendorName } from './expenseHelpers.js';

// A legal form at the end of a name: "& CO", "AND COMPANY", "PRIVATE LIMITED",
// "PVT LTD", "LLP", "INC". Read after "&" has already become "and".
const LEGAL_SUFFIX =
  /\s+(and co|and company|co|private limited|pvt ltd|private ltd|ltd|limited|llp|inc)$/;

// Initials written apart are the same initials written together.
//
// "K R Agency" and "KR Agency" are one agency written two ways — a space
// between the initials is how one person types it and how another does not.
// It is a spelling difference, not a question about which company it is, so
// the rule settles it on its own.
//
// The space is only dropped between SINGLE letters, so "K R Agency" becomes
// "kr agency" while "BSP VEGETABLES" keeps its spaces — a longer word is
// never joined to its neighbour, and two different suppliers cannot be
// brought together by accident.
const SPACED_INITIALS = /\b([a-z])(?:\s+([a-z]))+\b/g;

/**
 * The key two vendor names are compared by.
 *
 * "COCHIN LIMRA SALES-TVM [BR]" → "cochin limra sales tvm"
 * "Wholegrains - The Baker's Hub" → "wholegrains the baker s hub"
 * "S IBRAHIM & CO" → "s ibrahim"
 * "K R Agency" → "kr agency"
 *
 * @param {string} name
 * @returns {string}
 */
export function vendorNameKey(name) {
  const cleaned = cleanVendorName(name)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // A name that IS the suffix ("CO", "AND CO") keeps its own letters.
  const withoutSuffix = cleaned.replace(LEGAL_SUFFIX, '').trim();
  const key = withoutSuffix || cleaned;

  // Initials written apart are the same initials written together.
  return key.replace(SPACED_INITIALS, (match) => match.replace(/\s+/g, ''));
}

/**
 * Whether two names are the same vendor under the rule above.
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function sameVendor(a, b) {
  const keyA = vendorNameKey(a);
  return keyA.length > 0 && keyA === vendorNameKey(b);
}

/**
 * Whether two names may be the same supplier, when one of them may be
 * written short.
 *
 * `sameVendor()` is the strict rule: the two names are the same once they are
 * normalised. This is the loose one, for the place where a **person** has
 * written the name and may have written only part of it — the accountant's
 * sheet holds "AMBROSIA" where Petpooja writes "Ambrosia - The Classic
 * Bakehouse", and those are one supplier.
 *
 * So the shorter name must be a whole run of words inside the longer one, and
 * long enough to mean something. Two names that share nothing are two
 * suppliers, whatever their invoice numbers say — two suppliers can each have
 * a bill numbered 236, and a number on its own is not an identity.
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function sameSupplier(a, b) {
  const keyA = vendorNameKey(a);
  const keyB = vendorNameKey(b);
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;

  const [short, long] = keyA.length <= keyB.length ? [keyA, keyB] : [keyB, keyA];
  // A name of a few letters ("KR", "CO") is inside too many other names to
  // mean anything on its own.
  if (short.length < 4) return false;

  const words = long.split(' ');
  for (let start = 0; start < words.length; start++) {
    for (let end = start + 1; end <= words.length; end++) {
      if (words.slice(start, end).join(' ') === short) return true;
    }
  }
  return false;
}

/**
 * Find the vendor a new name would duplicate.
 *
 * @param {Array<{id: number|string, name: string}>} vendors
 * @param {string} name the name being added
 * @returns {object|null} the vendor already on the list, or null
 */
export function findDuplicateVendor(vendors, name) {
  const key = vendorNameKey(name);
  if (!key) return null;
  return (vendors || []).find(v => vendorNameKey(v.name) === key) || null;
}
