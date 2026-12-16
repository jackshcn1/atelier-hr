/**
 * lib/accessTrim.js — what one person's own layer needs to carry.
 *
 * **The own layer is an override, not a copy.**
 *
 * The three levels of access are the blanket (what everybody gets), the
 * person's own layer (what one person has on top of it) and the answer in
 * force (`profiles.permissions`). The middle one was holding **a full copy of
 * every key in the catalogue** — sixty-odd keys a person, almost all of them
 * saying exactly what the blanket already said.
 *
 * That is not a decision. A copy of the blanket, made at some moment in the
 * past, says nothing about the person — and it hides the blanket: a key the
 * own layer carries is the answer, whatever the blanket says, so **changing
 * the blanket changed nobody**.
 *
 * So the own layer keeps a key only when the key is **doing something**:
 *
 *   1. **The person was told otherwise.** Their own answer differs from the
 *      blanket's — they have something everybody does not, or they are shut
 *      out of something everybody has.
 *   2. **The key is holding a door shut.** A power carries what it needs to
 *      be used — "may raise a quote" carries "may read the quote book" — and
 *      a person who was told *not* to read the book keeps that refusal even
 *      when the blanket says nothing about the book at all. **A key that
 *      merely equals the blanket can still be doing work**, which is why this
 *      is worked out against the real merge and not by comparing keys.
 *
 * The rule lives here, and it calls the same `mergeAccess()` the site uses to
 * put the two layers together — so the answer cannot drift from what the
 * routes and the database's own checks enforce.
 */

import { mergeAccess } from './permissions.js';

/**
 * Are two answers the same — the same keys, and the same answer for each?
 *
 * @param {object} a
 * @param {object} b
 * @returns {boolean}
 */
export function sameAccess(a, b) {
  const left = a || {};
  const right = b || {};
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  if (leftKeys.length !== rightKeys.length) return false;
  for (let i = 0; i < leftKeys.length; i += 1) {
    if (leftKeys[i] !== rightKeys[i]) return false;
    if (left[leftKeys[i]] !== right[rightKeys[i]]) return false;
  }
  return true;
}

/**
 * The smallest own layer that gives exactly the same answer in force.
 *
 * **Each key is taken away and the answer is worked out again.** A key that
 * can be taken away without moving the answer is a copy of the blanket, and
 * it goes. A key that cannot is doing something, and it stays.
 *
 * The keys are taken in the same order every time — alphabetical — so the
 * answer does not depend on the order the keys happened to be written in. The
 * migration in the database does the same thing in the same order, and the
 * check compares the two.
 *
 * @param {object} blanket — what everybody gets
 * @param {object} own — the person's own layer, as it stands
 * @returns {{own: object, kept: string[], dropped: string[]}}
 */
export function trimOwnLayer(blanket, own) {
  const ownMap = own || {};
  const target = mergeAccess(blanket, ownMap);

  let keep = { ...ownMap };
  const kept = [];

  for (const key of Object.keys(ownMap).sort()) {
    const trial = { ...keep };
    delete trial[key];
    if (sameAccess(mergeAccess(blanket, trial), target)) {
      keep = trial;               // it was only a copy — it goes
    } else {
      kept.push(key);             // it is doing something — it stays
    }
  }

  return {
    own: keep,
    kept,
    dropped: Object.keys(ownMap).filter(key => !(key in keep)),
  };
}

/**
 * The own layer to store for a person who has been given a set of permissions
 * — a role preset, or a new account's first role.
 *
 * **The same answer, in fewer words.** What everybody already gets is not
 * written down again, so the blanket keeps governing it and the person's own
 * layer says only what is theirs.
 *
 * @param {object} blanket
 * @param {object} given — the permissions being given
 * @returns {object} the own layer to store
 */
export function ownLayerFor(blanket, given) {
  return trimOwnLayer(blanket, given).own;
}
