#!/usr/bin/env bash
#
# scripts/setup-aws-lambda.sh — put the nightly pull on AWS Lambda.
#
# ## What this does
#
#   1. Makes sure the AWS command line is there and signed in.
#   2. Packs the pull into a bundle (the code, its libraries and the
#      browser) and puts it in a bucket.
#   3. Puts the four secrets into Parameter Store, as SecureStrings.
#   4. Creates the function, its role and its two clocks (every night at
#      05:00 IST, and the older customer history on Sundays).
#
# ## Running it
#
#   bash scripts/setup-aws-lambda.sh
#
# It says what it is doing as it goes, and it can be run again at any time:
# it rebuilds the bundle, uploads it and updates the function.
#
# ## What it needs
#
#   - An AWS account. https://portal.aws.amazon.com/billing/signup
#   - The AWS command line. `brew install awscli` on a Mac.
#   - Signed in: `aws configure`
#
# ## What it does NOT do
#
# It does not switch off the pull that runs on the office computer, and it
# does not switch off the hosted job on GitHub. Both of those are switched
# off **by hand, once this has been proven to work** — see
# `memory/aws-lambda-sync.md`.

set -euo pipefail

REGION="${AWS_REGION:-ap-south-1}"
STACK_NAME="atelier-nightly-sync"
BUNDLE_KEY="lambda-bundle.zip"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
BUNDLE="$ROOT/lambda/$BUNDLE_KEY"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
step() { printf '  · %s\n' "$*"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
bad()  { printf '  \033[31m✗\033[0m %s\n' "$*"; }

# ---------------------------------------------------------------------------
# 1. Is the AWS command line there, and is it signed in?
# ---------------------------------------------------------------------------

say "1. Checking the AWS command line"

if ! command -v aws >/dev/null 2>&1; then
  bad "The AWS command line (aws) is not installed."
  echo "     On a Mac:  brew install awscli"
  echo "     Then:      aws configure"
  exit 1
fi
ok "The AWS command line is here: $(aws --version 2>&1)"

if ! aws sts get-caller-identity >/dev/null 2>&1; then
  bad "The AWS command line is not signed in to an account."
  echo "     Run:  aws configure"
  echo "     You need an account first: https://portal.aws.amazon.com/billing/signup"
  exit 1
fi

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
ACCOUNT_NAME="$(aws sts get-caller-identity --query Arn --output text)"
ok "Signed in to account ${ACCOUNT_ID}"
step "as ${ACCOUNT_NAME}"

aws configure set region "$REGION" >/dev/null 2>&1 || true
step "Region: ${REGION}"

# ---------------------------------------------------------------------------
# 2. The bundle and the bucket it goes in
# ---------------------------------------------------------------------------

say "2. Packing the pull and putting it in a bucket"

BUCKET="atelier-sync-bundle-${ACCOUNT_ID}"

if ! aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" >/dev/null
  ok "The bucket ${BUCKET} was made."
else
  ok "The bucket ${BUCKET} is already there."
fi

bash "$HERE/build-lambda-bundle.sh"

aws s3 cp "$BUNDLE" "s3://${BUCKET}/${BUNDLE_KEY}" --only-show-errors >/dev/null
ok "The bundle is in the bucket."

# ---------------------------------------------------------------------------
# 3. The secrets
# ---------------------------------------------------------------------------

say "3. Putting the four secrets into Parameter Store"

SECRET_DIR="$(mktemp -d)"
chmod 700 "$SECRET_DIR"

# The values are read from the computer's own files and written to Parameter
# Store **without ever appearing on a command line** — a command line is
# visible to every other process on the machine.
node -e '
  const fs = require("fs");
  const path = require("path");
  const root = process.argv[1];
  const out = process.argv[2];

  const config = JSON.parse(fs.readFileSync(path.join(root, "scripts", "petpooja-config.json"), "utf8"));

  const googleKey = JSON.parse(
    fs.readFileSync(path.join(root, "scripts", "google-service-account.json"), "utf8"),
  ).private_key;

  const values = {
    "supabase-service-role-key": config.SUPABASE_SERVICE_ROLE_KEY,
    "petpooja-password": config.PETPOOJA_PASSWORD,
    "smtp-pass": config.SMTP_PASS,
    "google-private-key": googleKey,
  };

  for (const [name, value] of Object.entries(values)) {
    if (!value) {
      console.error(`MISSING:${name}`);
      process.exit(1);
    }
    fs.writeFileSync(path.join(out, name), value, { mode: 0o600 });
  }
' "$ROOT" "$SECRET_DIR"

put_secret() {
  local name="$1" file="$2" payload
  payload="$(mktemp)"
  chmod 600 "$payload"
  node -e '
    const fs = require("fs");
    const value = fs.readFileSync(process.argv[2], "utf8");
    fs.writeFileSync(process.argv[3], JSON.stringify({
      Name: process.argv[1], Value: value, Type: "SecureString", Overwrite: true,
    }));
  ' "/atelier/nightly-sync/${name}" "$file" "$payload"
  aws ssm put-parameter --cli-input-json "file://${payload}" >/dev/null
  rm -f "$payload"
  ok "The ${name} is in Parameter Store."
}

for secret in supabase-service-role-key petpooja-password smtp-pass google-private-key; do
  put_secret "$secret" "${SECRET_DIR}/${secret}"
done
rm -rf "$SECRET_DIR"

# ---------------------------------------------------------------------------
# 4. The function and its clocks
# ---------------------------------------------------------------------------

say "4. Making the function and its clocks"

aws cloudformation deploy \
  --region "$REGION" \
  --stack-name "$STACK_NAME" \
  --template-file "$ROOT/lambda/template.yaml" \
  --parameter-overrides "SourceBucket=${BUCKET}" "SourceKey=${BUNDLE_KEY}" \
  --no-fail-on-empty-changeset \
  --capabilities CAPABILITY_IAM \
  >/dev/null

FUNCTION_NAME="$(aws cloudformation describe-stacks \
  --region "$REGION" --stack-name "$STACK_NAME" \
  --query 'Stacks[0].Outputs[?OutputKey==`FunctionName`].OutputValue' --output text)"

ok "The function ${FUNCTION_NAME} is there."

say "Done"
echo
echo "  The books are pulled every night at 05:00 IST,"
echo "  and the older customer history on Sundays at 05:15 IST."
echo
echo "  The cost, in full:"
echo "     · the function  — free (Lambda's free allowance never expires)"
echo "     · the two clocks — free (14 million free invocations a month)"
echo "     · the record — free (Parameter Store)"
echo "     · the bundle — 100 MB in a bucket that AWS gives 5 GB free"
echo
echo "  To see it work:"
echo "     aws lambda invoke --region ${REGION} --function-name ${FUNCTION_NAME} \\"
echo "         --payload '{\"job\":\"nightly\",\"force\":true}' --cli-binary-format raw-in-base64-out /dev/stdout"
echo
echo "  To read the log:"
echo "     aws logs tail --region ${REGION} /aws/lambda/${FUNCTION_NAME} --follow"
echo
echo "  Two things are still switched on and should be switched off by hand"
echo "  once this has worked for a night — see memory/aws-lambda-sync.md:"
echo "     · the GitHub job (.github/workflows/petpooja-sync.yml)"
echo "     · the launchd job on the office computer"
echo
