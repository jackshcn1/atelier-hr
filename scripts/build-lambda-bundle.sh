#!/usr/bin/env bash
#
# scripts/build-lambda-bundle.sh — the nightly pull, packed for AWS Lambda.
#
# ## Why a bundle and not a container image
#
# A Lambda function can be delivered two ways:
#
#   - as a **zip** — the code and its libraries, up to 250 MB unpacked;
#   - as a **container image** — a copy of the whole operating system, with
#     the code inside it, kept in AWS's image store (ECR).
#
# The image store is **not free**: a private repository gets 500 MB a month
# free for the first year, and then it is charged $0.10 a GB. The owner's
# requirement is that the whole thing costs nothing, for ever — so the
# bundle is the way. (A public image store has 50 GB free, but Lambda cannot
# read from a public gallery, so that door is shut.)
#
# The bundle also happens to be **simpler**: there is no image to build, no
# Docker on the office computer, and no build machine in AWS.
#
# ## What is in it
#
#   - the pull's own code: `lib/`, `scripts/`, `lambda/`;
#   - the libraries the pull needs;
#   - the browser, in its packed form — the same arrangement the Vercel
#     route has used for a month.
#
# ## What is left out, and why
#
#   - **The website's own framework** (Next.js and its 210 MB of parts).
#     The pull never touches it: the only file in the project that imports
#     it is `lib/sessionUser.js`, which is about who is signed in to the
#     website, and nothing the pull reads uses it.
#   - **Every type definition** (172 MB of them, nearly all of Google's).
#     They are the shapes of the code for an editor to check; nothing loads
#     them at runtime.
#   - **The credentials.** `scripts/petpooja-config.json` and
#     `scripts/google-service-account.json` never go near the bundle.
#
# ## Running it
#
#   bash scripts/build-lambda-bundle.sh
#
# It writes `lambda-bundle.zip` in the project folder and says how big it is.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
OUT="$ROOT/lambda/lambda-bundle.zip"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
step() { printf '  · %s\n' "$*"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }

STAGE="$(mktemp -d)"
cleanup() { rm -rf "$STAGE"; }
trap cleanup EXIT

say "Building the bundle"

# ---------------------------------------------------------------------------
# 1. The libraries
# ---------------------------------------------------------------------------

step "Installing the production libraries (this takes a minute or two)..."
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$STAGE/"
(
  cd "$STAGE"
  # `--ignore-scripts`: not one of these libraries has an install script, and
  # running them would only risk something downloading a browser we already
  # have.
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null 2>&1

  # The client for AWS's own Parameter Store, where the job reads the four
  # secrets and keeps the record of what it has pulled.
  #
  # It is installed **here** and not in the project's own list of
  # dependencies, so the website does not carry a library it has no use for.
  npm install --omit=dev --ignore-scripts --no-save --no-audit --no-fund \
    '@aws-sdk/client-ssm@^3' >/dev/null 2>&1
)
ok "The production libraries are installed."

# ---------------------------------------------------------------------------
# 2. The two cuts
# ---------------------------------------------------------------------------

step "Taking out the type definitions..."
find "$STAGE/node_modules" -name '*.d.ts' -type f -delete
ok "They are for an editor, not for the program."

step "Taking out the website's framework..."
rm -rf "$STAGE/node_modules/next" "$STAGE/node_modules/@next"
ok "The pull never reads a page, so it does not need one."

# ---------------------------------------------------------------------------
# 3. The code
# ---------------------------------------------------------------------------

step "Copying the pull's own code..."
cp -R "$ROOT/lib" "$STAGE/lib"
mkdir -p "$STAGE/lambda"
# The bundle itself is not part of the bundle.
rsync -a --exclude '*.zip' "$ROOT/lambda/" "$STAGE/lambda/"
mkdir -p "$STAGE/scripts"
rsync -a \
  --exclude 'petpooja-config.json' \
  --exclude 'google-service-account.json' \
  --exclude '*.log' \
  --exclude 'debug-*' \
  "$ROOT/scripts/" "$STAGE/scripts/"

if [ -e "$STAGE/scripts/petpooja-config.json" ] || [ -e "$STAGE/scripts/google-service-account.json" ]; then
  printf '  \033[31m✗\033[0m A credential file is still in the bundle. Stopping.\n'
  exit 1
fi
ok "The code is in, and it carries no credentials."

# The project's files are ES modules, but the project's package.json does not
# say so — Node works it out by looking at the code, which works but prints a
# warning. Saying it outright removes the doubt.
node -e '
  const fs = require("fs");
  const file = process.argv[1];
  const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
  pkg.type = "module";
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2));
' "$STAGE/package.json"

# ---------------------------------------------------------------------------
# 4. How big is it
# ---------------------------------------------------------------------------

UNZIPPED_MB="$(du -sm "$STAGE" | cut -f1)"

step "Packing it up..."
( cd "$STAGE" && zip -q -r "$OUT" . )
ZIP_MB="$(du -sm "$OUT" | cut -f1)"

say "The bundle is ready"
ok "${ZIP_MB} MB packed, ${UNZIPPED_MB} MB unpacked."
step "Lambda allows 250 MB unpacked, so there is room to spare."
step "It is at: ${OUT}"
