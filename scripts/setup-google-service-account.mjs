#!/usr/bin/env node
/**
 * scripts/setup-google-service-account.mjs — point this computer at the
 * service account, and check the key it will use.
 *
 * ## Why this exists
 *
 * The pull reads two Google Sheets — the accountant's invoice sheet and the
 * customer feedback sheet — as a **service account**. There is one account:
 *
 *   variable-pay-feedback-sync@atelier-hr-drive.iam.gserviceaccount.com
 *
 * The account it replaced, in the company project, has been **deleted**. A
 * computer still holding that key cannot work, and the failure it gives reads
 * like a Google outage ("invalid authentication credentials") rather than
 * like a key that is no longer any good. This script puts the machine right
 * and says plainly what is wrong.
 *
 * ## What it does
 *
 *   - writes the service account into `scripts/petpooja-config.json` when it
 *     is missing, or names an account that has been deleted;
 *   - points the key path at `scripts/google-service-account.json` when the
 *     old path is gone, or holds a deleted account's key;
 *   - checks that the key file is there, and **which account it belongs to** —
 *     a key file carries its own account, so the file is the truth;
 *   - changes nothing else, and can be run as often as you like.
 *
 * ## How to use it
 *
 *   node scripts/setup-google-service-account.mjs
 *
 * It is called by `scripts/setup-petpooja.mjs` and
 * `scripts/setup-nightly-sync.sh`, so a computer that is set up from scratch
 * comes up on the right account without anyone typing the address.
 *
 *   --config <path>   the settings file to look at (default: the one in this
 *                     folder)
 *   --key <path>      the key file to use (default: the one in this folder)
 */

import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  RETIRED_SERVICE_ACCOUNT_EMAILS,
  SERVICE_ACCOUNT_EMAIL,
} from '../lib/googleAuth.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** The settings file and the key file, unless the caller says otherwise. */
function readArgs(argv) {
  const out = { config: null, key: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--config') out.config = argv[i + 1];
    if (argv[i] === '--key') out.key = argv[i + 1];
  }
  return out;
}

const args = readArgs(process.argv.slice(2));

const CONFIG_PATH = args.config
  ? resolve(args.config)
  : join(__dirname, 'petpooja-config.json');

// The project folder. The settings file lives in `scripts/`, and a relative
// path in it is read from the project folder — which is where the pull runs
// from — so that is what a relative path is resolved against.
const PROJECT_ROOT = resolve(dirname(CONFIG_PATH), '..');

// What the settings should point at. The default is the relative path, which
// is how the settings file has always named it.
const KEY_TARGET = args.key || 'scripts/google-service-account.json';

/** Where a path in the settings points. A relative path is from the project. */
function absolute(path) {
  return isAbsolute(path) ? path : resolve(PROJECT_ROOT, path);
}

/**
 * The path to write into the settings.
 *
 * Relative when the file is inside the project, so that moving the folder
 * does not break it; absolute when it is not.
 */
function pathForSettings(target) {
  const full = absolute(target);
  const fromRoot = relative(PROJECT_ROOT, full);
  if (fromRoot && !fromRoot.startsWith('..') && !isAbsolute(fromRoot)) return fromRoot;
  return full;
}

/** Is this an account that has been deleted? */
function isRetired(email) {
  return RETIRED_SERVICE_ACCOUNT_EMAILS.includes(String(email || '').trim().toLowerCase());
}

/** The account a key file belongs to. A key file carries its own. */
function accountOfKeyFile(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return String(parsed.client_email || '').trim();
  } catch {
    return '';
  }
}

console.log('\n🔧 Atelier HRMS — Google service account setup\n');

if (!existsSync(CONFIG_PATH)) {
  console.log(`✗ There is no ${CONFIG_PATH}.`);
  console.log('   Run:  node scripts/setup-petpooja.mjs   (one-time setup)');
  process.exit(1);
}

let config;
try {
  config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
} catch (err) {
  console.log(`✗ Could not read ${CONFIG_PATH}: ${err.message}`);
  process.exit(1);
}

const changes = [];

// --- the account -----------------------------------------------------------
const configured = String(config.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
if (!configured) {
  config.GOOGLE_SERVICE_ACCOUNT_EMAIL = SERVICE_ACCOUNT_EMAIL;
  changes.push('the service account was added');
} else if (isRetired(configured)) {
  config.GOOGLE_SERVICE_ACCOUNT_EMAIL = SERVICE_ACCOUNT_EMAIL;
  changes.push(
    `the service account was changed from ${configured} (that account has been deleted)`,
  );
}

// --- the key file ----------------------------------------------------------
const keyPath = String(config.GOOGLE_PRIVATE_KEY_PATH || '').trim();
const keyFileThere = Boolean(keyPath) && existsSync(absolute(keyPath));
const keyAccount = keyFileThere ? accountOfKeyFile(absolute(keyPath)) : '';

if (!keyPath) {
  config.GOOGLE_PRIVATE_KEY_PATH = pathForSettings(KEY_TARGET);
  changes.push('the key file path was added');
} else if (keyFileThere && isRetired(keyAccount)) {
  config.GOOGLE_PRIVATE_KEY_PATH = pathForSettings(KEY_TARGET);
  changes.push(`the key file was changed from ${keyPath} (a deleted account's key)`);
} else if (!keyFileThere && existsSync(absolute(KEY_TARGET))) {
  // The path points at a file that is not on this computer — a key left on
  // another machine, for instance. The key is here, so point at it.
  config.GOOGLE_PRIVATE_KEY_PATH = pathForSettings(KEY_TARGET);
  changes.push(
    `the key file was changed from ${keyPath} (that file is not on this computer)`,
  );
}

// --- write it --------------------------------------------------------------
if (changes.length) {
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
  chmodSync(CONFIG_PATH, 0o600);
  console.log('✓ The settings were updated:');
  for (const change of changes) console.log(`    • ${change}`);
} else {
  console.log('✓ The settings are already right — nothing to change.');
}

// --- the key ---------------------------------------------------------------
const finalPath = String(config.GOOGLE_PRIVATE_KEY_PATH || '').trim();
const finalFile = finalPath ? absolute(finalPath) : null;

console.log('');
console.log(`  Service account : ${config.GOOGLE_SERVICE_ACCOUNT_EMAIL}`);
console.log(`  Key file        : ${finalPath || '(none set)'}`);

if (!finalFile || !existsSync(finalFile)) {
  console.log('');
  console.log('❌ There is no key file at that path, so the pull cannot read the sheets.');
  console.log('');
  console.log('   Download a new key for the service account:');
  console.log('');
  console.log('     https://console.cloud.google.com/iam-admin/serviceaccounts');
  console.log('     -> project "atelier-hr-drive"');
  console.log('     -> "variable-pay-feedback-sync" -> Keys -> Add key -> Create new key -> JSON');
  console.log('');
  console.log(`   and save it as:  ${absolute(KEY_TARGET)}`);
  process.exit(1);
}

const finalAccount = accountOfKeyFile(finalFile);
if (isRetired(finalAccount)) {
  console.log('');
  console.log(`❌ That key file belongs to ${finalAccount}, which has been deleted.`);
  console.log('   It cannot authenticate any more — download a new key, as above.');
  process.exit(1);
}

console.log(`  Key belongs to  : ${finalAccount || '(not a Google Cloud key file)'}`);
console.log('');
console.log("✓ This computer will read the accountant's sheet and the feedback sheet as");
console.log(`  ${SERVICE_ACCOUNT_EMAIL}.`);
console.log('');
