# Your setup follows you across tools

Frink lets you move between coding tools — Claude, Codex, Cursor and more — without rebuilding your setup each time. Configure your servers, skills, and agents once, and they come with you when you change tools.

## The short version

- Set up your MCP servers, skills, commands, and custom agents once. Switch tools — they come with you.
- Frink keeps your setup in one place and hands each tool whatever it can use.
- Tool-native plugins come in a different format on each tool, so one stays on the tool you set it up in — but the skills and servers it bundles still follow you. (Frink's own **Plugins** are a separate thing, and they follow you like everything else.)
- Some tools enforce an agent's limits more strictly than others — limits apply in full on tools that can enforce them, and relax to the closest equivalent elsewhere.
- Your direct API tokens stay encrypted on your machine; OAuth connections (Slack, Gmail, GitHub, …) are authorized through a secure broker. Either way, Frink never _silently_ touches the files committed to your repo — the one exception is a skill you explicitly **Copy across** into a project, and it warns you first.

## Switching tools

A new chat uses its project's account (set in **Settings → AI providers**) or your default, Claude, Codex, OpenCode, GitHub Copilot or Cursor, and changing either only affects chats you start afterwards. To use a different signed-in login for just one new chat, pick it from the account menu at the top of the new-chat screen; that never changes either default.

You can also move an open chat to another login or tool from the account menu in its header (or the **Account** section of the phone's composer). Only that chat moves:

- **Another login of the same tool**, say from your Claude plan to a Claude API key when the plan's usage runs out, picks up exactly where the chat was. That login can't use the old one's prompt cache, so its first reply reads the whole conversation again.
- **Another tool** asks first. The new tool can't open the old one's session, so it starts fresh from the chat's recent messages and its plan; it doesn't see the old tool's thinking or full tool results, and the conversation is shared with the new tool. A tab in Plan or Debug mode goes back to Agent mode if the new tool lacks that mode.
- **When a chat hits its usage limit**, it waits for the reset and carries on by itself (see [AI accounts](ai-accounts.md#when-a-chat-hits-its-limit)), and the buttons beside it move it in one click instead: **Retry with** another login of the same tool, or **Continue with…** another tool.

A chat can't move while it's still replying or waiting on background work, and a chat inside a running Flow can only move to another login of the same tool. A Flow step that stopped earlier in a chat that has since moved to another tool restarts that step instead of continuing it. When you move to another tool, Frink sets it up with your config and tells you what came across and what changes. Your setup also reaches editors such as the Cursor editor: Frink imports their config, including your Cursor skills and custom agents. The Cursor editor reads the skills Frink keeps in `~/.agents/skills` and `~/.claude/skills`, and the custom agents in `~/.claude/agents`, itself, so Frink adds no copies to the editor's own `~/.cursor` folders on its own (a **Copy across → Cursor only** you start yourself still writes to `~/.cursor/skills` or `~/.cursor/agents`) and removes the unedited copies it put there before, as long as the same skill is still in `~/.agents/skills` or `~/.claude/skills` (an agent's tool limits don't carry over to the editor). One trade-off: `~/.cursor/skills` is the only folder Cursor syncs to its cloud agents, so to use a skill there, **Copy across** it to Cursor yourself.

## What follows you

| Setup                  | Follows you?                                                           |
| ---------------------- | ---------------------------------------------------------------------- |
| MCP servers            | Yes on Claude and Codex; not yet on OpenCode, GitHub Copilot or Cursor |
| Frink's own tools      | Yes, except on Cursor and in Codex general chats — the in-app browser, project search, Flow building |
| Skills                 | Yes                                                                    |
| Commands               | Yes                                                                    |
| Custom agents          | Yes on Claude; Codex chats run without helper agents for now           |
| Connected integrations | Yes (delivered as MCP)                                                 |
| Tool limits            | Yes — enforced where the tool can, relaxed to read-only on Codex; not in the Cursor editor |
| Hooks                  | Yes, from Claude to Codex — the ones Codex can run                     |
| Tool-native plugins    | Stays per-tool                                                         |
| Auto Mode rules        | Stays per-tool — Claude and Codex each follow their own                |

When you switch which tool runs your work, Frink brings your **MCP servers**, **skills**, **commands**, and **custom agents** along, so the new tool is set up exactly like the old one. You don't re-add anything.

For Codex, MCPs configured in Frink are supplied to each chat without copying credentials into Codex's own store. Existing Codex-only OAuth MCPs are not imported automatically yet; add them in **Settings → Plugins → MCP servers** once if you want Frink to own and deliver them across providers.

One small thing about **your own skills**: they follow you as real files, but the first time the new tool's agent _reads_ one it asks permission — they're yours, not first-party, so they go through your normal approval (allow once and you're set). Skills Frink ships don't prompt. More in [Permissions](permissions.md).

In **Settings → Skills & agents** (the **Skills** and **Agents** tabs), each skill or agent shows as **one row** (duplicate listings across tools collapse into a single entry). A row that **every tool you use can read** needs nothing from you, so it carries no badge. One that a tool here can't read yet shows an amber **Only in _tool_** (or **Not shared** when none of your tools can read it), with **Copy across…** in its menu, so you can see at a glance what still needs to come across. Open a row to see which tools can read it and to open each copy. Frink's own built-in assets (like the `frink-flows` skill) show a read-only **Built-in** badge — Frink manages them and restores them when it restarts.

### Copy a skill or agent across

When a skill or custom agent lives in only one tool — say a Cursor-only one that Claude can't read — you can copy it the rest of the way:

- **At chat open**, if the tool you're starting can't read a **skill** in that project, Frink offers a one-tap **"make them follow you?"** prompt naming the skill(s). Not interested? Dismiss it — Frink won't nag every launch, and **"Don't ask again"** stops it for that skill for good (a brand-new skill still prompts).
- **Any time**, from the skill's or agent's row in **Settings → Skills & agents**, use **Copy across…**.

You choose two things: **where** (Global, so it follows you on this machine everywhere, or a specific project) and **how far** (**Portable** — readable by all your tools — or just the one tool). It's always a **copy** — the original stays where it is, and a hand-edited copy is never overwritten. Copying into a project may add files to that project's repo (if its `.claude`/`.cursor` isn't gitignored); Frink tells you when that happens.

This explicit copy covers **skills and agents today** — commands use the same flow soon. (A **Portable** agent copy goes to `.claude/agents` only, which Claude and Cursor both read, so it keeps every field. Choosing **Cursor only** writes to `.cursor/agents` instead and drops a few Claude-only fields like the model and tool list, which fall back to Cursor's defaults. Cursor's cloud agents read only a project's `.cursor/agents`, which a Portable copy doesn't write, so to use an agent there, put a copy in that project's `.cursor/agents` yourself.) The one skills-only bit is the _at-chat-open_ prompt above; the row-level **Copy across…** works for both. Everything else still _auto-follows_ you when you switch tools, into machine-local config — that part already covers MCP servers, skills, commands, and agents, and never touches your repo.

**Plugins are the one exception — and only their packaging.** Every tool has its own plugin format, so a plugin you set up in one tool can't be dropped into another. The _package_ stays where you set it up; the useful parts inside it — its skills, servers, and commands — still follow you everywhere, as usual.

Frink's own plugins (the ones you connect from **Settings → Plugins**, like Slack or Shortcut) are plugins like any other — Frink just ships them itself and takes care of the account sign-in and the triggers for you. That's why your connected account and its triggers come with you whichever tool you switch to. How much of the rest each tool can use varies, and every plugin's page says so under **Works in**.

## How strict your rules stay

Say you built an agent called **Security Auditor** and told it _"only allowed to read files, never edit."_

- On tools that can enforce that precisely, the limit carries over exactly.
- On tools that only offer a coarser "read-only or not" switch, the fine-grained limit relaxes to the closest thing that tool understands.
- The Cursor editor reads your agent file directly and applies none of its limits.

Frink tells you what changed when you switch tools. The agent itself (its name and instructions) always comes with you. Tool-specific settings — which model it runs on, and how tightly its rules are policed — translate to the closest thing the new tool offers: model names differ between tools, so on a new tool the agent starts on that tool's default model until you pick one.

**Hooks** (like _"block dangerous commands"_) you set up for Claude in your own settings, or in a project's `.claude/settings.local.json`, also run in Codex chats. Frink keeps its own copy in `~/.frink/hooks` and picks up any change you make to those files. Codex runs only command hooks, and only on the events it shares with Claude, so a hook for a Claude-only event (such as a notification) stays with Claude. A hook written for Claude's tool names may not act on Codex's (Codex calls file edits `apply_patch`). Hooks committed in a project stay with the project and are not copied.

**OpenCode** chats don't take your setup yet. Your MCP servers, commands, custom agents and hooks don't reach them (Frink's own tools, such as the [in-app browser](browser.md), do), and Frink ignores your own OpenCode config files while it runs OpenCode, for safety. OpenCode still reads your instructions files (`AGENTS.md`, `CLAUDE.md`) and the skills in `~/.claude/skills`.

**GitHub Copilot** chats don't take your setup yet either. Your MCP servers, commands, custom agents, skills and hooks don't reach them (Frink's own tools, such as the in-app browser, do), and your own Copilot hooks, MCP servers and saved approvals don't apply inside Frink, for safety. Copilot in your terminal keeps all of them.

**Cursor** chats don't take your setup yet either. MCP servers, commands, custom agents, skills, hooks and instructions files don't reach them, and your own Cursor hooks, MCP servers, rules and skills, and the project's `AGENTS.md` and `.cursor/rules`, don't apply inside Frink, for safety. The Cursor editor keeps all of them.

And if a tool can't take a piece of your setup at all, Frink doesn't force it — that piece stays where you set it up, and works again the moment you switch back.

## Your chats and terminal sessions can message each other

Claude Code sessions can send each other short messages, so one agent can hand a finding to another without you copy-pasting between them. Frink's Claude chats take part: a chat can message your terminal Claude sessions and your other chats, and they can message it.

- **Find a chat by its title.** Each Claude chat appears to your other sessions under the chat's title, so you can say "tell the payments chat the migration finished" in your terminal. A chat you rename shows its new title the next time its Claude session starts.
- **A message starts a reply.** When a message reaches a chat that isn't busy, the chat answers it as a new reply, headed **Message from @sender** with what they sent. If the chat is still finishing a reply, the message waits until it's done.
- **Only chats with a running Claude session can be reached.** A chat keeps its session for about 10 minutes after its last reply. Send it a message from Frink first to wake it.
- **You decide what gets through.** Set **Messages from your other sessions** in Claude Code's `/config` (the `crossSessionInbound` setting in `~/.claude/settings.json`); Frink's chats follow the same choice. A message can never approve anything for you: see [Permissions](permissions.md#messages-from-your-other-sessions).

This works for Claude chats today; Codex and other tools can't send or receive these messages yet.

## What stays on your machine

- **Credentials** — Direct API-token integrations (and your tool logins) are encrypted on your device and never leave it — not to the cloud, not to another machine. OAuth integrations (Slack, Gmail, GitHub, …) are authorized through a secure broker that holds their tokens server-side; those tokens are never written to your repo or synced to your other machines.
- **Your repo** — Frink writes setup to your machine's own config, and never _silently_ edits the `.claude/`, `.cursor/`, or similar files committed to your project, so your teammates aren't affected by your personal setup. The one time it writes there is when _you_ explicitly **Copy across** a skill into a project — a deliberate choice it surfaces (and warns about if the files would land in your repo).

## FAQ

**Q: I switched tools and my MCP servers were just there — did I miss a step?**
No. Frink moved them for you when you switched. Nothing to set up again.

**Q: My agent could edit files on one tool but not another. Why?**
That tool enforces the agent's limits differently — the agent is the same, only the strictness changed. Frink tells you what shifts the moment you switch; see "How strict your rules stay" above.

**Q: Will switching tools change my committed `.cursor` or `.claude` files?**
No. Switching tools writes only machine-local config — your repo is untouched. The single exception is when _you_ choose **Copy across → a project**: that deliberately copies the skill into that project (Frink warns you when those files would become part of its repo).

**Q: I uninstalled Frink — is my setup gone?**
Your original tool configs are intact and your tokens stay in your operating system's keychain. Frink's own copy goes away, but you keep working.

**Q: Why don't plugins follow me when everything else does?**
Because every tool packages plugins its own way, there's no shared format a plugin could travel in. Its useful contents (skills, servers, commands) still follow you everywhere; only the package stays put. Frink's own plugins are no different as plugins — Frink just ships them and handles the account and triggers for you, so those two parts stay yours in every tool. The plugin's **Works in** grid says what else each tool gets.

**Q: Does Claude remember what I taught it in another chat?**
Yes, per project, exactly as in Claude Code. Every chat in a project — including its worktrees — reads and writes the same auto-memory folder Claude Code uses in your terminal (`~/.claude/projects/…/memory`), so a lesson saved once applies everywhere. Codex keeps its own, separate memory if you've turned it on: Codex chats in Frink read it but don't add to it.
