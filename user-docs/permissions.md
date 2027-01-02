# Permissions

Frink controls what your AI assistant can do on your machine — read which files, run which shell commands, call which MCP tools. The permission system sits between every tool the agent wants to use and the actual operation, asking you the first time and remembering your decision.

This guide explains how rules are shaped, how they're scoped, and how to write your own from the Settings → Permissions page.

## The short version

- The agent asks before doing anything new. You see a prompt with Deny / Allow once / Allow {tool} for {project}.
- Click "Allow Read for frink" once and the agent can read files inside frink from now on. Other projects on your machine are unaffected.
- Claude, OpenCode, Copilot and Cursor read and search a project linked to the chat without asking, except that Cursor can only list its file names, not search the text in its files. The built-in deny list, your deny rules and that project's own deny rules still apply to reads, but a search can still show lines from some files on the deny list. Changes there are handled like any change outside the chat's folder. See [Linked projects](#linked-projects).
- Open Settings → Permissions to see, edit, or hand-craft rules. Power-user grammar like `Bash(npm:*)` or `Edit(src/**)` lives here.
- A built-in deny list covers credential paths (`.env`, `.ssh/`, `.aws/`, `~/.gnupg`, etc.) on the surfaces Frink gates; no rule you write can override it. It is a static check, not a sandbox — [What's always blocked](#whats-always-blocked-system-deny-list) states its exact coverage and current limits.

## The three scopes

Every permission rule lives in one of three scopes. The scope determines when the rule fires.

| Scope | Where it stores | When it fires |
|---|---|---|
| **Policy** | `/etc/frink/managed-permissions.json` (macOS / Linux), `C:\ProgramData\frink\managed-permissions.json` (Windows) | Always. Managed by an admin; read-only inside the app. |
| **Project** | Frink's local SQLite, keyed by project ID | Only when the chat's active project matches |
| **User** | Frink's local SQLite, keyed by your machine user | Always, on this machine. Not synced to other machines. |

When the agent makes a tool call, Frink evaluates rules in order: **deny in any scope wins absolutely**, then `policy > project > user` for allow / ask. Miss in all three → prompt.

**Your saved "allow" decisions start over once.** Permission rules belong to this computer, so Frink clears the allow rules it was holding rather than hand this machine an approval it cannot show you gave here — that is the safe direction, because a wrong deny only costs you a click and a wrong allow does not. Your deny and ask rules are kept. The agent asks again the first time it needs something, and one click stores it for good.

## Rule grammar

A rule is a string. Two shapes:

```
ToolName                  ← "tool-wide": match any input for that tool
ToolName(content)         ← match only when the input matches "content"
```

`content` semantics depend on the tool. Examples:

| Rule | Effect |
|---|---|
| `Read` | Allow any Read call |
| `Edit(src/**)` | Allow Edit on any file under `src/` (glob, picomatch grammar) |
| `Read(/etc/hosts)` | Allow Read on exactly `/etc/hosts` (absolute path) |
| `Bash` | Allow any Bash call (broad — usually not what you want) |
| `Bash(npm:*)` | Allow any `npm <anything>` invocation |
| `Bash(git push:*)` | Allow `git push <anything>` but not `git pull` |
| `Bash(rm -rf:*)` | Match any `rm -rf <anything>` (useful for `deny` rules) |
| `mcp__shortcut__*` | Allow any tool on the `shortcut` MCP server |
| `mcp__shortcut__create_story` | Allow exactly that one MCP tool |
| `BrowserOrigin(https://example.com)` | Let the agent use that site in the [in-app browser](#the-in-app-browser) |
| `BrowserEval(https://example.com)` | Let the agent run its own code on that site in the in-app browser |

Parens in `content` must be escaped with backslash: `Bash(node -e "console.log\(1\)")`.

## Tool names

Tool names are **case-sensitive**. `Read` works; `read` and `READ` do not. If you mistype the case, Settings will catch it and suggest the right one.

Built-in tools Frink recognises:

| Tool | Operation | What it does |
|---|---|---|
| `Read` | read | Read a file's contents |
| `Glob` | read | Find files by pattern (always allowed — not rule-governed) |
| `Grep` | read | Search file contents (always allowed — not rule-governed) |
| `WebFetch` | read | Fetch a URL |
| `WebSearch` | read | Run a web search |
| `Edit` | write | Edit an existing file |
| `Write` | write | Create or overwrite a file |
| `MultiEdit` | write | Multiple edits to one file in one go |
| `NotebookEdit` | write | Edit a Jupyter notebook |
| `Bash` | write | Run a shell command |
| `Task` | write | Dispatch a subagent |
| `TodoWrite` | write | Track agent todos |
| `ExitPlanMode` | write | Transition from plan mode to execute |
| `Delete` | delete | Delete a file |
| `BrowserOrigin` | read | Use a site in the in-app browser |
| `BrowserEval` | read | Run the agent's own code on a site in the in-app browser |

MCP tools (`mcp__server__tool`) are open — any name matching the `mcp__` prefix is accepted because the MCP server universe is open by design.

## Rule types

Every rule is one of:

- **allow** — proceed without prompting
- **deny** — block, no prompt
- **ask** — always prompt the user, even after an earlier allow

Deny wins over allow if both match the same tool call.

### Tools you can't deny

A short list of tools is required for the agent to function correctly. You can `allow` or `ask` them, but `deny` is blocked at the input layer:

- `ExitPlanMode` — Frink handles it itself: when a plan is ready, it shows you the plan card and ends the turn, and **Approve & Run** starts the work. A rule can't block that step.
- `TodoWrite` — denying it silently breaks the agent's internal task tracking
- `Task` — denying it disables subagent dispatch entirely

If you want a prompt every time one of these fires, use `ask` instead.

## How a prompt becomes a rule

When the agent tries a tool with no matching rule, you'll see a prompt. The shape depends on the tool:

**File operations** (Read / Edit / Write / Delete / MultiEdit / NotebookEdit):

> **Allow Read in frink?**
> `src/main/index.ts`
> [Deny] [Allow once] [Allow Read for frink]

Click "Allow Read for frink" and Frink stores a tool-wide rule `Read` at this project's scope. The agent can read any file inside the project going forward. Reads in other projects still prompt, unless that project is [linked to the chat](#linked-projects).

If the file is outside the current project (e.g. `~/Desktop/other-project/foo.ts`), the "Allow Read for frink" button disappears — only Deny / Allow once. Project-scope rules wouldn't apply outside the project anyway.

**Bash, MCP, generic tools**: the prompt asks in words ("Run this command?") and shows a dropdown of suggested rules: "any npm test command" saves `Bash(npm test:*)`, and "any npm command" saves `Bash(npm:*)`. The words say what the rule lets through: only the first two words of a command count, so a rule made from `sudo rm old.txt` reads "any sudo rm command". Hover over a choice to see the rule itself. There are four buttons including "Allow on machine" for user-scope.

A command Frink cannot describe with a reusable rule — one built from a shell expansion, a substitution, or an `eval`-style command — is offered only as its exact text (`echo $(date)` becomes `Bash(echo $\(date\))`, since parentheses are escaped in a rule), because a `Bash(echo:*)` rule would also cover commands you never saw. A deny rule you wrote still applies to these. In the rare case where no rule could match the command at all, the "Always allow" row is hidden and you get Allow once / Deny only, rather than a button that silently remembers nothing.

Frink reads a command the way the shell does before it applies your rules. A single `&` ends a command just as `;` does, so a rule for the first command does not cover the one after it. For a loop or an `if`, the rule it offers is for the command inside, not for the word `do` or `then`, and sending output to a file anywhere in that command, or in one with a `{ … }` group, asks, even when the file is in the project or a temporary folder. `/dev/null` still never asks. Text that Frink can't read with certainty asks, such as a quote that never closes, and a rule you save for it covers only that exact command. A command of several lines like that asks every time, such as a heredoc whose text contains a command the shell would run (`$(…)` or backticks). Frink also asks when there is no command to check, such as an empty one or only a comment, and no rule can allow that.

A Bash rule covers the command, not where it saves its output. If a command sends its output to a file outside the project with `>`, `>>`, `2>`, `&>` or `>&`, Frink asks even when a rule such as `Bash(echo:*)`, or a tool-wide `Bash` rule, would allow the command. `echo x >> ~/.zshrc` asks; `echo x > notes.txt` inside the project does not. The prompt explains why, and "Always allow" saves the exact command (`Bash(echo x >> ~/.zshrc)`). Frink also asks when it cannot tell where the output goes: a target starting with `~`, or one containing `*`, `?`, `[` or `{`. These never ask: `/dev/null`, `/dev/stdout` and `/dev/stderr`, and `2>&1`-style forms. Outside a loop, an `if` or a group, neither do the temp folders (`/tmp`, `/var/tmp` and your system temp folder). In a worktree chat, the worktree counts as inside the project. The shell opens a redirect before its command runs, so Frink checks the target against your files as they are. If another part of the same command can run first or at the same time (anything other than simple commands such as `mkdir`, `echo`, `cat`, `ls` or `touch`, or a part run in the background), that part could change where the file lands, so every redirect to a file in the command asks. `mkdir -p dist && echo x > dist/out.txt` does not ask; `npm run build && echo done > status.txt` does. Limits: a file write written as a multi-line heredoc (`cat > ~/notes.md << EOF`) outside the project asks every time, because a multi-line command cannot be saved as a rule. A relative target is read from the folder the agent is actually in, including after an earlier `cd`. Commands that write files themselves (`tee`, `cp`, `sed -i`, a script) are not covered by this check.

**Letting an agent run a Flow** is the one prompt that is not about a tool, so it does not become a rule:

> **Let this chat's agent run "Nightly digest"?**
> 3 steps · manual_trigger, agent — Runs commands on this machine (agent)
> [Deny] [Always allow this Flow] [Allow once]

The card names the flow and summarises what it will execute, because a flow's name is chosen by the agent that wrote it. "Allow once" runs it a single time and stores nothing. "Always allow this Flow" turns on that flow's **"Allow agents to run this flow"** setting — it is a property of the flow, not a permission rule, so it will **not** appear under Settings → Permissions. Turn it back off in the Flow's own settings panel.

Starting a batch shows the same card with the number of runs it will start, so a single click can never authorise more work than you were shown.

## Linked projects

When you link a project to a chat (see [Linked projects](./projects.md#linked-projects)), Claude, OpenCode, GitHub Copilot and Cursor can read and search its files without a card. Cursor can list a linked project's file names, but a search of the text in its files is refused.

- Everything else is checked first: the built-in deny list, your policy, project and user rules, and the linked project's own deny and ask rules. A rule that denies or asks still does. A card from the linked project's own ask rule names that project and offers only Allow this time.
- Only reading and searching change. An edit, a new file or a command in a linked project is handled like any change outside the chat's folder.
- Linking and unlinking apply from the agent's next step. With each message you send, Frink tells the agent which projects are linked. It isn't told when you unlink one: that project is simply missing from the next list, and when no project is left linked, no list is sent.
- A search with no file filter can still show lines from a file on the deny list that the search doesn't skip, such as `credentials.json`, as it can in the chat's own folder. So can a search whose file filter reaches a deny-list name only through a wildcard, such as `*.ke[y]`.
- Codex reads files by running commands, and linking doesn't change how those are checked: a command that reads a linked project is handled like any command outside the chat's folder. Linking tells Codex where the project is.

## Writing rules by hand

Settings → Permissions has an **Add rule** field at the bottom of each scope card. Type a rule and a type (allow / deny / ask), click Add.

| What you want | Type this |
|---|---|
| Allow all reads in the project | `Read` |
| Allow Edit only inside `src/` | `Edit(src/**)` |
| Allow any `git` invocation | `Bash(git:*)` |
| Block any deletion of `.lock` files | `Bash(rm:*.lock)` (type: deny) |
| Allow Shortcut MCP across the board | `mcp__shortcut__*` |

The validator surfaces errors inline:

- Unknown tool: "Unknown tool `xyz`. Recognised tools: …"
- Wrong case: "Did you mean `Read`? Tool names are case-sensitive."
- Required-tool deny: explained above.
- Grammar issue: e.g. unmatched paren.

## What's always blocked (system deny list)

No rule you write can open up these paths. This is a static deny list, not a sandbox — it applies where Frink gates and inspects: file writes/edits, Claude `Read`s, Codex command/patch/terminal input, and commands whose path arguments Frink's classifier resolves (a command it can't statically resolve — an unlisted binary, `git diff --no-index`, a path made relative by an earlier `cd` — falls back to the ordinary ask prompt instead of a hard deny). Not covered today: Codex file reads, OpenCode, GitHub Copilot and Cursor file reads inside the chat's folder (opening a `.env` file by name is covered; their searches are not), MCP operation arguments, plus the `Glob`/`Grep` search tools on every provider. OS-level sandboxing to close these structurally is the planned follow-up. The list:

- `**/.ssh/**` — SSH keys + known_hosts
- `**/.aws/**` — AWS credentials
- `**/.gnupg/**` — GPG keys
- `**/.config/gcloud/**` — Google Cloud credentials
- `**/.gitconfig`, `**/.git/config` — Git config (may contain tokens)
- `**/.env`, `**/.env.*` — Environment files (likely secrets)
- `**/credentials.json`, `**/secrets.*` — Generic secrets
- `**/*.pem`, `**/*.key` — Private keys
- `**/id_rsa*`, `**/id_ed25519*` — SSH key pairs

`.env.example` is allowed (templates, no secrets). Symlink targets resolve through and obey the deny list — you can't sidestep it with a redirect.

## Pasted text and attached files auto-allow

When you paste a large block of text, or attach a file, Frink copies it into a per-chat folder under `~/Library/Application Support/.../claude-sessions/<chatId>/pasted/`. The agent then reads it from there. Reading it is auto-allowed — you don't see a prompt because you already chose to share it.

This covers every agent, including ones with no file-reading tool of their own:

- The agent's Read tool.
- Read-only shell commands such as `cat`, `head`, `tail`, `wc`, `sed -n '1,200p'`, `grep`, `rg` and `pdftotext <file> -`, when every file they name is in that folder.
- Grep and Glob searches of that folder. Cursor is the exception: it refuses any search outside its chat folder, and that includes this one.

Anything that writes, uses a redirect (even `2>/dev/null`), runs another command, or names a file outside the folder still prompts. A deny rule you set, or an ask rule you set for that command or tool, still wins over the shell and search auto-allow.

The auto-allow is scoped to the current chat's folder and runs after the system deny list. A read of a deny-listed file there is blocked, and a search of the folder prompts if any file inside it (a `.env`, say) is on that list. Other chats' files don't bleed across.

## Skills auto-allow

Frink-shipped skills (e.g. `frink-flows`) are **first-party assets Frink writes and maintains**, so the agent **reading** one is auto-allowed — no "external path" prompt. Frink installs them as **real copies** into the shared skills dirs (`~/.agents/skills`, `~/.claude/skills`) from the canonical `~/.frink/skills/`, and they carry a `.baseline.json` marker — that marker, not the location, is what grants the auto-allow.

Your **own** skills follow you across tools too: Frink projects them (real copies) into the shared skills dirs (`~/.agents/skills`, `~/.claude/skills`) when you spawn an agent. But because they're **yours, not first-party**, the agent reading one still prompts the first time — allow it once (or add a `Read` rule) and you're set. Anything copied in from another tool is treated the same way: it runs through your approval because Frink didn't author it.

The auto-allow is **Read-only** (editing or writing a skill file always prompts) and runs **after** the system deny list — a secret smuggled into a skills dir (e.g. a `.env`) is still blocked.

## Plugin tools

When you connect a plugin, your agents get that provider’s tools. They are not auto-allowed: they are reviewed exactly like any other tool. With **Auto permission mode** on, the active provider’s reviewer decides each call. With it off, a tool asks you the first time and you can choose "always allow" so it stops asking.

An **unattended flow** (triggered by a webhook, with nobody watching) would otherwise stall on that question. Two things prevent it: **Flow settings → Auto Mode** is on by default, so the flow’s agent steps run under the provider's reviewer; or you can add an allow rule for the tools that flow needs. If Auto blocks a step the flow needs, turn **Auto Mode** off for that flow and add allow rules for the tools the step uses: with Auto off, your allow rules always apply.

## Auto permission mode

Normally, a tool call that needs approval asks you. **Auto permission mode** delegates eligible approval requests to the active provider’s built-in AI reviewer: Claude Code Auto Mode for Claude, or Codex auto-review for Codex. Frink does not run a second home-grown judging model.

Auto is a **per-chat** setting, and it is always yours to change. Its permanent **Auto** control sits beside the chat mode selector in the composer. New chats start with Auto on; the choice you make before sending is saved to that newly created chat. When Auto cannot run — for example with an unsupported provider or model, or before your account has been checked — the same control stays visible as **Auto unavailable** and explains why. A project is not required: Auto works in a general chat too, where the folder it works in is your home folder. Plan mode is not one of those cases — Auto reviews the planning phase too: see **Auto in Plan mode** below.

Flows own their own setting in **Flow settings → Auto Mode**. It defaults on, including for existing flows that do not yet store a value, and it does not affect direct command or custom-node steps. When a Flow dispatches an Agent step into a chat, **it sets that chat’s Auto control to the Flow’s value** — so the whole chat runs the way the Flow does: the dispatched step, your answers to its questions, a Resume, and any reply you type yourself. While a run is on screen, the **Auto** switch on the run card shows which way Auto is set, and you can flip it there: if Auto blocks a step you want to run, turn Auto off, reply to the agent, and approve the step yourself when it asks. A change applies from your next message. The Flow re-applies its value each time it dispatches another step, so a change you make mid-run holds only until the Flow’s next step; once the run finishes the setting stays where the Flow left it until you change it. There is no application-wide Auto master switch.

Auto changes who reviews an eligible request; it does not remove the surrounding controls:

- Claude and Codex keep their provider sandbox and managed policies.
- Frink’s deny rules and the system deny list are applied first, so the reviewer can never allow something they block. Your allow rules are applied first too: a call they allow skips Codex’s reviewer, and today skips Claude’s as well. Claude can change that on its side and still send an allowed call to its reviewer, so for a step that must never be reviewed, turn Auto off. Server authorization remains enforced.
- Auto covers every tool type the same way — Bash, file operations, MCP tools, and Frink’s own flow tools. With Auto on, an eligible request does not raise a manual prompt (except in the case below); with Auto off, flow writes and other MCP tools ask through the standard prompt with “always allow” options.
- When Claude’s reviewer gives up: if it blocks several requests in a row (or many in one session), Claude stops reviewing and hands the next requests back to Frink. Frink never lets those run unchecked. In a chat you see the normal permission card. In a Flow run, or while a plan is being drafted with Auto on, Frink refuses the request and tells the agent to carry on without it or to ask you. Your saved allow rules still apply, so an action you have always allowed keeps running without a card.
- One exception: letting an agent **run** a Flow is a decision about that Flow, not about a tool, so it always asks you. With Auto on the card still appears and the run does not start until you answer — the agent is told the approval is pending rather than being left waiting. Turning on “Allow agents to run this flow” in Flow settings, or choosing “Always allow this Flow” on the card, stops it asking again.
- A reviewer decision is per request. Auto does not create lasting Frink permission rules.
- The provider reviewer can make mistakes, and it does not see every request: changes inside the folder the chat is working in are allowed without review, and only work outside that folder is reviewed. In a project chat that folder is the project. In a **general chat it is your whole home folder**, so Auto there can change files belonging to other projects without asking. Treat Auto as a convenience for work you trust, not as a guarantee against malicious instructions. The [system deny list](#whats-always-blocked-system-deny-list) still applies either way.
- A [linked project](#linked-projects) is not a folder the chat works in, so with Auto on Claude's reviewer still reviews changes there. Reads and searches in a linked project are allowed by Frink first, like a call your allow rules allow.

Claude Auto is available only on Claude Sonnet and Opus models that Frink reports as supported. Codex uses its native auto-review while retaining the `workspace-write` sandbox and `on-request` approval policy.

### Your own Auto Mode rules

If you have taught Claude Code's Auto Mode which actions to allow or block, Frink's Claude chats and Flows follow the same rules. Frink reads the `autoMode` section of your own `~/.claude/settings.json`, as Claude Code does in the terminal; `autoMode` rules in a project's settings are never used, the same as in Claude Code.

- If a block list leaves out `"$defaults"`, Frink still keeps Claude's built-in block rules (force pushes, `curl | bash`, sending data out), because Flows run with nobody watching. Your allow rules and setup notes are used exactly as you wrote them.
- A list Claude can't read, such as text where a list belongs, is skipped; your other lists still apply.
- Changes reach newly started chats and every Flow run. A chat that is already running keeps the rules it started with.
- Codex follows its own reviewer rules: the `[auto_review] policy` in your `~/.codex/config.toml`.

### Messages from your other sessions

A Claude chat can receive a message from one of your other Claude sessions: a terminal session or another chat. The message starts a new reply in that chat (see [Your chats and terminal sessions can message each other](portable-across-tools.md#your-chats-and-terminal-sessions-can-message-each-other)). It never counts as your approval: the reply runs under the chat's own permissions, so anything that would ask you still asks you, and Auto reviews exactly what it would review for your own message.

Which messages get through follows Claude Code's **Messages from your other sessions** setting (`crossSessionInbound` in `~/.claude/settings.json`): `accept`, `hold` or `refuse`. When it is unset, Claude Code delivers a message when both sessions run in the same permission class. A chat with Auto on or off counts as asking for permission, like a normal terminal session, so messages between them arrive. A session that skips permission prompts can't reach a Frink chat unless you set `accept`.

### Auto in Plan mode

Auto reviews tool requests in Plan mode too — both the **planning phase** (the reading and running the agent does to build its plan) and, when the plan is accepted, the implementing phase. So a Plan-mode chat or Flow with Auto on runs without stopping to ask you for eligible tools throughout. Auto is still **not** the same as approving the plan: the plan itself still stops for you unless the Flow step is set to **auto-approve** (that separate checkbox is what skips the plan review). Turning Auto on never auto-approves a plan.

Two things worth knowing. First, if the provider's reviewer cannot run for a plan step — for example on an unsupported model — Auto fails safe: an unattended Flow denies the tool rather than silently allowing it, while an attended chat may show denials instead of prompts in that rare case. The same goes for a request Claude's reviewer gave up on while the plan is being drafted: it is refused, not shown as a card. Second, for a Flow's Plan step that is set to auto-approve, you will see the readout above the input switch from **Plan** to **Agent** with **Auto on** beside it once the plan is accepted, and the implementing half is reviewed the same way — on every kind of plan card.

## The in-app browser

The agent can use the [in-app browser](./browser.md) without a card. What asks is the site:

- **Local pages are always allowed**: `localhost`, any `127.` address, `::1` and names ending in `.localhost`. No rule can block them.
- **Any other site needs a `BrowserOrigin` rule.** With none, the card asks "Let the agent use example.com in the browser?". **Always allow** saves `BrowserOrigin(https://example.com)` for the project or the machine; the dropdown and Settings → Permissions show it as "example.com in the browser".
- **Running the agent's own code on a site needs a `BrowserEval` rule**, asked separately ("Let the agent run its own code on example.com in the browser?"). Allowing a site with `BrowserOrigin` never covers it, but denying a site blocks scripts there too. On local pages it doesn't ask.
- **The content is the site's address**: the scheme, the host and any port, such as `https://example.com` or `http://192.168.1.20:8080`. It must match exactly; `http` and `https`, other ports and other subdomains are different sites. A `deny` rule blocks the site without a card. `BrowserOrigin` or `BrowserEval` with no address covers every site: as an allow rule that is broad, as a deny rule it blocks all sites but local pages.
- **In a Claude chat with Auto on, Claude's reviewer answers instead of a card**, for sites and for scripts, including where you saved an `ask` rule. Deny rules still block. Other tools keep the card in Auto.
- **A Flow run never asks**: with no saved rule, the Flow step is refused. Save the rule from a chat first.
- **A chat with no folder at all can only use local pages.** A general chat works from your home folder, so it asks like any other chat.
- **In Plan mode** the agent can open and read pages and take screenshots, but not click, type, upload or run code.

## OpenCode

OpenCode chats (macOS and Linux) use the same cards and the same rules as any other chat.

- **OpenCode asks Frink before every command, file change, web fetch or web search**, and before it touches anything outside the chat's folder. Your rules decide; when none does, you get a card. A denial blocks that one action and OpenCode carries on.
- **Reading and searching files in the chat's folder doesn't ask.** In a general chat that folder is your home folder. Opening a `.env` or `.env.something` file is refused by Frink's built-in deny list, with no card (`.env.example` opens freely). Opening another file whose name ends in `.env`, such as `prod.env`, asks first. A link with an ordinary name that points at a `.env` file isn't caught. Searching the folder doesn't ask, so a search can still show lines from a `.env` file.
- **Reading and searching a [linked project](#linked-projects) doesn't ask either**, and works as it does in the chat's folder: a `.env` file is refused by name, and a search can still show lines from one.
- **Frink also holds every command until its check has allowed it**, so no command runs that Frink didn't allow.
- **If OpenCode ever finishes an action without asking, Frink stops the chat.**
- **Frink ignores your OpenCode config files while it runs OpenCode, for safety**, and won't start OpenCode at all when an organisation, company sign-in or administrator sends it settings.
- **Frink's own tools, such as the in-app browser, are checked by Frink itself**, with the same rules and cards as in any other chat.
- **Auto and hooks don't apply to OpenCode chats yet.**

## GitHub Copilot

GitHub Copilot chats (macOS and Linux) use the same cards and the same rules as any other chat.

- **Copilot asks Frink before every command, file change, web fetch or web search**, and before it reads anything outside the chat's folder. Your rules decide; when none does, you get a card. A denial blocks that one action and Copilot carries on. Helper agents that Copilot starts inside a chat ask the same way.
- **Reading and searching files in the chat's folder doesn't ask.** In a general chat that folder is your home folder. Opening a `.env` or `.env.something` file is refused by Frink's built-in deny list, with no card (`.env.example` opens freely). Opening another file whose name ends in `.env`, such as `prod.env`, asks first. A link with an ordinary name that points at a `.env` file isn't caught. A search whose file filter can match a `.env` file, such as `*.env` or `.env*`, asks first too, but a filter where one `*` covers the whole of `.env`, such as `*.local` (which can match `.env.local`), isn't caught. Listing file names doesn't ask. A search with no filter, or with one that only leaves files out such as `!node_modules`, doesn't ask, so it can still show lines from a `.env` file.
- **Reading and searching a [linked project](#linked-projects) doesn't ask either**, with the same `.env` checks as in the chat's folder.
- **Some of Copilot's own bookkeeping doesn't ask**: its notes for the chat, checking on a command it started, and handing work to its helper agents. None of these change your files.
- **Copilot's plan file usually doesn't ask.** Copilot saves its plan in Frink's own Copilot folder, not in your project, and Frink lets only that one file through without a question, in any mode. You may still see a card when Copilot first writes or reads it.
- **A tool or option Frink can't check is refused**, so it never runs without asking. Copilot is told and usually tries another way.
- **If Copilot ever finishes an action without asking, Frink stops the chat.**
- **Your own Copilot hooks, MCP servers and saved approvals don't apply inside Frink, for safety**, and Frink won't start Copilot at all when an organisation or your device manages its settings.
- **Frink's own tools, such as the in-app browser, are checked by Frink itself**, with the same rules and cards as in any other chat.
- **Auto and Frink's hooks don't apply to Copilot chats yet.**

## Cursor

Cursor chats (macOS and Linux) use the same cards and the same rules as any other chat.

- **Cursor asks Frink before every command and file change**, and before it reads anything outside the chat's folder. Your rules decide; when none does, you get a card. A denial blocks that one action and Cursor carries on.
- **Reading and searching files in the chat's folder doesn't ask.** In a general chat that folder is your home folder. In a general chat, a search of your whole home folder is refused, because it holds your Cursor sign-in; search a folder inside it instead. Opening a `.env` or `.env.something` file is refused by Frink's built-in deny list, with no card (`.env.example` opens freely). Opening another file whose name ends in `.env`, such as `prod.env`, asks first. A link with an ordinary name that points at a `.env` file isn't caught. A search whose file filter can match a `.env` file, such as `*.env` or `.env*`, asks first too, but a filter where one `*` covers the whole of `.env`, such as `*.local` (which can match `.env.local`), isn't caught. Listing file names doesn't ask. A search with no filter, or with one that only leaves files out such as `!node_modules`, doesn't ask, so it can still show lines from a `.env` file.
- **Reading files in a [linked project](#linked-projects) doesn't ask either**, with the same `.env` checks as in the chat's folder.
- **Some of Cursor's own bookkeeping doesn't ask**: files it keeps for the chat in Frink's own Cursor folder, such as an image you paste, and its to-do list. None of these change your files.
- **Cursor only searches for text inside the chat's folder.** A text search of a folder outside it, a linked project included, is refused. When a text search would follow a link that leads outside the folder, Frink asks about each place the link leads, and refuses the search if it can't work that out in time.
- **Cursor's file and search tools never read or change Cursor's own settings folder or your Cursor sign-in.** A command that touches them asks like any other command. A path Cursor would rewrite before opening it, such as one starting with `~` or `file:`, is refused too.
- **A tool or option Frink can't check is refused**, so it never runs without asking. Web fetch, web search and helper agents aren't offered to Cursor at all for now.
- **If Cursor ever finishes an action without asking, or doesn't load Frink's check, Frink stops the chat.**
- **Your own Cursor hooks, MCP servers, rules and skills, and the project's `AGENTS.md` and `.cursor/rules`, don't apply inside Frink, for safety.**
- **Frink's own tools, such as the in-app browser, aren't offered to Cursor yet.**
- **Auto and Frink's hooks don't apply to Cursor chats yet.**

## Agent tool limits

A custom agent's `.md` file can restrict which tools it may use:

```yaml
---
name: security-auditor
description: Reads code for security issues
tools: Read, Grep          # ONLY these (plus the agent-internal tools below)
disallowedTools: Edit      # or: everything EXCEPT these
---
```

On **Claude**, these limits are hard-enforced — twice. The runtime applies them when the agent is dispatched, and Frink's own gate independently checks every tool call the agent makes, denying anything off the list with a clear message. If both `tools` and `disallowedTools` are set, a disallowed entry wins.

Things to know:

- **Matching is by tool name** (`Bash`, `Edit`, `mcp__github__create_pr`), not by what the call does with its arguments. Your scoped rules above (`Edit(src/**)` etc.) still apply on top.
- **A whole MCP server can be named at once**: `mcp__github__*` or just `mcp__github` covers every tool from the `github` server, in either list — the same way Claude itself reads them. A bare `mcp__*` does not mean "every MCP tool".
- **Agent-internal tools always pass**: `TodoWrite`, `ExitPlanMode`, `Task`, `Agent` and `SubagentHandback` keep working even when not listed — they're how the agent tracks work, exits plan mode, dispatches sub-agents, and hands its final report back. Blocking them just bricks the agent (same reason you can't `deny` them as rules).
- **New Claude built-ins pass, with a warning**: when a newer Claude release gives sub-agents an internal tool Frink doesn't know yet, Frink's gate lets it through (Claude's own runtime has already applied your limits) and logs a warning naming it, instead of silently breaking the agent. Tools Frink knows — `Write`, `Bash`, and any MCP tool you didn't list — are still denied, and so is anything you name in `disallowedTools`.

In the **Cursor editor** your limits don't apply. The editor reads the agent file in `~/.claude/agents` directly and has no per-tool veto, so a read-only agent can edit there. Only a **Copy across → Cursor** you start yourself marks an agent whose `tools` are all read-class as `readonly` in the editor's own folder. The full limit applies again whenever the agent runs in a tool that can enforce it.

On **Codex** there is no per-tool allowlist either, and Frink never hands Codex a limit it can't hold. An agent whose `tools` are all read-class is delivered as a Codex role locked to the `read-only` sandbox (any `disallowedTools` it adds must be file-editing tools — `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `Delete` — which that sandbox already blocks). An agent with any other limit — a `tools` list that includes a write-class tool, `disallowedTools` on its own, or a disallowed tool the sandbox can't stop, such as `Bash`, a read tool or an MCP tool — is **not delivered to Codex at all**, rather than delivered unrestricted; it stays available on Claude. If a custom agent is missing in Codex, check whether it has tool limits Codex can't enforce. Codex chats in Frink run without helper agents for now, so these roles only reach Codex outside Frink. If managed Codex settings switch helper agents back on, Frink refuses to start the chat.

> Note: `disallowedTools` was previously accepted in agent files but not passed through to the runtime — it is now enforced. If an agent suddenly loses a tool, check its frontmatter.

## Inspecting + cleaning up

- Each rule is shown as a row in Settings → Permissions under its scope card. Click the X on the right to delete.
- If you added a rule that doesn't work (typo, wrong case, unsupported pattern), it'll sit in Settings doing nothing. Delete it and re-add with the right shape — the validator will help.
- Existing absolute-path rules from before the tool-wide grants feature still match (the matcher accepts both forms), but tool-wide is the cleaner shape.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Agent prompts on a file you've already allowed | Your rule was `Read(src/x.ts)`; agent asked for `Read(src/y.ts)`. Use a glob (`Read(src/**)`) or a tool-wide grant (`Read`). |
| "Allow {tool} for {project}" button disabled | File is outside the current project. Use Allow once, or open the file's owning project's chat. To let the agent read that project without asking, link it to the chat. |
| Rule shows in Settings but never fires | Tool name wrong (typo or case). Delete + re-add — validator will catch it now. |
| Paste-file Read prompts every time | The paste was written under a different chat ID than the active chat. Restart the chat. |
| Want to grant something machine-wide | Add via Settings → User card. Note: rules at user scope apply across **every** project on the machine. |
