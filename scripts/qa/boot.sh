#!/bin/bash
# Boots the prebuilt QA app on its instance's own profile and DevTools port (env.sh; default :9223).
# Boot-only: app-state prep (profile wipe, fixture DB) lives in seed.sh, which runs first.
# Isolated from the owner's running dev app (own userData, sqlite and DevTools port).
# Launches the bundle build.sh produced, not `electron-vite dev`.
# Usage and triage: scripts/qa/README.md. Manual run:
#   bash scripts/qa/build.sh && bash scripts/qa/seed.sh && bash scripts/qa/boot.sh
set -euo pipefail
. "$(dirname "$0")/env.sh"
. "$(dirname "$0")/scrub-host-env.sh"

# Before the .env load below, so the worktree's own VITE_*/MAIN_VITE_* keys survive. Inherited
# from an agent shell, ELECTRON_RENDERER_URL would load the host's dev server, not out-qa.
qa_scrub_host_dev_env

DEV_PID=""
CLAIM="$$:$(qa_started $$)"
# A stop passes on to the app (electron's launcher forwards TERM), and this script exits only once
# the app has. Ctrl-C lands here too: a backgrounded app ignores SIGINT.
cleanup() {
  if [ -n "$DEV_PID" ]; then
    kill -TERM "$DEV_PID" 2>/dev/null || true
    wait "$DEV_PID" 2>/dev/null || true
  fi
  # Only our own claim: one this boot.sh found and refused belongs to the instance's running boot.
  [ "$(readlink "$QA_BOOT_LOCK" 2>/dev/null)" != "$CLAIM" ] || rm -f "$QA_BOOT_LOCK"
}
# A signal ends the script, so a stop that lands before the launch never starts the app.
trap 'exit 143' TERM
trap 'exit 130' INT
trap cleanup EXIT

mkdir -p "$QA_USER_DATA"
if ! ln -s "$CLAIM" "$QA_BOOT_LOCK" 2>/dev/null; then
  if RUNNING=$(qa_running_pid); then
    echo "The QA instance on port $QA_CDP_PORT is already running (boot.sh pid $RUNNING)." >&2
    exit 1
  fi
  rm -f "$QA_BOOT_LOCK" # left by a boot.sh that no longer runs
  if ! ln -s "$CLAIM" "$QA_BOOT_LOCK" 2>/dev/null; then
    echo "Another boot.sh claimed the QA instance on port $QA_CDP_PORT first." >&2
    exit 1
  fi
fi

cd "$(dirname "$0")/../.."

# Fail loud when build.sh has not run, rather than let Electron's "module not found" stand in.
if [ ! -s "out-qa/main/index.js" ]; then
  echo "frink is not built — run: bash scripts/qa/build.sh first." >&2
  exit 1
fi

# The seeded Claude account always resolves, so whichever `claude` this build runs answers every
# send. Default to the scripted fake (no model call, no quota); the real CLI on the operator's own
# login is an explicit opt-in. Announced, so a log shows which one a run used.
if [ "${QA_REAL_CLAUDE:-}" = "1" ]; then
  bash scripts/qa/use-real-claude.sh
else
  bash scripts/qa/use-fake-claude.sh
fi
# The direct launch makes out-qa/main the app path, so the menu bar icons are linked in beside bin.
ln -sfn "$PWD/resources/tray" out-qa/main/resources/tray

# Provision Electron's app binary. electron@43 declares NO install lifecycle script, so the binary
# is absent after a clean install and launching electron dies with "Electron uninstall". Doing it
# inline in the recipe's install step (`bun install && node …/install.js`) races frink's own
# postinstall — ensure-native-abi's @electron/rebuild contends @electron/get's cache — and the
# chained install.js silently no-ops (exit 0, no dist/). Run here instead: a separate, later step
# with no contention. Idempotent — a warm cache is an instant extract, a present binary a no-op.
# Goes through the shared script (sc-1452) so the silent-no-op mode this comment describes is
# actually detected: it verifies dist/<path.txt> resolves and fails loudly if not.
node scripts/binaries/ensure-electron-binary.mjs

# The app stays off the screen by default; FRINK_QA_VISIBLE=1 shows it like a normal app. macOS adds
# a Dock icon before the app's first line of code runs unless the bundle itself says not to, so the
# hidden app runs from a clone of Electron marked LSUIElement (its signature does not cover the plist).
QA_ELECTRON_DIST=
if [ "${FRINK_QA_VISIBLE:-}" != "1" ]; then
  QA_ELECTRON_DIST="$PWD/out-qa/electron"
  # The version file is copied last, so an interrupted clone is made again.
  if ! cmp -s node_modules/electron/dist/version "$QA_ELECTRON_DIST/version"; then
    rm -rf "$QA_ELECTRON_DIST"
    mkdir -p "$QA_ELECTRON_DIST"
    cp -c -R node_modules/electron/dist/Electron.app "$QA_ELECTRON_DIST/"
    plutil -replace LSUIElement -bool true "$QA_ELECTRON_DIST/Electron.app/Contents/Info.plist"
    cp node_modules/electron/dist/version "$QA_ELECTRON_DIST/version"
  fi
  set -- --require "$PWD/scripts/qa/hidden-app.cjs"
  echo "[boot.sh] the app is running off screen; FRINK_QA_VISIBLE=1 shows it" >&2
else
  set --
fi

# The microphone hears a test tone, or this recording. Chromium's sandbox cannot read the file.
if [ -n "${FRINK_QA_SPEECH:-}" ]; then
  set -- "$@" --no-sandbox
fi

# Runtime env the app reads via process.env (backend URLs, OAuth client id, PostHog/Sentry keys).
# Under `electron-vite dev` the CLI's loadEnv() put .env into Electron's environment; a direct
# launch does not (nor does `electron-vite preview --skipBuild`, which skips the config entirely).
# Parsed line by line with electron-vite's own regex, not `source`d: the real .env has bare
# non-`#` comment lines that a shell would execute. Values are single-quoted for the eval.
if [ -f .env ]; then
  eval "$(node -e '
    const fs = require("node:fs");
    for (const line of fs.readFileSync(".env", "utf-8").split("\n")) {
      const m = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      const val = m[2].replace(/^["\x27]|["\x27]$/g, "").replace(/\x27/g, "\x27\"\x27\"\x27");
      process.stdout.write(`export ${m[1]}=\x27${val}\x27\n`);
    }
  ')"
fi

# QA_FRINK_HOME (env.sh) is the app's own state root; the app refuses to boot if FRINK_HOME is
# unset or resolves to the real home. seed.sh created and seeded it before this launch.
# The app's log goes under the instance's profile, announced so a run knows where to read it.
QA_LOG_DIR="$QA_USER_DATA/logs"
mkdir -p "$QA_FRINK_HOME" "$QA_LOG_DIR"
echo "[boot.sh] FRINK_HOME=$QA_FRINK_HOME FRINK_LOG_DIR=$QA_LOG_DIR" >&2

# ELECTRON_RUN_AS_NODE must be unset or electron runs as plain node (no window, no CDP).
# FRINK_CDP_PORT keeps clear of the owner's 9222; FRINK_CUSTOM_NODES_DIR keeps the node palette on
# the seeded fixtures instead of the operator's ~/.frink/nodes; FRINK_HOME/FRINK_LOG_DIR are the
# rig-owned state root and log above; the two DISABLE flags keep the QA run off the operator's
# worktrees and queue. MAIN_VITE_AUTH_SERVER_PORT is baked into the renderer at build time, but the
# drain freeze reads it from process.env at runtime, so it must be exported here as well.
# A blank FRINK_WEBHOOK_BASE_URL keeps the rig local-only; unset, every build dials Frink's public relay.
# FRINK_GH_PATH runs the scripted gh (fake-bin/gh), whose PR a recording writes to out-qa/fake-gh.json.
# FRINK_CLAUDE_USER_CONFIG stands in for the operator's ~/.claude.json: a recording writes who is signed in.
# The entry is given explicitly: package.json's `main` points at out/, which this build never touches.
# FRINK_QA_BUNDLE marks this as the prebuilt rig bundle: main refuses to boot it with an
# ELECTRON_RENDERER_URL, so a launch that skipped the scrub above fails loud instead of silently
# rendering someone else's dev server.
env -u ELECTRON_RUN_AS_NODE \
  FRINK_QA_BUNDLE=1 \
  ELECTRON_OVERRIDE_DIST_PATH="$QA_ELECTRON_DIST" \
  FRINK_CDP_PORT="$QA_CDP_PORT" \
  FRINK_AUTH_SERVER_PORT="$QA_PROFILE_PORT" \
  FRINK_CUSTOM_NODES_DIR="$QA_USER_DATA/nodes" \
  FRINK_HOME="$QA_FRINK_HOME" \
  FRINK_WEBHOOK_BASE_URL= \
  FRINK_GH_PATH="$PWD/scripts/qa/fake-bin/gh" \
  QA_FAKE_GH_STATE="$PWD/out-qa/fake-gh.json" \
  FRINK_PR_WATCH_SWEEP_MS=4000 \
  FRINK_CLAUDE_USER_CONFIG="$PWD/out-qa/fake-claude.json" \
  FRINK_LOG_DIR="$QA_LOG_DIR" \
  FRINK_QA_SKIP_WELCOME=1 \
  FRINK_DISABLE_WORKTREE_RECOVERY=1 \
  FRINK_DISABLE_FLOW_ADMISSION_DRAIN=1 \
  MAIN_VITE_AUTH_SERVER_PORT=21399 \
  node_modules/.bin/electron "$@" out-qa/main/index.js &
DEV_PID=$!
# Capture the app process's REAL exit instead of letting `set -e` + the EXIT trap mask it as 0. If
# the app dies on its own (a crash, an OOM) rather than being torn down by the caller's SIGTERM,
# this code names it, so the caller sees a crash as a crash and not a blind "exited (0) before
# becoming ready".
DEV_EXIT=0
wait "$DEV_PID" || DEV_EXIT=$?
DEV_PID="" # reaped, so cleanup has nothing left to stop
echo "[boot.sh] app process exited with code $DEV_EXIT" >&2
exit "$DEV_EXIT"
