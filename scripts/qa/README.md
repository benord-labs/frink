# QA app — an isolated Frink build on a fixed fixture workspace

Boots a prebuilt Frink on its own profile and DevTools port, seeded with a deterministic workspace,
for you or an agent to drive:

```
bash scripts/qa/build.sh && bash scripts/qa/seed.sh && bash scripts/qa/boot.sh
```

`boot.sh` runs in the foreground; Ctrl-C (or SIGTERM to it) stops the app and waits for it to exit.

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
- `scrub-host-env.sh` — sourced by `build.sh` and `boot.sh`: strips the host's electron-vite dev env
  (`ELECTRON_RENDERER_URL`, `NODE_ENV`, `VITE_*`, …) a Frink Dev agent shell carries, so the rig builds
  a production bundle and renders `out-qa`, not the host's dev server. boot.sh also sets
  `FRINK_QA_BUNDLE=1`, and main refuses to boot that bundle with a dev-server URL.
- `seed-db.ts` / `fixtures/` — the deterministic fixture workspace (`fixtures/index.ts` seeds it).
- The seeded Claude account (`QA Claude`) resolves through an empty marker file that `seed-db.ts` writes
  into the rig home, so the composer stays available without a Claude login on the machine. Because it
  always resolves, `boot.sh` runs the scripted fake `claude` by default: sends cost nothing. To run the
  real CLI on your own Claude login (and spend its quota), boot with `QA_REAL_CLAUDE=1 bash
  scripts/qa/boot.sh`. Either way, the first time the account resolves the app reads your
  `~/.claude.json` and stores that email on the fixture row, where Settings → Models shows it — keep
  that page out of screenshots you share.
- `use-fake-claude.sh` / `fake-bin/` — swaps the QA build's `claude` for a scripted fake that speaks the
  SDK protocol and answers fixed requests with no model call. `boot.sh` applies it on every boot.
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

A `.env` is optional: without one the app has no backend URLs or keys, but it boots and renders local
screens.

## Measuring interactions

`scripts/perf/interactions.mjs` drives one interaction at a time in a running instance and reports
what it cost: the worst frame and what it spent time on, input latency, and the longest renderer and
Electron main-process tasks, with wall time beside thread CPU time.

```
QA_VOLUME=1 FRINK_QA_PORT=40087 bash scripts/qa/seed.sh
QA_FOREGROUND=1 FRINK_QA_PORT=40087 bash scripts/qa/boot.sh &
FRINK_QA_PORT=40087 node scripts/perf/interactions.mjs [--scenario chat-switch] [--memory 15] [--keep-traces]
```

- `QA_VOLUME=1` adds a real workspace's size on top of the fixtures (`fixtures/volume.ts`): 345 chats,
  a 320-message transcript, and 1,700 finished Flow runs with their tasks and node runs.
- `QA_FOREGROUND=1` passes Chromium's `--disable-backgrounding-occluded-windows` and
  `--disable-renderer-backgrounding`, so a covered window should keep drawing frames. A window hidden
  at any point in a trace draws none, and the runner discards that trace either way.
  `QA_INSPECT_PORT=<port>` opens the main process to a Node CPU profiler.
- The fake `claude` streams its reply for `QA_STREAM_SECONDS` (default 60) when sent
  `Stream a long answer for the perf run.` The typing and panes scenarios use this, and they fail if
  the stream stops before the trace ends.
- `--keep-traces` writes each trace, which opens in the DevTools Performance panel, and a screenshot
  taken after the action. Check the screenshot: an action that opened nothing measures as clean.
- Run it with node, on a quiet machine. A long task whose CPU time is under half its wall time spent
  most of it off the CPU. With the load above the core count the verdict reads `starved` (waiting
  for a core); otherwise `off-CPU wait` (a disk, paging or a lock). Neither proves the code is
  fine: synchronous I/O or lock contention in the app also shows as off-CPU time. A chat
  switch slower than 100 ms from press to painted transcript reads `slow response`.

This instance is not the shipped app. `IS_DEV` is true in main, Sentry is off, background throttling
is off and there is no asar. Confirm a cost in a packaged build before fixing one that could depend
on those.
