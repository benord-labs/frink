# QA app — an isolated Frink build on a fixed fixture workspace

Boots a prebuilt Frink on its own profile and DevTools port, seeded with a deterministic workspace,
for you or an agent to drive:

```
bash scripts/qa/build.sh && bash scripts/qa/seed.sh && bash scripts/qa/boot.sh
```

`boot.sh` runs in the foreground; Ctrl-C (or SIGTERM to it) stops the app and waits for it to exit.

The app runs off screen: no window, no Dock or menu bar icon, no notifications, no sound, and it never
takes focus. It still draws and animates, so DevTools screenshots, recordings, clicks and typing work.
To see it, stop it and boot with `FRINK_QA_VISIBLE=1 bash scripts/qa/boot.sh`.

"Where was I" in the sidebar plays a made-up day, 60 times as fast, from when you turn it on. Nothing
reads the real screen. Only `build.sh` puts that day in; an ordinary build has no such page.

The microphone is never the real one: the app hears a test tone. `FRINK_QA_SPEECH=/path/to/speech.wav`
plays a recording into it instead, again and again; add `%noloop` to the path to play it once.

`FRINK_QA_REFUSE_NOTICES=1` makes the system refuse every notification, so Frink shows its own card
instead. It is the DevTools target whose address ends in `view=notice`.

Each worktree can run its own instance at the same time. Give `seed.sh` and `boot.sh` the same free
port, for example `FRINK_QA_PORT=40010`: that instance gets DevTools on that port and its own profile
(`Frink Dev-40010`). Without it you get the default instance (port 9223). Run one instance per
worktree, because they share its `out-qa` build, and don't re-seed an instance while it is running.

- `env.sh` — shared values (DevTools port, QA userData), sourced by both. Never redeclare them.
  The rig-owned Frink home and log dir hang off `QA_USER_DATA` in `boot.sh`, so seed.sh's profile
  wipe already resets them.
- `build.sh` — `electron-vite build` into `out-qa/` (never the shared `out/`, which packaging reads),
  so a boot takes seconds instead of a dev compile.
- `seed.sh` — wipes the QA profile, seeds fixtures.
- `boot.sh` — launches the PREBUILT app (`out-qa/main/index.js` directly) on an
  isolated port/profile — fails loudly if `build.sh` hasn't run yet.
- `hidden-app.cjs` — loaded into the app before its bundle to keep it off screen. Links and folders
  the app would open in another app are logged instead, a question box is answered Cancel, and a file
  picker fails at once. "Open in editor" and "Open in Terminal" are not covered, so don't click them
  in a flow. `boot.sh` also clones Electron into `out-qa/electron` with the Dock icon turned off.
- `scrub-host-env.sh` — sourced by `build.sh` and `boot.sh`: strips the host's electron-vite dev env
  (`ELECTRON_RENDERER_URL`, `NODE_ENV`, `VITE_*`, …) a Frink Dev agent shell carries, so the rig builds
  a production bundle and renders `out-qa`, not the host's dev server. boot.sh also sets
  `FRINK_QA_BUNDLE=1`, and main refuses to boot that bundle with a dev-server URL.
- `seed-db.ts` / `fixtures/` — the deterministic fixture workspace (`fixtures/index.ts` seeds it).
- The seeded Claude account (`QA Claude`) resolves through an empty marker file that `seed-db.ts` writes
  into the rig home, so the composer stays available without a Claude login on the machine. Because it
  always resolves, `boot.sh` runs the scripted fake `claude` by default: sends cost nothing. To run the
  real CLI on your own Claude login (and spend its quota), boot with `QA_REAL_CLAUDE=1 bash
  scripts/qa/boot.sh`. Either way, the app reads who is signed in from `out-qa/fake-claude.json`
  (`FRINK_CLAUDE_USER_CONFIG`), never your `~/.claude.json`, so a recording can switch accounts and
  your email stays out of screenshots.
- `use-fake-claude.sh` / `fake-bin/` — swaps the QA build's `claude` for a scripted fake that speaks the
  SDK protocol and answers fixed requests with no model call. `boot.sh` applies it on every boot.
- `fake-bin/gh` — a scripted GitHub CLI for the pull request watch. `boot.sh` points the app at it
  (`FRINK_GH_PATH`, 4 s sweeps); it serves the PR a recording writes to `out-qa/fake-gh.json`.
- `use-real-claude.sh` — the reverse: links the checkout's real bundled CLIs back in. `boot.sh` runs it
  under `QA_REAL_CLAUDE=1`, and it refuses when the checkout has no bundled `claude`.
- `fixtures/background-work.ts` / `wake-background-chats.ts` — three seeded QA Fixture chats (long tests,
  a Workflow, three commands). After boot on the fake, `bun scripts/qa/wake-background-chats.ts` sends
  each its request so it holds live background work; that state is in memory, so wake after every boot.

## Screenshots for a PR

For a change that alters what users see, put screenshots in the PR description. Boot an instance,
drive it to the affected screen over DevTools on its port (any Chromium DevTools client works), and
capture the window there. The fixtures use fixed ids and timestamps, so two boots differ only by the
code they run. If nothing visible changed, say so in the PR description instead.

Record once per pull request, in one session after the last code change. Record again only if a later
change alters what the recording shows. Never record to debug: use tests, the app's log, or a single
DevTools screenshot.

A `.env` is optional: without one the app has no backend URLs or keys, but it boots and renders local
screens.
