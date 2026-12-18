#!/bin/bash
#
# setup-nightly-sync.sh — put the nightly pull on this computer.
#
# ## What this schedules
#
# `scripts/nightly-sync.mjs` pulls the books into the app: the Petpooja
# reports, the accountant's invoice sheet, the customer feedback sheet and
# the Google reviews.
#
# This installs a macOS **launchd** job that runs it:
#
#   - **every time you sign in** — the morning pull. If the computer was
#     switched on, the books are pulled.
#   - **at 12:00 and again at 18:00** — the checkpoint. If the morning pull
#     never happened (the computer was shut, or it failed), this is the
#     chance to catch up. If the day has gone by without a pull, you get an
#     email saying so.
#
# The job skips itself when the books were already pulled that day, so the
# extra times cost nothing.
#
# ## Why it runs here and not in the cloud
#
# It used to run on Vercel: a scheduled GitHub job asked a serverless
# function to scrape Petpooja, and the function ran a headless browser to do
# it. That worked, but it spent Vercel's **free** allowance — four hours of
# computing a month, of which the scrape was using more than four.
#
# Going over the line on the free plan does not mean a bill. It means Vercel
# **pauses the whole team**, and the site answers `503 DEPLOYMENT_PAUSED` to
# everybody — the books, payroll and rosters included — until the allowance
# clears and Vercel is asked to unpause it.
#
# So the pull runs on a computer instead. This one has an ordinary internet
# address, so Petpooja is happy to talk to it, and the hours Vercel was
# spending are spent on nothing.
#
# ## What it needs
#
#   - the project folder (found from this script's own location)
#   - node on the PATH
#   - `scripts/petpooja-config.json` — the Petpooja and Google settings
#   - `scripts/google-service-account.json` — the key for the accountant's
#     sheet
#   - `~/.atelier-smtp-pass` — the Gmail **app password**, so a failure can
#     be reported by email. Without it the pull still works; only the
#     failure mail is skipped.
#
# ## How to use it
#
#   bash scripts/setup-nightly-sync.sh
#
# To run it once, right now, without waiting:
#
#   node scripts/nightly-sync.mjs
#
# To see what it wrote, and whether the last run worked:
#
#   tail -f ~/Library/Logs/Atelier/nightly-sync.log
#
# To take it off again:
#
#   launchctl bootout gui/$(id -u)/com.atelier.nightly-sync
#   rm ~/Library/LaunchAgents/com.atelier.nightly-sync.plist
#
# ## Moving it to another computer (the office one)
#
#   1. Copy the project folder to that computer.
#   2. Copy `scripts/google-service-account.json` — **the key file for the
#      account in use**, not one left over from another computer — and
#      `~/.atelier-smtp-pass` across.
#   3. Run `node scripts/setup-petpooja.mjs` there, then
#      `bash scripts/setup-nightly-sync.sh`.
#
# The settings file is **not** copied across: it is written fresh, and the
# service account is written into it by the setup, so a computer can never
# come up pointed at an account that has been deleted.
#
# That is the whole move. The job knows where it is.
#
set -euo pipefail

LABEL="com.atelier.nightly-sync"
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$PROJECT_DIR/scripts/nightly-sync.mjs"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST="$PLIST_DIR/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/Atelier"
LOG="$LOG_DIR/nightly-sync.log"

# The accountant's invoice sheet.
#
# These are the same defaults `scripts/setup-google-sheets.sh` puts on
# Vercel, so the local pull reads the very same sheet the serverless run
# read. They are written into the local settings file, which is gitignored
# and never leaves the computer.
INVOICE_SHEET_SPREADSHEET_ID="${INVOICE_SHEET_SPREADSHEET_ID:-1_25bZSbaJHkKosX7RZ4_LPgQp_NwSvpTXJUFwBLSeig}"
INVOICE_SHEET_NAME="${INVOICE_SHEET_NAME:-Form Responses 1}"

# --- The node to run it with -------------------------------------------------

# launchd does not read the shell's PATH, and it does not read a login
# shell's PATH either, so node has to be found here and written into the job
# by absolute path.
NODE="$(command -v node || true)"
if [ -z "$NODE" ]; then
  echo "❌ node is not on the PATH. Install Node.js and run this again."
  exit 1
fi

if [ ! -f "$SCRIPT" ]; then
  echo "❌ $SCRIPT is not there. Run this from inside the project folder."
  exit 1
fi

if [ ! -f "$PROJECT_DIR/scripts/petpooja-config.json" ]; then
  echo "❌ There is no scripts/petpooja-config.json on this computer."
  echo "   Run:  node scripts/setup-petpooja.mjs   (one-time setup)"
  exit 1
fi

if [ ! -f "$PROJECT_DIR/scripts/google-service-account.json" ] && [ -z "$(grep '^GOOGLE_PRIVATE_KEY_PATH=' "$PROJECT_DIR/scripts/petpooja-config.json" 2>/dev/null)" ]; then
  echo "❌ There is no scripts/google-service-account.json on this computer."
  echo "   Without it the accountant's sheet cannot be read."
  echo "   Run:  bash scripts/setup-google-sheets.sh"
  exit 1
fi

mkdir -p "$PLIST_DIR" "$LOG_DIR"

# --- The invoice sheet, in the local settings --------------------------------

node -e '
  const fs = require("fs");
  const path = process.argv[1];
  const id = process.argv[2];
  const name = process.argv[3];
  const cfg = JSON.parse(fs.readFileSync(path, "utf8"));
  let changed = false;
  if (!cfg.INVOICE_SHEET_SPREADSHEET_ID) { cfg.INVOICE_SHEET_SPREADSHEET_ID = id; changed = true; }
  if (!cfg.INVOICE_SHEET_NAME) { cfg.INVOICE_SHEET_NAME = name; changed = true; }
  if (changed) {
    fs.writeFileSync(path, JSON.stringify(cfg, null, 2));
    console.log("  ✓ The accountant invoice sheet was added to scripts/petpooja-config.json");
  }
' "$PROJECT_DIR/scripts/petpooja-config.json" "$INVOICE_SHEET_SPREADSHEET_ID" "$INVOICE_SHEET_NAME"

chmod 600 "$PROJECT_DIR/scripts/petpooja-config.json"

# --- The service account ----------------------------------------------------
#
# The accountant's sheet and the customer feedback sheet are read as a Google
# service account. The account this project uses is written into the local
# settings here — so nobody has to type the address, and a settings file left
# over from another computer cannot point at an account that has been deleted
# — and the key file is checked while the owner is watching.
#
# It fails when there is no key file, because the pull would fail every night
# without saying why.
if ! node "$PROJECT_DIR/scripts/setup-google-service-account.mjs"; then
  echo ""
  echo "❌ The Google service account is not ready, so the job is not installed."
  echo "   The fix is printed above. Once it is done, run this script again."
  exit 1
fi

# --- Write the job ----------------------------------------------------------

# RunAtLoad is what makes it run when the computer is switched on. It runs
# at every sign-in, and the job skips itself when the books were already
# pulled that day.
cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>

    <key>ProgramArguments</key>
    <array>
        <string>$NODE</string>
        <string>$SCRIPT</string>
    </array>

    <key>WorkingDirectory</key>
    <string>$PROJECT_DIR</string>

    <!-- Runs at every sign-in: the morning pull. -->
    <key>RunAtLoad</key>
    <true/>

    <!-- And twice more through the day, in case the computer was shut in
         the morning. Both of them skip themselves when the books were
         already pulled. -->
    <key>StartCalendarInterval</key>
    <array>
        <dict>
            <key>Hour</key>
            <integer>12</integer>
            <key>Minute</key>
            <integer>0</integer>
        </dict>
        <dict>
            <key>Hour</key>
            <integer>18</integer>
            <key>Minute</key>
            <integer>0</integer>
        </dict>
    </array>

    <key>StandardOutPath</key>
    <string>$LOG</string>
    <key>StandardErrorPath</key>
    <string>$LOG_DIR/nightly-sync.err.log</string>

    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>$(dirname "$NODE"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
        <key>HOME</key>
        <string>$HOME</string>
    </dict>
</dict>
</plist>
PLIST_EOF

# --- The card machines ------------------------------------------------------
#
# **The card machines are only reachable from here.** Their own API does not
# answer from the region the hosted site runs in — the connection times out —
# so the reading of the two EDC machines happens on this computer, like the
# pull.
#
# This job runs every minute. It answers whatever was asked for on the site —
# somebody pressed "Check the card machines" and the site could not reach the
# machines itself — and it reads the days that have been closed and have no
# check yet, so the figures arrive by themselves.
#
# The job is cheap when there is nothing to do: it reads the database, finds
# nothing, and stops.
EDC_LABEL="com.atelier.edc-check"
EDC_SCRIPT="$PROJECT_DIR/scripts/edc-check.mjs"
EDC_PLIST="$PLIST_DIR/$EDC_LABEL.plist"
EDC_LOG="$LOG_DIR/edc-check.log"

cat > "$EDC_PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$EDC_LABEL</string>

    <key>ProgramArguments</key>
    <array>
        <string>$NODE</string>
        <string>$EDC_SCRIPT</string>
    </array>

    <key>WorkingDirectory</key>
    <string>$PROJECT_DIR</string>

    <!-- When the computer is switched on. -->
    <key>RunAtLoad</key>
    <true/>

    <!-- And every minute after that, so a check asked for on the site is
         answered within the minute. -->
    <key>StartInterval</key>
    <integer>60</integer>

    <key>StandardOutPath</key>
    <string>$EDC_LOG</string>
    <key>StandardErrorPath</key>
    <string>$LOG_DIR/edc-check.err.log</string>

    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>$(dirname "$NODE"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
        <key>HOME</key>
        <string>$HOME</string>
    </dict>
</dict>
</plist>
PLIST_EOF

launchctl bootout "gui/$(id -u)/$EDC_LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$EDC_PLIST"

# --- Load it ----------------------------------------------------------------

# bootout first, so that running this a second time replaces the old job
# rather than failing because one is already loaded.
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo ""
echo "✓ The books will be pulled on this computer from now on."
echo ""
echo "  Job       $LABEL"
echo "  Project   $PROJECT_DIR"
echo "  Node      $NODE"
echo "  Log       $LOG"
echo ""
echo "  When it runs:"
echo "    • every time you sign in"
echo "    • at 12:00 and at 18:00, as a catch-up"
echo ""
echo "  It has just pulled the books once, to prove itself. Watch it:"
echo "    tail -f $LOG"
echo ""
echo "  Run it once now, without waiting:"
echo "    node scripts/nightly-sync.mjs"
echo ""
echo "  Take it off again:"
echo "    launchctl bootout gui/\$(id -u)/$LABEL"
echo "    rm $PLIST"
echo ""

echo "✓ The card machines will be read on this computer from now on."
echo ""
echo "  Job       $EDC_LABEL"
echo "  Log       $EDC_LOG"
echo ""
echo "  It runs every minute: it answers what was asked for on the site, and"
echo "  it reads the days that have been closed and have no check yet."
echo ""
echo "  Run it once now, without waiting:"
echo "    node scripts/edc-check.mjs"
echo ""

# --- The mail ---------------------------------------------------------------

if [ ! -f "$HOME/.atelier-smtp-pass" ]; then
  echo "⚠️  There is no ~/.atelier-smtp-pass on this computer."
  echo "   The pull will still work, but a failure would not be reported by email."
  echo "   Put the Gmail app password in that file to have it:"
  echo "     cat > ~/.atelier-smtp-pass"
  echo "     (paste the 16 characters, press Enter, then press Ctrl+D)"
  echo "     chmod 600 ~/.atelier-smtp-pass"
  echo ""
fi

# Did it really load? A job that failed to load would look fine in this
# output and then never run, so it is checked rather than assumed.
if launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
  echo "✓ The job is loaded."
else
  echo "❌ The job did not load. launchctl says:"
  launchctl print "gui/$(id -u)/$LABEL" 2>&1 | head -20
  exit 1
fi
