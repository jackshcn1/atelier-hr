/**
 * tests/service-account-verify.mjs
 *
 * The pull reads two Google Sheets as a Google **service account**. There is
 * one account — the one in the project's own Cloud project — and the account
 * it replaced has been **deleted**.
 *
 * These checks pin that down, because a computer still holding the old key
 * cannot work, and the failure it gives ("invalid authentication
 * credentials") reads like a Google outage rather than like a key that is no
 * longer any good.
 *
 * Run: npm run test:service-account
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  RETIRED_SERVICE_ACCOUNT_EMAILS,
  SERVICE_ACCOUNT_EMAIL,
  serviceAccountCredentials,
} from '../lib/googleAuth.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SETUP_SCRIPT = join(__dirname, '..', 'scripts', 'setup-google-service-account.mjs');

const LIVE = 'variable-pay-feedback-sync@atelier-hr-drive.iam.gserviceaccount.com';
const DEAD = 'variable-pay-feedback-sync@my-project-27246-510206.iam.gserviceaccount.com';

const PEM = '-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----\n';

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

/** A key file for an account, as Google Cloud downloads it. */
function keyFileFor(email) {
  return JSON.stringify({
    type: 'service_account',
    project_id: 'atelier-hr-drive',
    private_key_id: 'test',
    private_key: PEM,
    client_email: email,
  });
}

/** A scratch folder for one check. */
function scratch() {
  return mkdtempSync(join(tmpdir(), 'atelier-sa-'));
}

/**
 * Run the setup script against a settings file and a key file of our making.
 */
function runSetup(configPath, keyPath) {
  const result = spawnSync(
    process.execPath,
    [SETUP_SCRIPT, '--config', configPath, '--key', keyPath],
    { encoding: 'utf8' },
  );
  return {
    status: result.status,
    output: `${result.stdout || ''}${result.stderr || ''}`,
  };
}

/** With these environment variables, and nothing else from the machine. */
function withEnv(values, work) {
  const saved = {};
  for (const key of ['GOOGLE_PRIVATE_KEY', 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_PRIVATE_KEY_PATH']) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  Object.assign(process.env, values);
  try {
    return work();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

console.log('\nThe service account');

await check('the project uses one account, in its own Cloud project', () => {
  assert.equal(SERVICE_ACCOUNT_EMAIL, LIVE);
  assert.ok(SERVICE_ACCOUNT_EMAIL.endsWith('@atelier-hr-drive.iam.gserviceaccount.com'));
});

await check('the account it replaced is on the list of deleted ones', () => {
  assert.ok(RETIRED_SERVICE_ACCOUNT_EMAILS.includes(DEAD));
  assert.ok(!RETIRED_SERVICE_ACCOUNT_EMAILS.includes(LIVE));
});

console.log('\nWhen the machine still holds the deleted account');

await check('the deleted account is refused, and the message says what to do', () => {
  withEnv(
    { GOOGLE_PRIVATE_KEY: PEM, GOOGLE_SERVICE_ACCOUNT_EMAIL: DEAD },
    () => {
      assert.throws(
        () => serviceAccountCredentials(),
        (error) => {
          assert.match(error.message, /has been deleted/);
          assert.match(error.message, /atelier-hr-drive/);
          return true;
        },
      );
    },
  );
});

await check('a key file belonging to the deleted account is refused too', () => {
  const dir = scratch();
  try {
    const keyPath = join(dir, 'dead.json');
    writeFileSync(keyPath, keyFileFor(DEAD));
    withEnv({ GOOGLE_PRIVATE_KEY_PATH: keyPath }, () => {
      assert.throws(() => serviceAccountCredentials(), /has been deleted/);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await check('the account that is in use is not refused', () => {
  withEnv(
    { GOOGLE_PRIVATE_KEY: PEM, GOOGLE_SERVICE_ACCOUNT_EMAIL: LIVE },
    () => {
      const credentials = serviceAccountCredentials();
      assert.equal(credentials.email, LIVE);
      assert.equal(credentials.key, PEM);
    },
  );
});

console.log('\nWhen the settings are out of date but the key is right');

await check('a key file that is right wins over a stale address in the settings', () => {
  // A computer whose settings file still names the deleted account but whose
  // key file is the right one must keep working — the key file is the truth.
  const dir = scratch();
  try {
    const keyPath = join(dir, 'live.json');
    writeFileSync(keyPath, keyFileFor(LIVE));
    withEnv({ GOOGLE_PRIVATE_KEY_PATH: keyPath, GOOGLE_SERVICE_ACCOUNT_EMAIL: DEAD }, () => {
      const credentials = serviceAccountCredentials();
      assert.equal(credentials.email, LIVE);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

console.log('\nThe setup that points a computer at the right account');

await check('a settings file naming the deleted account is put right', () => {
  const dir = scratch();
  try {
    const configPath = join(dir, 'petpooja-config.json');
    const keyPath = join(dir, 'google-service-account.json');
    writeFileSync(keyPath, keyFileFor(LIVE));
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          GOOGLE_SERVICE_ACCOUNT_EMAIL: DEAD,
          // A key file left on another computer — the path points nowhere here.
          GOOGLE_PRIVATE_KEY_PATH: 'C:\\Users\\LENOVO\\my-project-27246-510206-edce775e7ba3.json',
        },
        null,
        2,
      ),
    );

    const run = runSetup(configPath, keyPath);
    assert.equal(run.status, 0, run.output);

    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    assert.equal(config.GOOGLE_SERVICE_ACCOUNT_EMAIL, LIVE);
    // The path may be written relative to the project folder — what matters is
    // that it points at the key file.
    const projectRoot = resolve(dirname(configPath), '..');
    assert.equal(resolve(projectRoot, config.GOOGLE_PRIVATE_KEY_PATH), keyPath);
    assert.match(run.output, /has been deleted/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await check('a settings file with no account at all is given one', () => {
  const dir = scratch();
  try {
    const configPath = join(dir, 'petpooja-config.json');
    const keyPath = join(dir, 'google-service-account.json');
    writeFileSync(keyPath, keyFileFor(LIVE));
    writeFileSync(configPath, JSON.stringify({ PETPOOJA_EMAIL: 'someone@example.com' }, null, 2));

    const run = runSetup(configPath, keyPath);
    assert.equal(run.status, 0, run.output);

    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    assert.equal(config.GOOGLE_SERVICE_ACCOUNT_EMAIL, LIVE);
    // Nothing else was touched.
    assert.equal(config.PETPOOJA_EMAIL, 'someone@example.com');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await check('a key file belonging to the deleted account is refused', () => {
  const dir = scratch();
  try {
    const configPath = join(dir, 'petpooja-config.json');
    const keyPath = join(dir, 'google-service-account.json');
    writeFileSync(keyPath, keyFileFor(DEAD));
    writeFileSync(configPath, JSON.stringify({ GOOGLE_PRIVATE_KEY_PATH: keyPath }, null, 2));

    const run = runSetup(configPath, keyPath);
    assert.equal(run.status, 1, run.output);
    assert.match(run.output, /has been deleted/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await check('a computer with no key file at all is told what to do', () => {
  const dir = scratch();
  try {
    const configPath = join(dir, 'petpooja-config.json');
    const keyPath = join(dir, 'google-service-account.json');
    writeFileSync(configPath, JSON.stringify({}, null, 2));

    const run = runSetup(configPath, keyPath);
    assert.equal(run.status, 1, run.output);
    assert.match(run.output, /no key file/i);
    assert.match(run.output, /atelier-hr-drive/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`\n${passed} checks passed.`);
if (process.exitCode) console.error('Some checks failed.');
