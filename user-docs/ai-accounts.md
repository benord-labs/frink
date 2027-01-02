# AI accounts

Frink runs your chats through Claude (Anthropic, via Claude Code), OpenAI (via Codex), OpenCode, GitHub Copilot or Cursor. If you're already signed into one in your terminal, that's all Frink needs — it uses the same sign-in, as you. This guide covers how to connect, what Frink stores, and why things behave the way they do.

## Connecting

### Use your Claude Code or Codex sign-in (recommended)

1. Nothing to do first. If you aren't signed in, the Claude page offers **Sign in with Claude** and the OpenAI page offers **Sign in with ChatGPT**. Each opens your browser and connects by itself when you're done (macOS and Linux).
2. In Frink, open a new chat and click **Connect Claude** or **Connect OpenAI**, or go to Settings → AI providers → **Add an account** → **Sign in with Claude** / **Sign in with OpenAI**. Frink names the account after the sign-in's email; rename it any time from the account's ⋯ menu. A Codex sign-in kept in the macOS keychain is named "OpenAI" instead: Frink only checks that it exists and never reads it, so it can't see the email.

That's it. **Frink never reads or stores your token.** It only checks that the sign-in exists; the `claude` or `codex` program Frink launches reads its own credential and refreshes it itself, exactly as it does in your terminal.

Every AI account belongs to this computer — Claude and OpenAI sign-ins and API-key accounts alike.

OpenAI chats don't have Plan or Debug mode yet, so Frink doesn't offer them there.

Codex's own helper agents are off for now in OpenAI chats. Frink doesn't offer them to Codex until it can check what they run. An OpenAI chat can still [ask another agent](#asking-another-agent) through Frink.

If Codex settings managed on your computer or by your organisation switch helper agents, or another feature Frink keeps off, back on, Frink won't start the OpenAI chat. It tells you which setting to ask whoever manages Codex to change.

### OpenCode (macOS and Linux)

OpenCode is a free, open-source coding agent that can use many AI providers, including free models. Frink runs the OpenCode you install yourself.

**OpenCode is in preview**, so Frink shows a Preview tag next to it: chats work, but Flows, your MCP servers and your hooks don't work with it yet. More under "Not in OpenCode chats yet" below.

1. Install OpenCode 1.19 in your terminal: `npm install -g opencode-ai@1.19`. Check it with `opencode --version`.
2. Optional: run `opencode auth login` to add your own AI provider. Without it you get OpenCode's free models.
3. In Frink, go to Settings → AI providers → **Add an account** → **Connect OpenCode**.

**Frink stores no credential for OpenCode.** OpenCode keeps its own sign-ins, and Frink only checks that OpenCode is installed. The model picker shows "OpenCode default" until your first message, then the models OpenCode offers.

What to know:

- **Frink ignores your OpenCode config files while it runs OpenCode, for safety.** Your settings could let OpenCode act without asking, so Frink starts it with its own. Your sign-ins and your instructions files (`AGENTS.md`, `CLAUDE.md`) still apply.
- **OpenCode asks Frink before every command, file change, web fetch or web search**, and you answer on the same cards as any other chat. Frink also holds each command until it has been allowed. Reading and searching files in the chat's folder doesn't ask (in a general chat that folder is your home folder). Opening a `.env` or `.env.something` file is refused by Frink's built-in deny list, with no card (`.env.example` opens freely). Opening another file whose name ends in `.env`, such as `prod.env`, asks first. A link with an ordinary name that points at a `.env` file isn't caught. Searching the folder doesn't ask, so a search can still show lines from a `.env` file. If OpenCode ever finishes an action without asking, Frink stops the chat. More in [Permissions](./permissions.md#opencode).
- **Frink's own chat tools work**, such as the [in-app browser](./browser.md), project search and building a Flow from a chat. Frink checks each call itself, with the same rules and cards as any other chat.
- **Not in OpenCode chats yet:** Auto, Flows, MCP servers, adding to a running turn (a message you send waits for the turn to end; **Send now** stops the turn first), Debug mode and OpenCode's own slash commands. Plan mode uses OpenCode's own plan mode.
- **OpenCode chats aren't counted in the Usage tab.** They also show up in OpenCode's own list of past sessions.
- **macOS and Linux for now.** Windows isn't supported yet.
- **On Linux, if `npm install -g` fails with a permission error**, use OpenCode's own installer instead: `curl -fsSL https://opencode.ai/install | bash -s -- --version 1.19.0`. It puts OpenCode in `~/.opencode/bin`, where Frink looks for it.
- **OpenCode 2 previews aren't supported yet.** Frink shows, for example, "Frink has checked OpenCode 1.19. You have 2.0.29, which Frink hasn't checked yet. To use OpenCode in Frink now, go back to OpenCode 1.19." To go back to 1.19:
  1. Remove OpenCode 2 the way you installed it. If you used OpenCode's install script, delete `~/.opencode/bin/opencode`, or Frink keeps finding it.
  2. Move OpenCode's data folder aside, because 1.19 can't open the one OpenCode 2 wrote: `mv ~/.local/share/opencode ~/.local/share/opencode-2-backup`. This hides your OpenCode 2 sessions and sign-ins (move the folder back if you return to OpenCode 2).
  3. Install 1.19 with `npm install -g opencode-ai@1.19`, check that `opencode --version` shows 1.19, and run `opencode auth login` again if you use your own AI provider.

### GitHub Copilot (macOS and Linux)

GitHub Copilot is GitHub's coding agent. Frink runs the Copilot you install yourself, signed in with your own GitHub account, including the free plan.

**GitHub Copilot is in preview**, so Frink shows a Preview tag next to it: chats work, but Flows, your MCP servers and your hooks don't work with it yet. More under "Not in Copilot chats yet" below.

1. Install Copilot in your terminal: `npm install -g @github/copilot`. Check it with `copilot --version`.
2. Sign in: run `copilot login` and finish in your browser.
3. In Frink, go to Settings → AI providers → **Add an account** → **Connect GitHub Copilot**.

**Frink stores no credential for GitHub Copilot.** Copilot keeps its own sign-in. Frink only checks that Copilot is installed, and that it's signed in each time a chat sends a message. The model picker shows "GitHub Copilot default" until your first message, then the models your plan offers. A free plan offers one model, Auto. Models that let you choose how hard they think show the effort slider.

What to know:

- **Frink has checked GitHub Copilot 1.0.120 and later 1.0 releases.** Copilot updates itself, so a newer release can stop working in Frink until Frink checks it. Frink tells you when that happens.
- **Inside Frink, your own Copilot hooks, MCP servers and saved approvals don't apply, for safety.** They could let Copilot act without asking, so Frink starts Copilot with its own settings. Your sign-in still applies, and Copilot in your terminal is unchanged.
- **GitHub Copilot asks Frink before every command, file change, web fetch or web search**, and before it reads anything outside the chat's folder. You answer on the same cards as any other chat. Reading and searching files in the chat's folder doesn't ask (in a general chat that folder is your home folder). Opening a `.env` or `.env.something` file is refused by Frink's built-in deny list, with no card (`.env.example` opens freely). Opening another file whose name ends in `.env`, such as `prod.env`, asks first. A link with an ordinary name that points at a `.env` file isn't caught. A search whose file filter can match a `.env` file, such as `*.env` or `.env*`, asks first too, but a filter where one `*` covers the whole of `.env`, such as `*.local` (which can match `.env.local`), isn't caught. A search with no filter, or with one that only leaves files out such as `!node_modules`, doesn't ask, so it can still show lines from a `.env` file. If Copilot ever finishes an action without asking, Frink stops the chat. More in [Permissions](./permissions.md#github-copilot).
- **Plan mode uses Copilot's own plan mode.** Copilot saves its plan to a file in Frink's own Copilot folder, and Frink lets that one file through without a question. You may still see a card when Copilot first writes or reads it. The plan shows as Copilot's reply, not as a plan card.
- **Frink's own chat tools work**, such as the [in-app browser](./browser.md), project search and building a Flow from a chat. Frink checks each call itself, with the same rules and cards as any other chat.
- **Not in Copilot chats yet:** Auto, Flows, MCP servers, adding to a running turn (a message you send waits for the turn to end; **Send now** stops the turn first) and Debug mode.
- **Organisation-managed and GitHub Enterprise Server accounts aren't supported yet.** Frink won't start Copilot when an organisation or your device manages its settings.
- **Copilot chats use your Copilot plan, the same as in the terminal.** They aren't counted in the Usage tab.
- **macOS and Linux for now.** Windows isn't supported yet.
- **On Linux, if Frink says Copilot isn't signed in after `copilot login`**, make sure your keyring (GNOME Keyring or KWallet) is unlocked, or set `COPILOT_GITHUB_TOKEN` in your shell profile, then try again.

### Cursor (macOS and Linux)

Cursor is the coding agent from the Cursor editor. Frink runs it with your own Cursor account, through Cursor's own toolkit, which comes with Frink, so there's nothing to install. **Cursor needs a paid Cursor plan to work in Frink.**

**Cursor is in preview**, so Frink shows a Preview tag next to it: chats work, but Flows, building a Flow from a chat, your MCP servers and your hooks don't work with it yet. More under "Not in Cursor chats yet" below.

1. In Frink, go to Settings → AI providers → **Add an account** → **Connect Cursor**.
2. If Cursor isn't signed in on this computer, click **Sign in to Cursor**. Your browser opens Cursor's sign-in page (the button reads **Continue in your browser** while Frink waits). Finish there, and Frink checks again on its own.
3. Click **Connect**.

**Frink stores no Cursor key.** Cursor's sign-in creates a key named "Frink" for your Cursor account and keeps it in Cursor's own folder on this computer. Frink never reads it. It only checks that Cursor is signed in, and again each time a chat sends a message. The model picker starts on "Cursor default", which runs Auto, and shows Cursor's models once Cursor is connected. Frink refreshes the list each time a chat sends a message. Models that let you choose how hard they think show the effort slider.

Frink uses only Cursor's own sign-in: a `CURSOR_API_KEY` set in your shell doesn't apply to Cursor in Frink.

What to know:

- **Inside Frink, your own Cursor hooks, MCP servers, rules and skills don't apply, and neither do the project's `AGENTS.md` and `.cursor/rules`, for safety.** They could let Cursor act without asking, so Frink starts Cursor with a settings folder of its own for each chat. Your sign-in still applies, and the Cursor editor is unchanged.
- **Cursor asks Frink before every command and file change**, and before it reads anything outside the chat's folder. You answer on the same cards as any other chat. Reading and searching files in the chat's folder doesn't ask (in a general chat that folder is your home folder). In a general chat, a search of your whole home folder is refused, because it holds your Cursor sign-in; search a folder inside it instead. Opening a `.env` or `.env.something` file is refused by Frink's built-in deny list, with no card (`.env.example` opens freely). Opening another file whose name ends in `.env`, such as `prod.env`, asks first. A link with an ordinary name that points at a `.env` file isn't caught. A search whose file filter can match a `.env` file, such as `*.env` or `.env*`, asks first too, but a filter where one `*` covers the whole of `.env`, such as `*.local` (which can match `.env.local`), isn't caught. A search with no filter, or with one that only leaves files out such as `!node_modules`, doesn't ask, so it can still show lines from a `.env` file. Cursor's file and search tools never read or change Cursor's own settings folder or your Cursor sign-in; a command that touches them asks like any other command. Some of Cursor's own bookkeeping doesn't ask: files it keeps for the chat in Frink's own Cursor folder, such as an image you paste, and its to-do list. If Cursor ever finishes an action without asking, Frink stops the chat. More in [Permissions](./permissions.md#cursor).
- **Cursor only searches for text inside the chat's folder.** A text search of a folder outside it is refused. When a text search would follow a link that leads outside the folder, Frink asks about each place the link leads, as it does for any read outside the folder. If Frink can't work out in time where a search's links lead, the search is refused.
- **Web fetch, web search and helper agents are off for now.** Frink doesn't offer them to Cursor until it can check them before they run.
- **Plan mode uses Cursor's own plan mode.** The plan shows as Cursor's reply, not as a plan card.
- **Not in Cursor chats yet:** Auto, Flows, MCP servers, Frink's own chat tools (such as the in-app browser and building a Flow from a chat), adding to a running turn (a message you send waits for the turn to end; **Send now** stops the turn first) and Debug mode.
- **Cursor chats use your Cursor plan, the same as in Cursor.** They aren't counted in the Usage tab.
- **macOS and Linux for now.** Windows isn't supported yet.
- **On Linux, Cursor needs curl**, which Frink uses for Cursor's safety check. Most Linux systems already have it. If Frink says "Cursor in Frink needs curl", install curl with your system's software installer, then try again.

### API key

If you'd rather keep credentials inside Frink, paste an Anthropic API key (`sk-ant-api…`) under Settings → AI providers → **Add an account** → **Add a Claude API key**. The name is optional (it defaults to "Claude API key", then "Claude API key 2" and so on). The key is encrypted with `safeStorage` (macOS Keychain, libsecret on Linux) and stays on this machine. Paste it again on another machine to use it there.

You can have **as many API-key accounts as you want** — useful for separating Work vs Personal vs different orgs. Add a new one any time and pick which one a project uses in that project's settings (the account menu on a new chat only changes the chat you're starting). The account marked **Used for new chats** is the default; change it from another account's ⋯ menu.

## How your sign-in behaves

These are the things people notice and wonder about:

- **Frink always runs as whoever is signed in right now.** If you switch accounts in your terminal (or with an account switcher), your next chat simply runs as the new account. Nothing to reconnect. The account's name in Frink stays whatever you called it (a Claude account also shows the email it last ran as, which updates with you).
- **Signed out? Chats pause until you sign back in.** A new chat shows **Sign back in to keep chatting** (an open chat shows _your account_ **was signed out**) and re-checks every few seconds. Click **Sign in again**, then **Sign in with Claude** or **Sign in with ChatGPT** to finish in your browser. Your other AIs are offered as a switch.
- **Removing an account never moves its chats.** A chat keeps its account and provider until you move it. If you remove that account, the chat stops with **This chat's login was removed** and offers **Retry with** another account of the same provider, **Continue with…** another provider, or to add one. You can move any chat yourself from the account menu in its header; see [Switching tools](portable-across-tools.md#switching-tools).
- **Rotation can't interrupt a running agent.** The agent holds the credential itself and refreshes it mid-run under the same lock your terminal uses. Earlier versions handed the agent a copy of the token taken at start time, so anything that rotated your credential — another terminal, another app — revoked that copy and every in-flight agent failed at once with a 401. That whole class of failure is gone.
- **One sign-in per provider per machine.** This mirrors how `claude` and `codex` themselves work: one sign-in per user, not one per project. For Claude it has to be the main sign-in — `claude` also creates project-scoped sub-credentials when used inside specific folders, and Frink can't use those. If Frink reports no sign-in found, click **Sign in with Claude** on the Claude page. To use a second Anthropic identity in the same Frink, add an API-key account.
- **Each machine connects on its own.** Sign-ins and API keys live on that machine and don't travel. On a new Mac you'll see the connect prompt again — connect once and you're done. Names are per machine too ("Personal Claude" on your laptop, "Work Claude" on your desktop).
- **macOS asks about the keychain once, when you connect.** "Frink wants to use your confidential information stored in 'Claude Code-credentials' in your keychain." Click **Always Allow**. It happens at connect time on purpose — that's the one moment the dialog is in front of you. Afterwards Frink only checks that the entry still exists, which needs no access to its contents.

## Which `claude` binary does Frink use?

**Frink ships its own bundled `claude` binary.** It does not call the `claude` you have installed in `/usr/local/bin`, `~/.npm/bin`, Homebrew, nvm, or anywhere else.

Why this matters:

- **Versions can drift.** If Anthropic ships a new `claude` v2.X with a feature your terminal `claude` has but Frink's bundled one doesn't, Frink won't have that feature until the next Frink update.
- **Your sign-in still works across both binaries.** The macOS keychain entry (`Claude Code-credentials`) is shared at the OS level. Whether you ran `claude auth login` from your terminal `claude` or Frink's bundled one, both can read it.
- **You can't currently point Frink at a custom `claude`.** Custom binary path / launch arguments are on the roadmap (see [t3code](https://github.com/pingdotgg/t3code) for prior art); not supported today.

If you hit a feature gap because of version skew, opening an issue with the `claude` version difference is the fastest path to getting it fixed.

## What Frink stores per account

All of it lives on this machine and nothing leaves it — each machine connects on its own.

| Account                 | What's stored                                      |
| ----------------------- | -------------------------------------------------- |
| **Claude Code sign-in** | A pointer to the keychain entry. No token.         |
| **OpenAI sign-in**      | A pointer to your local Codex sign-in. No token.   |
| **OpenCode**            | A note that OpenCode is connected. No token.       |
| **GitHub Copilot**      | A note that GitHub Copilot is connected. No token. |
| **Cursor**              | A note that Cursor is connected. No key.           |
| **API key** (Anthropic) | The encrypted token via Electron `safeStorage`.    |

Reconnecting an account never creates a duplicate: Frink updates the existing row in place, so your project assignments and default-account setting are kept.

### Choosing models

Settings → AI providers → **Models** lists the models of each connected provider, with a switch to show or hide each one in the model picker. The newest model of each kind is listed first; older versions sit behind **Show N older models**. Each provider keeps at least one model on.

## Asking another agent

An agent in Frink can give a job to another one, on any provider you are signed in to, and carry on by itself. The bot can too. The other one is called a sub-agent. Ask in your own words: "Ask Codex what it thinks of this plan", "Have Claude write the tests while you do the page", or "Put this lamp on a clean table, and keep every scratch". Claude can't make pictures, but Codex on a ChatGPT sign-in can.

- **Open it at any time.** The chat shows a card with who was asked and how it is going. **Open** shows the sub-agent's whole conversation, where you can read along, answer a permission, stop it or write to it. It isn't in your chat lists: you get to it from the card.
- **The agent is told when the job is over**, reads the answer and carries on. It can then give the same sub-agent a next job.
- **It works where the chat works**: the same project, worktree and linked projects, so both can change the same files. Only the bot can choose a project for it.
- **It may do no more than the chat may.** It follows the same permission rules and the chat's Auto setting, and asks you when it needs a yes.
- **It gets the job and the files that go with it**, not your chat. A saved file must be in the project folder, or in Documents, Desktop or Downloads in a general chat or the bot's. At most 5 files of 20 MB each. On a Mac, iPhone photos (HEIC) are handed over as JPEG.
- **Your original picture is never changed.** The new one shows in the chat that asked, and the agent can upload it to a site.
- **Up to 3 work for one chat at once**, and 6 in all of Frink. One turn may take 60 minutes. A sub-agent can't start others.
- **It uses that provider's own login**, so its work counts towards that plan. If you reach your plan's picture limit, the chat says when it resets.

**Stop** in the chat stops its sub-agents too. Archiving or deleting the chat does the same to them.

In Plan mode, the agent puts the job in its plan instead. Flows don't use sub-agents. A Cursor chat can't start one, but Cursor can be asked.

## Usage

**Settings → Usage** (or the gauge icon at the bottom of the sidebar, next to Discord) opens with how you've used Frink on this computer:

- **Your totals.** Tokens since your first Frink chat here, your busiest day, your current and best streak of days in a row, and how many conversations you've had. Tokens count what the AI read and wrote. Re-reads of earlier messages aren't counted, so this number won't match your plan limits.
- **Activity.** A year of days, darker where you used Frink more. Hover a day to see its tokens. If you use both Claude and OpenAI, you can show just one of them.
- **Highlights and Most used.** Your flow runs, finished tasks, top flow, favourite model and busiest time of day, plus the skills and integrations your chats use most.
- **Read from this computer only.** Frink works these out from its own chat history on disk; nothing is sent anywhere. The first time can take a moment; after that it only reads what's new.

### Plan limits

Below that, the same tab shows how much of your Claude and OpenAI (ChatGPT) plans is left in each rolling limit: the 5-hour session window, the weekly window, and for ChatGPT Free or Go the monthly allowance. Each window has a reset countdown and a link to manage usage on claude.ai or chatgpt.com. It's the same readout as Claude Code's `/usage` and Codex's `/status`, read through Frink's bundled `claude` and `codex` programs. Frink never reads your token to get it.

- **Subscription logins only.** Claude needs a Pro, Max, Team or Enterprise login; OpenAI needs a ChatGPT plan login. API-key accounts have no plan limits, so that group shows a short message and a link to AI providers instead of bars.
- **No chat needed.** Frink starts a brief background session for each provider that only reads usage. It sends no message, so it costs nothing against your plan. Each is read at most every 5 minutes while the tab is open, and the "updated Xm ago" label shows how fresh it is.
- **Each window shows what's left.** The bar's fill is the share of the window you have left. A thin line marks where you'd be if you spent evenly, and an icon shows whether you're ahead of, on, or under that pace. Per-model weekly limits (for example Fable) get their own row.
- **The logins you're signed in to.** Each group names the plan and email it belongs to: the login Claude Code or Codex is using right now, even when the other provider is your overall default. If you switch Claude logins, including with an account-switcher app, the tab reads the new login straight away and never shows the old one's bars.

### Small questions to Claude

Some of what Frink does outside your chats takes a short question to Claude: reading what you answer your bot, naming a chat, explaining part of a reply, or writing what happened in plain words. At the bottom of **Settings → Usage** you can see how many it asked in the last 30 days, what for, and what they came to.

- **The dollars are Claude's API prices.** On a Claude plan they aren't a bill: each question uses a little of your plan. With an API key, they are on your bill.
- **Claude's own estimate.** It gives none for a question that was cancelled, took too long or was turned away, such as at a usage limit, so those are missing.
- **Only on this computer.** Frink keeps the time, the kind and the cost of each, never what was asked.

### When a chat hits its limit

When a Claude or Codex chat runs out of plan usage, it doesn't just stop. It says when the limit resets ("Claude usage limit reached. Carries on by itself at 3:05 PM.") and carries on by itself about a minute after that, picking up where it left off, or sending your message again if the AI never got to answer it. The chat then notes "Carried on by itself at …" above the reply.

- **Carry on now** tries straight away, and **Don't carry on** cancels it. After you cancel, **Carry on at reset** turns it back on for that chat.
- **Several chats on one login** take turns, about one a minute, so they don't all hit the limit again at once. If a chat is still limited after 3 tries, Frink stops and says so.
- **Signing in to another Claude account** under the same login, in your terminal or with an account-switcher app, carries the chat on within a minute instead of waiting for the reset. If that account is out of usage too, the chat waits for that account's reset. Codex chats always wait for the reset.
- **Moving the chat to another login** leaves carrying on to you: the buttons stay, but Frink won't carry it on by itself. Move it back and the wait returns.
- **Messages you queued wait too.** Anything you queued before the chat stopped goes out after it has carried on. If you chose **Don't carry on**, it goes out once the limit resets. A message you send while the chat is waiting still goes straight away.
- **Pull request updates wait too.** If Frink is watching a pull request for the chat, news about it arrives once the chat has carried on.
- **Frink needs to be open.** On a Mac, closing the window is fine as long as Frink is still running. While a chat is waiting and the reset is less than 6 hours away, Frink keeps your computer awake. If Frink was closed or your computer was asleep at the reset, the chat carries on as soon as Frink is back, unless the reset was more than a day ago.
- **Turn it off** in **Settings → Preferences → Carry on by itself**. It's on by default, and it also covers [chats cut off when Frink closed](task-lifecycle.md#when-frink-closes-while-a-chat-is-working).
- **Claude and Codex only.** OpenCode, GitHub Copilot and Cursor don't tell Frink when their limit resets, so their chats keep the manual buttons. Chats inside a Flow keep their own recovery.
- Waiting spends nothing. Carrying on uses your plan like any other message.

## When things go wrong

- **"Sign back in to keep chatting"** (or **"… was signed out"** in an open chat) — the account exists but its sign-in is missing. Click **Sign in again**, then **Sign in with Claude** or **Sign in with ChatGPT**. For an API-key account, paste a fresh key under Settings → AI providers.
- **"macOS blocked Frink from your Claude login"** — click **Sign in with Claude** on the same page to sign in again. You'll only ever be asked about the one main entry, and only while connecting.
- **"An account named X already exists"** when adding a new account — pick a different name, or disconnect the existing one first. Same-name accounts would collide unpredictably.
- **Linux without a keyring** — Frink won't store a key or token it can't encrypt, so adding the account shows an error instead. Install GNOME Keyring or KWallet, relaunch Frink, then add the account again.
- **"Frink has checked OpenCode 1.19. You have …, which Frink hasn't checked yet."** — you have a different OpenCode, often a 2 preview. If the message says to update, run `npm install -g opencode-ai@1.19`. If it says to go back, follow the steps to go back to 1.19 under [OpenCode (macOS and Linux)](#opencode-macos-and-linux), then try again.
- **"Settings from an organisation, sign-in provider or administrator can change how OpenCode asks for permission"** — your OpenCode gets settings from an organisation account, a company sign-in or your administrator, so Frink can't be sure it will still ask before it acts. Sign out of the organisation account with `opencode console logout`, or use Claude or OpenAI on this computer.
- **"Codex can't read its settings, so Frink didn't run this chat."** — your Codex settings file has a line Codex won't load, and the message names the file. If it mentions a line like `profile = "work"`, that's an old way of choosing a profile that Codex no longer supports: delete the line (to keep that profile's settings, move them out of the `[profiles.work]` section to the top of the file). Otherwise the message gives Codex's own reason. Fix the file, then send your message again.
- **"GitHub Copilot isn't signed in"** — run `copilot login` in Terminal, finish in your browser, then send your message again.
- **"Frink can't find GitHub Copilot on this computer"** — install it with `npm install -g @github/copilot`, check that `copilot --version` works in Terminal, then try again.
- **"Frink has checked GitHub Copilot 1.0.120 and later 1.0 releases. You have …"** or **"Frink has checked GitHub Copilot CLI 1.0.120 and later 1.0 releases. You have …"** — your Copilot is a version Frink hasn't checked. If it's older, run `copilot update`. If it's newer (Copilot updates itself), go back with `npm install -g @github/copilot@1.0`, or use Claude, OpenAI or OpenCode until Frink is updated for it.
- **"This GitHub Copilot release talks to apps in a way Frink doesn't support yet"** — your Copilot is newer than Frink supports. Use Claude, OpenAI or OpenCode until Frink is updated for it.
- **"Frink couldn't tell which version of GitHub Copilot you have"** — run `copilot --version` in Terminal. If that fails too, install Copilot again.
- **"Your organisation or device manages GitHub Copilot's settings, so Frink can't run it safely"** — those settings could let Copilot act without asking, so Frink won't start it. If you also have a personal GitHub account, switch Copilot to it (start `copilot` in Terminal and type `/user switch`), or use Claude or OpenAI on this computer.
- **"Frink can't run GitHub Copilot for GitHub Enterprise Server accounts yet"** — sign in to Copilot with a github.com account instead, or use Claude or OpenAI.
- **"GitHub Copilot didn't confirm Frink's safety settings"**, **"… stopped confirming Frink's safety settings"** or **"… started without asking before changes"** — Copilot didn't start the way Frink needs, so Frink stopped it before it could act on its own. Send your message again. If it keeps happening, update Copilot with `copilot update`, or use another provider.
- **"GitHub Copilot couldn't turn Plan mode on or off as asked"** — your message wasn't sent. Send it again.
- **"Frink can't check this tool yet, so it didn't run"** — Copilot or Cursor tried a tool or option Frink doesn't know how to ask you about. Nothing ran, and Copilot usually tries another way.
- **"Cursor isn't signed in"** with **"Sign in to Cursor in your browser, then send your message again."** (in a chat) — click **Sign in** on that message to open the **Reconnect Cursor Account** page. It shows **"Cursor isn't signed in. Choose Sign in to Cursor, finish in your browser, then try again."**: click **Sign in to Cursor**, finish in your browser, click **Reconnect**, then send your message again. If the message has gone, start from Settings → AI providers → **Add an account** → **Connect Cursor** instead (the last button there reads **Connect**).
- **"Cursor's sign-in didn't finish. Try again."** — Cursor's sign-in wasn't finished within about 20 minutes, or it failed. Click **Sign in to Cursor** again.
- **"Cursor needs a paid plan to work in Frink. Upgrade to Cursor Pro or higher, then try again."** — Cursor's free plan can't run in Frink. Upgrade your Cursor plan, or use Claude, OpenAI, OpenCode or GitHub Copilot.
- **"Frink couldn't reach Cursor. Try again in a moment."** — Cursor didn't answer while Frink checked it. Wait a moment, then click **Check again**.
- **"Part of Cursor is missing from this copy of Frink. Reinstall Frink, then try again."** or **"This copy of Frink has the wrong version of Cursor. Reinstall Frink, then try again."** (a chat shows them after **"Cursor didn't start."**) — the copy of Cursor that comes with Frink is damaged. Download and install Frink again.
- **"Cursor no longer offers [model]. Pick another model."** — Cursor has dropped the model this chat used. Pick another one in the model picker and send your message again.
- **"Cursor didn't load Frink's safety check, so Frink stopped it."**, **"Frink couldn't prepare Cursor's safety check, so it didn't start it."**, **"Frink couldn't start Cursor, so this turn didn't run."**, **"Frink can't start Cursor from this folder."** or **"Frink can't start Cursor for this chat."** — Cursor didn't start the way Frink needs, so Frink stopped it before it could act on its own. Send your message again. If it keeps happening, use another provider.
- **"Cursor changed how it asks Frink, so Frink stopped it."** — Cursor changed the way it checks with Frink before it acts, in a way Frink hasn't checked yet. Use another provider until Frink is updated for it.
- **"Cursor stopped unexpectedly, so this turn ended. Any steps shown above already ran."** or **"Cursor ran into a problem and stopped this turn. Try again."** — send your message again.
- **"The agent did something without asking first, so Frink stopped it. The step shown above already ran."** — the agent finished an action Frink hadn't allowed, so Frink stopped the chat. Check the step shown, then send your message again.
- **"Frink can't check this path, so it didn't run"**, **"Cursor's search only looks inside the chat's folder, so Frink didn't run it"**, **"Frink couldn't check where this search's links lead, so it didn't run it. Try a smaller folder."**, **"Frink couldn't check this step, so it didn't run"**, **"Frink couldn't read Cursor's request, so it blocked it."** or **"This turn has ended, so Frink didn't run this step"** — Frink refused one Cursor step, so nothing ran, and told Cursor why. Cursor carries on with the rest of the turn.
