/**
 * lib/gstin.js — the rules of a GST number.
 *
 * A GSTIN is **fifteen characters**, and the last one is a **check digit**
 * computed from the other fourteen. That is all this file knows, and that is
 * enough to catch the mistake that actually happens: **a number typed by
 * hand, with one character wrong**.
 *
 * ```
 * 32 AABCP3229N 2 Z E
 *    |  |        | | └─ the check digit
 *    |  |        | └─── 'Z', fixed
 *    |  |        └───── how many registrations this PAN has in this state
 *    |  └────────────── the PAN of the business
 *    └───────────────── the state that issued it
 * ```
 *
 * ## Not every GST number is that shape
 *
 * **Most** are — but there are others, and they are legal: a number on a
 * **TAN** instead of a PAN (a tax deductor may register on one), a **UIN**
 * (an embassy, a UN body), a **non-resident's** number such as
 * `0717USA12345NF1`, a **temporary ID** or a **tax return preparer's** ID.
 *
 * **None of those carries a check digit**, so the check digit cannot be
 * tested on them — and **refusing one would be refusing a real number**. So
 * the check digit is enforced only on a number in the ordinary shape, and a
 * number of any other kind is let through with a note saying that it is not
 * the usual format. See `readGstin()`.
 *
 * ## What this proves, and what it does not
 *
 * **A correct check digit does not mean the number is real.** It means the
 * number is *written* correctly — that the fourteen characters and the
 * fifteenth agree. Only the GST register itself can say the business exists,
 * and that is a lookup on the GST portal (see `GST_PORTAL_SEARCH`), which is
 * a page for a person, with a captcha, and not an API.
 *
 * ## The check digit
 *
 * A modulus-36 checksum with alternating weights of 1 and 2, the same family
 * as ISO 7064. Each character's value is its place in
 * `0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ`; the product with its weight is
 * folded back into one digit by adding its quotient and remainder over 36;
 * and the check digit is what is left to bring the total to a multiple of 36.
 *
 * **The last character is the least reliable one** — a wrong character
 * anywhere else also changes it — so a mismatch says *there is a typo
 * somewhere*, and the number given is what the check digit would have to be
 * for the fourteen characters before it.
 *
 * **It was proved against real numbers, not against a blog.** GSTN's own
 * manual uses `07AEFPA4963B1ZY`, and it agrees. So do the seller's own
 * `32ACLFA9308E1ZL` and the customers on the books. The example on
 * `indianperson.com` (`27AACCM9910C1Z5`) is **wrong** — that page's weights
 * and its own worked answer disagree with each other — so it is not used.
 */

/** The characters a GSTIN is written in, in the order the checksum counts. */
const CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** How many characters a GSTIN has. */
export const GSTIN_LENGTH = 15;

/**
 * The state a GSTIN's first two characters name.
 *
 * **25 and 28 are not in it** — Daman and Diu was merged into 26, and
 * Andhra Pradesh moved to 37 — and 97 and 99 are the two special ones.
 */
export const GST_STATES = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
  '99': 'Centre Jurisdiction',
};

/**
 * Who a PAN belongs to — the **fourth character** of the PAN.
 *
 * **It is worth knowing**: a company's PAN says "C", a proprietorship's says
 * "P". So the number itself says whether the quote is going out to a company
 * or to a person — which is the sort of thing that is easy to get wrong when
 * a number is copied out of an old invoice.
 */
export const PAN_HOLDER_TYPES = {
  P: 'an individual',
  C: 'a company',
  H: 'a Hindu Undivided Family',
  F: 'a firm or LLP',
  A: 'an association of persons',
  T: 'a trust',
  B: 'a body of individuals',
  L: 'a local authority',
  J: 'an artificial juridical person',
  G: 'a government department',
};

/**
 * The **fourteenth character** of an ordinary registration.
 *
 * **It is 'Z' almost always**, but the law does not fix it, and GSTN's own
 * examples show other letters and digits. The set is the one GSTN documents:
 * `Z`, the digits, `A`, `B` and `E` to `J`.
 */
const ENTITY_LAST = /^[Z1-9ABE-J]$/;

/**
 * The shape of the **ten characters in the middle** of an ordinary
 * registration — the PAN: five letters, four digits, one letter.
 */
const PAN_SHAPE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

/**
 * Where a GST number is looked up on the GST portal.
 *
 * **It is a page for a person, with a captcha, and not an API.** GSTN does
 * not publish a free, open API: its APIs go to licensed GST Suvidha
 * Providers, and the public taxpayer search is deliberately a human form.
 */
export const GST_PORTAL_SEARCH = 'https://services.gst.gov.in/services/searchtp';

/**
 * A GSTIN, cleaned up.
 *
 * **Spaces and dashes are taken out and the letters are made upper** — a GST
 * number has none of those, so a person typing them has made a mistake
 * rather than meant anything by them.
 *
 * @param {string} value
 * @returns {string}
 */
export function normaliseGstin(value) {
  return String(value || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
}

/**
 * The check digit for the first fourteen characters.
 *
 * @param {string} first14 — fourteen characters
 * @returns {string|null} the check character, or null when the text is not
 *   made of characters the checksum knows
 */
export function gstinCheckDigit(first14) {
  const text = String(first14 || '');
  if (text.length !== 14) return null;
  let total = 0;
  for (let i = 0; i < 14; i++) {
    const value = CHARSET.indexOf(text[i]);
    if (value < 0) return null;
    const product = value * (i % 2 === 0 ? 1 : 2);
    total += Math.floor(product / 36) + (product % 36);
  }
  return CHARSET[(36 - (total % 36)) % 36];
}

/**
 * Is this a GST number that is written correctly?
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isValidGstin(value) {
  const gstin = normaliseGstin(value);
  if (gstin.length !== GSTIN_LENGTH) return false;
  return gstinCheckDigit(gstin.slice(0, 14)) === gstin[14];
}

/**
 * Read a GST number, and say what is wrong with it if something is.
 *
 * **The one place the rules live** — the quote form and the route that saves
 * a quote both ask this, so the two cannot disagree about whether a number
 * is right.
 *
 * ## Not every GST number is the ordinary shape
 *
 * **Most** GST numbers are two digits of state, a PAN, a registration number,
 * `Z` and a check digit — and **that** is the shape the check digit can be
 * tested on. But there are others, and they are legal:
 *
 * - a **TAN** instead of a PAN (a tax deductor may register on one),
 * - a **UIN** (an embassy, a UN body),
 * - a **non-resident's** number — `0717USA12345NF1` and the like,
 * - a **temporary ID** or a **tax return preparer's** ID.
 *
 * **None of those carries a check digit**, so the check digit cannot be
 * tested on them, and **refusing one would be refusing a real number**. So
 * the rule is narrow on purpose: **the check digit is only enforced on a
 * number that is in the ordinary shape.** A number of any other kind is let
 * through with a note saying so, and the person is sent to the portal to
 * check it.
 *
 * @param {string} value
 * @returns {object} `{ ok, gstin, stateCode, stateName, pan, holder,
 *   holderName, entity, expected, reason, note, ordinary }`
 */
export function readGstin(value) {
  const gstin = normaliseGstin(value);
  const out = {
    gstin,
    ok: false,
    ordinary: false,
    stateCode: '',
    stateName: '',
    pan: '',
    holder: '',
    holderName: '',
    entity: '',
    expected: '',
    reason: '',
    note: '',
  };

  if (!gstin) return out;

  if (gstin.length !== GSTIN_LENGTH) {
    out.reason = `A GST number is ${GSTIN_LENGTH} characters — ${gstin.length} so far.`;
    return out;
  }

  out.stateCode = gstin.slice(0, 2);
  out.pan = gstin.slice(2, 12);
  out.holder = gstin[5];
  out.entity = gstin[12];
  out.stateName = GST_STATES[out.stateCode] || '';

  // **Is this the ordinary shape?** A PAN in the middle, and the fourteenth
  // character one of the ones an ordinary registration carries.
  out.ordinary = PAN_SHAPE.test(out.pan) && ENTITY_LAST.test(gstin[13]);

  if (!out.ordinary) {
    // **A number of another kind — a TAN, a UIN, a non-resident's, a
    // temporary ID.** It is fifteen characters, which is all that can be said
    // about it here, so it is let through and the person is sent to the
    // portal to check it.
    out.ok = true;
    out.note = 'This is not the usual format — check it on the GST portal.';
    return out;
  }

  out.holderName = PAN_HOLDER_TYPES[out.holder] || 'a business';

  out.expected = gstinCheckDigit(gstin.slice(0, 14)) || '';
  if (out.expected !== gstin[14]) {
    // **The last character is the least reliable one** — a wrong character
    // anywhere else changes it too. So the answer says what it would have to
    // be, and does not pretend to know which character is the wrong one.
    out.reason = `There is a typo — the last character should be “${out.expected}”.`;
    return out;
  }

  out.ok = true;

  // **A state code we do not have on file.** The check digit covers the state
  // code, so a number that gets this far is internally consistent — but the
  // prefix is one we cannot name, and saying so is better than guessing.
  if (!out.stateName) {
    out.note = `“${out.stateCode}” is not a state code we have on file — check the number on the GST portal.`;
  }

  return out;
}

/**
 * The GST number, said in a line.
 *
 * @param {string} value
 * @returns {string} empty when there is nothing to say
 */
export function gstinSummary(value) {
  const read = readGstin(value);
  if (!read.ok) return '';
  if (!read.ordinary) return 'a GST number of the special kind';
  const bits = [read.stateName, `PAN ${read.pan}`, read.holderName];
  return bits.filter(Boolean).join(' · ');
}
