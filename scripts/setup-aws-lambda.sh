#!/usr/bin/env bash
#
# scripts/setup-aws-lambda.sh — put the nightly pull on AWS Lambda.
#
# ## What this does
#
#   1. Makes sure the AWS command line is there and signed in.
#   2. Packs the pull into a bundle (the code, its libraries and the
#      browser) and puts it in a bucket.
#   3. Sets the alarm that would say if a single cent were ever charged.
#   4. Puts the four secrets into Parameter Store, as SecureStrings.
#   5. Creates the function, its role and its two clocks (every night at
#      05:00 IST, and the older customer history on Sundays), and then
#      takes the bundle out of the bucket so nothing is stored at all.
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

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
BUNDLE="$ROOT/lambda/lambda-bundle.zip"

# The bundle's name in the bucket carries the time it was built.
#
# It has to: the function is told to take its code from that name, and if
# the name were the same every time, a new bundle would look like the old
# one and the function would keep running the old code.
BUNDLE_KEY="lambda-bundle-$(date +%Y%m%d-%H%M%S).zip"

# Where the alarm about a charge goes, and where the failure mail goes.
OWNER_EMAIL="$(node -e "
  const fs = require('fs');
  const config = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
  process.stdout.write(config.NOTIFICATION_EMAIL || 'atelier.trivandrum@gmail.com');
" "$ROOT/scripts/petpooja-config.json")"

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
# 3. The alarm that says if anything is ever charged
# ---------------------------------------------------------------------------

say "3. Setting the alarm that would say if anything were ever charged"

# A budget that only sends a mail is free — AWS charges for budgets that
# *act*, not for budgets that only watch. So this costs nothing, and it is
# the answer to "and what if something goes wrong and I get a bill?": the
# owner would be told the moment more than a cent is ever charged.
#
# The budget's own endpoint lives in one region whatever region the job is
# in.
#
# (The account's own id was already found in step 1.)

# The whole request is written as a JSON file and handed to the CLI that
# way, the same way the secrets are put into Parameter Store.
#
# It has to be done this way: the command line for this command changed
# shape between versions of the AWS CLI, so the flags that set a budget's
# name and amount no longer exist on the current one. The JSON follows the
# names AWS's own API uses, so it is the same on every version.
BUDGET_PAYLOAD="$(mktemp)"
chmod 600 "$BUDGET_PAYLOAD"

node -e '
  const fs = require("fs");
  fs.writeFileSync(process.argv[1], JSON.stringify({
    AccountId: process.argv[2],
    Budget: {
      BudgetName: "atelier-never-charged",
      BudgetType: "COST",
      TimeUnit: "MONTHLY",
      BudgetLimit: { Amount: "0.01", Unit: "USD" },
    },
    NotificationsWithSubscribers: [
      {
        Notification: {
          NotificationType: "ACTUAL",
          ComparisonOperator: "GREATER_THAN",
          Threshold: 100,
          ThresholdType: "PERCENTAGE",
        },
        Subscribers: [
          { SubscriptionType: "EMAIL", Address: process.argv[3] },
        ],
      },
    ],
  }));
' "$BUDGET_PAYLOAD" "$ACCOUNT_ID" "$OWNER_EMAIL"

# The old alarm goes first, so that running this script again replaces it
# rather than adding a second one.
DELETE_PAYLOAD="$(mktemp)"
chmod 600 "$DELETE_PAYLOAD"
node -e '
  const fs = require("fs");
  fs.writeFileSync(process.argv[1], JSON.stringify({
    AccountId: process.argv[2], BudgetName: "atelier-never-charged",
  }));
' "$DELETE_PAYLOAD" "$ACCOUNT_ID"
aws budgets delete-budget --cli-input-json "file://${DELETE_PAYLOAD}" >/dev/null 2>&1 || true

# The alarm's own threshold is a **percentage of the budget**, so a budget of
# one cent with a threshold of 100% fires when more than a cent is charged.
#
# AWS wants four things on a notification — what it is about (ACTUAL: money
# already spent, not forecast), how to compare (GREATER_THAN), the threshold
# and its kind — so all four are named. Without them the call is refused,
# and an alarm that was never set is worse than no alarm, because it looks
# set.
if BUDGET_ERROR="$(aws budgets create-budget --cli-input-json "file://${BUDGET_PAYLOAD}" 2>&1 >/dev/null)"; then
  ok "The alarm is set: if more than a cent is ever charged, ${OWNER_EMAIL} is told."
  step "AWS sends a confirmation to that address the first time — click it or the alarm cannot reach you."
else
  bad "The alarm could not be set. Everything else still works, but you would not be told about a charge."
  step "What AWS said: ${BUDGET_ERROR}"
fi

rm -f "$BUDGET_PAYLOAD" "$DELETE_PAYLOAD"

# ---------------------------------------------------------------------------
# 4. The secrets
# ---------------------------------------------------------------------------

say "4. Putting the four secrets into Parameter Store"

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
# 5. The function and its clocks
# ---------------------------------------------------------------------------

say "5. Making the function and its clocks"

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

# The bundle has done its job — the function has its own copy of the code
# now — so it is taken out of the bucket.
#
# That is what makes the cost **exactly nothing** rather than "nothing, as
# long as the bucket's free allowance holds": there is nothing stored at
# all, so there is nothing to be charged for storing.
#
# To change the function later, run this script again. It puts the bundle
# back before it touches the function.
aws s3 rm "s3://${BUCKET}/" --recursive >/dev/null 2>&1 || true
ok "The bundle has been taken out of the bucket — nothing is stored, so nothing can be charged for storing it."

say "Done"
echo
echo "  The books are pulled every night at 05:00 IST,"
echo "  and the older customer history on Sundays at 05:15 IST."
echo
echo "  The cost, in full:"
echo "     · the function  — free (Lambda's free allowance never expires)"
echo "     · the two clocks — free (14 million free invocations a month)"
echo "     · the record — free (Parameter Store)"
echo "     · the bundle — nothing is stored; the function keeps its own copy"
echo "     · the alarm — free, and it would tell you if more than a cent was charged"
echo
echo "  To see it work:"
echo "     aws lambda invoke --region ${REGION} --function-name ${FUNCTION_NAME} \\"
echo "         --payload '{\"job\":\"nightly\",\"force\":true}' --cli-binary-format raw-in-base64-out /dev/stdout"
echo
echo "  To read the log:"
echo "     aws logs tail --region ${REGION} /aws/lambda/${FUNCTION_NAME} --follow"
echo
echo "  To change anything later, run this script again:"
echo "     bash scripts/setup-aws-lambda.sh"
echo
echo "  Two things are still switched on and should be switched off by hand"
echo "  once this has worked for a night — see memory/aws-lambda-sync.md:"
echo "     · the GitHub job (.github/workflows/petpooja-sync.yml)"
echo "     · the launchd job on the office computer"
echo
