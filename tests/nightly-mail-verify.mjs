/**
 * tests/nightly-mail-verify.mjs
 *
 * The nightly pull sends **one** mail a day, and it reports **what actually
 * happened**.
 *
 * It used to get this wrong in a way that mattered: the mail went out
 * *before* the pull, so it could only ever describe the moment before it —
 * it said the books were missed even on a day when the noon pull went on to
 * finish and put everything right. Worse, because that mail marked the day
 * as "already told", the mail that reports an actual failure never went out
 * at all.
 *
 * These checks pin the rule down:
 *
 *   - a pull that finished says the books are up to date;
 *   - a pull that did not finish says that, and says what failed;
 *   - a pull that finished on time says nothing at all;
 *   - and only one of them goes out in a day.
 *
 * Run: npm run test:nightly-mail
 */

import assert from 'node:assert/strict';

import {
  caughtUpMessage,
  missedMessage,
  pullMailOutcome,
} from '../lib/nightlyPull.js';

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${error.message}`);
    process.exitCode = 1;
  }
}

console.log('\nWhich mail a run sends');

await check('a run that caught the morning up says the books are up to date', () => {
  const outcome = pullMailOutcome({
    ok: true,
    afterNoon: true,
    morningPullMissed: true,
    alreadyTold: false,
  });
  assert.equal(outcome, 'caught-up');
});

await check('a run that finished on time says nothing at all', () => {
  const outcome = pullMailOutcome({
    ok: true,
    afterNoon: true,
    morningPullMissed: false,
    alreadyTold: false,
  });
  assert.equal(outcome, 'none');
});

await check('a run in the morning is not a catch-up — it is the morning pull', () => {
  // The computer was switched on at nine, the job did the morning pull, and
  // there is nothing to catch up. Nothing is said.
  const outcome = pullMailOutcome({
    ok: true,
    afterNoon: false,
    morningPullMissed: true,
    alreadyTold: false,
  });
  assert.equal(outcome, 'none');
});

await check('a run that did not finish says so', () => {
  const outcome = pullMailOutcome({
    ok: false,
    afterNoon: true,
    morningPullMissed: true,
    alreadyTold: false,
  });
  assert.equal(outcome, 'failed');
});

await check('a failure in the morning is a failure too', () => {
  const outcome = pullMailOutcome({
    ok: false,
    afterNoon: false,
    morningPullMissed: false,
    alreadyTold: false,
  });
  assert.equal(outcome, 'failed');
});

await check('only one mail goes out in a day, whatever happens after', () => {
  // The owner has been told today already. Nothing more is said — not by the
  // failure, and not by a catch-up.
  assert.equal(
    pullMailOutcome({ ok: false, afterNoon: true, morningPullMissed: true, alreadyTold: true }),
    'none',
  );
  assert.equal(
    pullMailOutcome({ ok: true, afterNoon: true, morningPullMissed: true, alreadyTold: true }),
    'none',
  );
});

console.log('\nWhat the mails say');

await check('the catch-up mail says the books are up to date', () => {
  const message = caughtUpMessage('The morning pull never happened. This run has caught it up.');
  assert.match(message.subject, /up to date/);
  assert.match(message.text, /The books are up to date\./);
  assert.match(message.html, /The books are up to date/);
});

await check('the catch-up mail never says the books were missed', () => {
  const message = caughtUpMessage('The morning pull never happened. This run has caught it up.');
  assert.doesNotMatch(message.subject, /not pulled/i);
  assert.doesNotMatch(message.text, /not pulled/i);
  assert.doesNotMatch(message.html, /not pulled/i);
});

await check('the catch-up mail says why it is going out', () => {
  const message = caughtUpMessage('The computer was not switched on this morning.');
  assert.match(message.text, /not switched on this morning/);
  assert.match(message.html, /not switched on this morning/);
});

await check('the failure mail says the books were not pulled, and why', () => {
  const message = missedMessage('2 Petpooja report(s) did not come through.');
  assert.match(message.subject, /not pulled/);
  assert.match(message.text, /2 Petpooja report\(s\) did not come through/);
  assert.match(message.html, /did not come through/);
});

await check('both mails carry the day they are about', () => {
  const caughtUp = caughtUpMessage('Because.');
  const missed = missedMessage('Because.');
  const today = new Date().toISOString().slice(0, 10);
  assert.ok(caughtUp.subject.includes(today) || caughtUp.subject.includes('today'));
  assert.match(caughtUp.subject, /\(\d{4}-\d{2}-\d{2}\)/);
  assert.match(missed.subject, /\(\d{4}-\d{2}-\d{2}\)/);
});

await check('a detail is put into the mail without breaking the page', () => {
  const message = missedMessage('Because.', 'the report said <b>no</b> & "stop"');
  assert.match(message.html, /&lt;b&gt;no&lt;\/b&gt; &amp; &quot;stop&quot;|no&lt;\/b&gt; &amp; "stop"/);
  assert.doesNotMatch(message.html, /<b>no<\/b>/);
});

console.log(`\n${passed} checks passed.`);
if (process.exitCode) console.error('Some checks failed.');
