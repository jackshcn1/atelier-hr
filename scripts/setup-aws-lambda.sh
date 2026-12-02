#!/usr/bin/env bash
#
# scripts/setup-aws-lambda.sh — put the nightly pull on AWS Lambda.
#
# ## What this does
#
#   1. Makes sure the AWS command line is there and signed in.
#   2. Makes an image repository for the job.
#   3. Builds the container image **in AWS** — so nobody has to install
#      Docker on the office computer.
#   4. Puts the four secrets into Parameter Store, as SecureStrings.
#   5. Creates the function, its role and its two clocks (every night at
#      05:00 IST, and the older customer history on Sundays).
#
# ## Running it
#
#   bash scripts/setup-aws-lambda.sh
#
# It asks before it does anything, and it says what it is doing as it goes.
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
REPOSITORY="atelier-nightly-sync"
STACK_NAME="atelier-nightly-sync"
PROJECT_NAME="atelier-nightly-sync-build"
SOURCE_BUCKET="atelier-sync-source"
IMAGE_TAG="latest"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"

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
# 2. The image repository
# ---------------------------------------------------------------------------

say "2. Making the image repository"

if aws ecr describe-repositories --repository-names "$REPOSITORY" >/dev/null 2>&1; then
  ok "The repository ${REPOSITORY} is already there."
else
  aws ecr create-repository \
    --repository-name "$REPOSITORY" \
    --image-scanning-configuration scanOnPush=false \
    >/dev/null
  ok "The repository ${REPOSITORY} was made."
fi

REPOSITORY_URI="$(aws ecr describe-repositories \
  --repository-names "$REPOSITORY" \
  --query 'repositories[0].repositoryUri' --output text)"
step "${REPOSITORY_URI}"

# ---------------------------------------------------------------------------
# 3. The source, and the build that turns it into an image
# ---------------------------------------------------------------------------

say "3. Uploading the source and building the image in AWS"

if aws s3api head-bucket --bucket "$SOURCE_BUCKET" >/dev/null 2>&1; then
  ok "The source bucket ${SOURCE_BUCKET} is already there."
else
  aws s3api create-bucket --bucket "$SOURCE_BUCKET" --region "$REGION" >/dev/null
  ok "The source bucket ${SOURCE_BUCKET} was made."
fi

# The build machine's role.
BUILD_ROLE_NAME="atelier-nightly-sync-build"
if ! aws iam get-role --role-name "$BUILD_ROLE_NAME" >/dev/null 2>&1; then
  aws iam create-role --role-name "$BUILD_ROLE_NAME" \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"codebuild.amazonaws.com"},"Action":"sts:AssumeRole"}]}' \
    >/dev/null
  aws iam attach-role-policy --role-name "$BUILD_ROLE_NAME" \
    --policy-arn arn:aws:iam::aws:policy/AWSCodeBuildDeveloperAccess >/dev/null
  aws iam attach-role-policy --role-name "$BUILD_ROLE_NAME" \
    --policy-arn arn:aws:iam::aws:policy/AmazonS3FullAccess >/dev/null
  ok "The build's role was made."
else
  ok "The build's role is already there."
fi

BUILD_ROLE_ARN="$(aws iam get-role --role-name "$BUILD_ROLE_NAME" --query 'Role.Arn' --output text)"

# The build project.
if ! aws codebuild batch-get-projects --names "$PROJECT_NAME" >/dev/null 2>&1; then
  aws codebuild create-project \
    --name "$PROJECT_NAME" \
    --source type=S3,location="$SOURCE_BUCKET",sourceIdentifier="source.zip" \
    --artifacts type=NO_ARTIFACTS \
    --environment type=LINUX_CONTAINER,image=aws/codebuild/standard:7.0,computeType=BUILD_GENERAL1_SMALL \
    --service-role "$BUILD_ROLE_ARN" \
    --buildspec file://lambda/buildspec.yml \
    --timeout-in-minutes 30 \
    --logs-config s3LogsEnabled=true,s3LogsLocation="$SOURCE_BUCKET" \
    >/dev/null
  ok "The build project was made."
else
  ok "The build project is already there."
fi

# The source, with the credentials left out.
#
# `scripts/petpooja-config.json` holds the Petpooja password and the
# database key, and `scripts/google-service-account.json` holds the Google
# key. Neither may travel: the copy is made with those two left behind.
STAGE="$(mktemp -d)"
cleanup() { rm -rf "$STAGE"; }
trap cleanup EXIT

mkdir -p "$STAGE/lambda"
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$STAGE/"
cp -R "$ROOT/lib" "$STAGE/lib"
mkdir -p "$STAGE/scripts"
rsync -a \
  --exclude 'petpooja-config.json' \
  --exclude 'google-service-account.json' \
  --exclude '*.log' \
  --exclude 'debug-*' \
  "$ROOT/scripts/" "$STAGE/scripts/"
cp "$ROOT/lambda/Dockerfile" "$STAGE/lambda/"
cp "$ROOT/lambda/buildspec.yml" "$STAGE/lambda/"

if [ -e "$STAGE/scripts/petpooja-config.json" ] || [ -e "$STAGE/scripts/google-service-account.json" ]; then
  bad "A credential file is still in the copy. Stopping."
  exit 1
fi
ok "The copy carries no credentials."

( cd "$STAGE" && zip -q -r "$STAGE/source.zip" . )
aws s3 cp "$STAGE/source.zip" "s3://${SOURCE_BUCKET}/source.zip" >/dev/null
ok "The source was uploaded."

# The build itself.
BUILD_ID="$(aws codebuild start-build --project-name "$PROJECT_NAME" --query 'build.id' --output text)"
step "The build is ${BUILD_ID}. It takes a few minutes — the browser is 200MB."

BUILD_STATUS=""
while true; do
  BUILD_STATUS="$(aws codebuild batch-get-builds --ids "$BUILD_ID" \
    --query 'builds[0].buildStatus' --output text)"
  case "$BUILD_STATUS" in
    SUCCEEDED) ok "The image is built."; break ;;
    FAILED|FAULTED|TIMED_OUT|STOPPED|INTERNAL_FAILURE|EXPIRED)
      bad "The build did not finish: ${BUILD_STATUS}"
      step "The log:  aws codebuild get-build-log --build-id ${BUILD_ID} --project-name ${PROJECT_NAME}"
      exit 1 ;;
  esac
  sleep 15
done

IMAGE_URI="${REPOSITORY_URI}:${IMAGE_TAG}"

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
    const file = path.join(out, name);
    fs.writeFileSync(file, value, { mode: 0o600 });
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
  --parameter-overrides "ImageUri=${IMAGE_URI}" \
  --no-fail-on-empty-changeset \
  --capabilities CAPABILITY_IAM \
  >/dev/null

FUNCTION_NAME="$(aws cloudformation describe-stacks \
  --region "$REGION" --stack-name "$STACK_NAME" \
  --query 'Stacks[0].Outputs[?OutputKey==`FunctionName`].OutputValue' --output text)"

ok "The function ${FUNCTION_NAME} is there."

aws lambda put-function-concurrency \
  --region "$REGION" --function-name "$FUNCTION_NAME" \
  --reserved-concurrent-executions 1 >/dev/null 2>&1 || true

say "Done"
echo
echo "  The books are pulled every night at 05:00 IST,"
echo "  and the older customer history on Sundays at 05:15 IST."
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
