# Contributing

## Prerequisites

- [Bun](https://bun.sh) — package manager and script runner. Do not use `npm`.
- Node 22.12+ — the local store uses Node's built-in `node:sqlite`.
- Git.

## Setup

```bash
git clone https://github.com/benord-labs/frink.git
cd frink
bun install
bun run claude:download     # vendored Claude CLI
bun run electron:download   # electron@43 has no install script
bun run dev
```

`bun install` itself needs no token.

`bun run dev` hot-reloads the renderer; main-process and preload changes need a restart.
`bun run dev:watch` relaunches the app on those changes instead, which ends any chats running in it.

## Tests

```bash
bun run test:run            # full suite
bun run test:run:coverage   # suite + coverage report
```

CI enforces the coverage floor on every pull request; the values live in
`scripts/testing/check-coverage-floor.mjs`. You don't need a full coverage run before committing:
run the tests for what you changed, and run the coverage form when you want to see the numbers.

The app's renderer is built with the React Compiler; tests are not, unless the file is named
`*.compiled.test.ts` or `.tsx` under `src/renderer` (`bun run test:compiled` runs only those). Put any assertion about render
counts or object identity in a compiled test file, because the compiler changes exactly those
results. Count renders of the component itself, never of a mocked child, and include a case that must
raise the count. A compiled test still does not measure the running app: confirm a "renders less"
claim against the QA build (`scripts/qa/README.md`).

### What the bot is told

When you change the bot's instructions in its chat (`src/main/lib/bot/home/prompt.ts`) or in its jobs
(`src/main/lib/bot/prompt.ts`), or the description of a tool it has, a unit test can't show what that
does. Try it on a real model:

```bash
bun run eval:bot --base origin/main                     # every case, before and after your change
bun run eval:bot --base origin/main --runs 10 --case 'result-*'
```

It needs the vendored Claude CLI and your own Claude login. All cases at the default 5 tries, before
and after, take 2 to 4 minutes and use about $4 of your plan or API credit at list price, so CI
doesn't run it.

- Add a case to `scripts/evals/bot/cases.ts` for what your change is for. It has to fail on the base
  and pass with your change. Add one for the opposite mistake too, such as asking first when told to send.
- Run every case on your final text, after you rebase, and put the output in the pull request. Don't
  compare with numbers from an earlier pull request: run both sides again.
- Commit `scripts/evals/bot/receipt.json`, which that run updates. CI fails when what the bot is told
  changed and isn't what was tried last. If somebody else's change to the same text was merged first,
  the file conflicts: rebase and run again, as the two were never tried together.
- If no case can show your change, such as a shorter text that should do the same, add
  `--reason "<why>"` to the run. For what can't change anything, such as a typo, skip the run:
  `bun run eval:bot --base origin/main --untried "<why>"`.
- `worse` is at least 3 fewer passes than the base. `unsure` is 1 or 2 fewer: run that case again with
  `--runs 10`. It finds large drops, not small ones.

It tries one message in a new chat or one run of a job, on one model, with made-up answers from every
tool. A case can say what the chat showed `above` the message, and gets Frink's real note of that. It
doesn't cover longer chats, question cards, web search, or the other notes Frink adds to a message.
What must never happen belongs in code, not in the instructions.

CI can't see a change to what a tool answers, as those texts are spread through the code. Add a case
for it where you can, and say in the pull request what you tried.

## Committing

There is no commit hook. CI runs the formatting check, oxlint, the structure lint, type check, knip,
the skill-content drift check and the test suite on every pull request
(`.github/workflows/test-suite.yml`); run them locally before you push. `bun run format` fixes
formatting, and `bun run lint` runs the format check, oxlint and the structure lint together.

The structure lint also counts provider-specific branches outside each provider's adapter, in both
`src/` and the phone app's `mobile/src/`. The phone has no adapter, so have the Mac send the label or
capability on `MobileComposer` (as `xhighSupported` does). The counts live in
`eslint-suppressions.json` and only go down: after you remove one, run
`bun run lint:structure --prune-suppressions` and commit the file. If you rename a counted file, rename its key in that file.
To hide the counted ones in your editor, give the ESLint extension `"eslint.options": { "applySuppressions": true }`.

## Pull requests

Keep each PR small and single-purpose — under ~500 lines of diff. Out-of-scope work you find along
the way belongs in a follow-up issue, not in the same branch.

## Where things live

- `user-docs/` — end-user guides.
- `patches/codex/` — the patch Frink applies to its bundled Codex. It is generated; see
  [`patches/codex/README.md`](patches/codex/README.md) before changing it.

## Conduct

[GitHub's community guidelines](https://docs.github.com/site-policy/github-terms/github-community-guidelines)
apply.
