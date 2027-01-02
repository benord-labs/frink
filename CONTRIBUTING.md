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

A unit test can't show what a change to the text the bot reads does: its instructions in its chat
(`src/main/lib/bot/home/prompt.ts`) and its jobs (`src/main/lib/bot/prompt.ts`), the description of a
tool, and what a tool answers it. Try it on a real model:

```bash
bun run eval:bot --base origin/main                     # every case, before and after your change
bun run eval:bot --base origin/main --runs 10 --case 'result-*'
```

It needs the vendored Claude CLI and your own Claude login. All cases at the default 5 tries, before
and after, take 2 to 5 minutes and use about $7 of your plan or API credit at list price, so CI
doesn't run it.

- Add a case to `scripts/evals/bot/cases.ts` for what your change is for. It has to fail on the base
  and pass with your change. Add one for the opposite mistake too, such as asking first when told to send.
- For what a tool of the bot's chat answers, give the case its real answer, as `sleep-with-a-reminder`
  does: the tools run on an empty database, on both sides. It counts as proof only when a grader checks
  that the bot used that tool, and each sentence that changed needs a case that had it.
- Run every case on your final text, after you rebase, and put the output in the pull request. Don't
  compare with numbers from an earlier pull request: run both sides again.
- Commit `scripts/evals/bot/receipt.json`, which that run updates. CI fails when a text changed and isn't
  what was tried last, and names the sentences. If the file conflicts, keep both sides' entries and run
  `bun run eval:bot --base origin/main --check`: only what it still names has to be tried again.
- If no case can show your change, such as a shorter text that should do the same, add
  `--reason "<why>"` to the run.
- To skip the run, say why: `bun run eval:bot --base origin/main --untried "<why>"`, with
  `--only "<piece>"` for each piece when more than one changed. That is for a typo, for a text the bot
  doesn't read, such as a label in the app, and for what can't be tried here. For the last, say how you
  tried it.
- `worse` is at least 3 fewer passes than the base. `unsure` is 1 or 2 fewer: run that case again with
  `--runs 10`. It finds large drops, not small ones.

It tries one message in a new chat or one run of a job, on one model, and most tools give made-up
answers. It doesn't cover longer chats, question cards, web search, or the notes Frink adds to a message.
It can't try what the browser answers, or a question Frink puts to Claude outside the chat and the jobs.
CI can't see a reply of fewer than five words, or a change in when something is said. What must never
happen belongs in code, not in the instructions.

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
