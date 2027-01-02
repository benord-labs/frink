# Getting started

This page takes you from a fresh install to your first chat. It takes a couple of minutes.

## What Frink is

Frink runs AI coding agents (Claude Code, Codex CLI, OpenCode, GitHub Copilot or Cursor) on your machine, against your real folders. You can chat with one, run a few at once, or wire them into automated Flows. It's the same agent you'd run in a terminal, with a UI around it.

## First launch

The first time you open Frink you get a short "Welcome to Frink" screen. Click **Get started**, or press **Enter**, to dismiss it. You only see it once.

After that you land in the app with no AI account connected. Connecting one is the first thing to do.

## 1. Connect an AI account

Frink has no model of its own. It runs your Claude, Codex, OpenCode, GitHub Copilot or Cursor, so you connect an account before you can chat.

Claude, Codex and Cursor need nothing installed: you sign in from Frink. For GitHub Copilot you'll need the `copilot` CLI installed and logged in first. OpenCode only needs to be installed.

- **Claude (recommended).** On the empty state, click **Connect** next to Claude. If you're not signed in to Claude on this computer yet, click **Sign in with Claude**, finish in your browser, and Frink connects by itself. Frink hands that login to the agents it runs — there's no token to store, and the `claude` CLI keeps it fresh itself, so a token rotation can't knock out a running agent. On macOS you'll be asked for keychain access once, while connecting. Click **Always Allow**. Or click **Add it in Settings**, under the list, to paste an Anthropic key (`sk-ant-api…`) instead.
- **Codex.** On the empty state, click **Connect** next to OpenAI (or add a Codex account in Settings). If you're not signed in to ChatGPT on this computer yet, click **Sign in with ChatGPT**, finish in your browser, and Frink connects by itself. Frink reads that login at chat-time and stores no token.
- **OpenCode (macOS and Linux).** Install it with `npm install -g opencode-ai@1.19`, then go to Settings → AI providers → **Add an account** → **Connect OpenCode**. It works with OpenCode's free models; run `opencode auth login` first to add your own AI provider. Frink stores no credential. Some chat features aren't in OpenCode chats yet: see [AI accounts](./ai-accounts.md#opencode-macos-and-linux).
- **GitHub Copilot (macOS and Linux).** Install it with `npm install -g @github/copilot`, run `copilot login`, then go to Settings → AI providers → **Add an account** → **Connect GitHub Copilot**. The free plan works. Frink stores no credential. Some chat features aren't in Copilot chats yet: see [AI accounts](./ai-accounts.md#github-copilot-macos-and-linux).
- **Cursor (macOS and Linux).** Go to Settings → AI providers → **Add an account** → **Connect Cursor**, click **Sign in to Cursor** if asked and finish in your browser. Cursor needs a paid Cursor plan. Frink stores no Cursor key. Some chat features aren't in Cursor chats yet: see [AI accounts](./ai-accounts.md#cursor-macos-and-linux).
- **Windows.** Claude's terminal login is macOS and Linux only. On Windows, connect Claude with an Anthropic API key.

For more on accounts (multiple logins, what gets stored, using more than one machine), see [AI accounts](./ai-accounts.md).

## 2. Start your first chat

Once an account is connected, open a new chat, type, and send.

The picker under the message box decides where files live:

- **General chat.** No folder. The agent works from your home folder under the same permission rules as any project chat — it asks before running commands or touching files, unless you turn [Auto](./permissions.md#auto-permission-mode) on. This is the default.
- **A project.** Point Frink at a folder, or let it pick one, and the agent can read and write files there.

[Projects & general chat](./projects.md) covers the difference.

### While the agent works

- **Steps fold into one line each.** Between the agent's messages, each stretch of work (reading files, searching, running commands) shows as one line saying what the agent is doing, in its own words when it gives them, such as "Checking the date tests". The line still in progress shimmers. Click a line to see every step in it.
- **A timer runs under the reply.** It reads "Working for 12s", "Waiting for you" while the agent has a question for you, or "Compacting…" while the conversation is being shortened. If Claude or Codex turns a request away and tries again, the line says why and counts the tries, such as "Working for 43s · Claude is limiting this login, trying again (3 of 10)". If the count keeps climbing, stop the chat and switch it to another login, or wait and try again later.
- **A finished reply folds its steps away.** They sit behind one "Worked for 2m 5s" line above the answer; click it to open them.
- **Some things always stay visible:** questions, plans, images, Flow changes and runs, HTML previews, and subagents that are still running.
- **Pictures from the web wait for a click:** an image from a website, or a diagram that could load one, shows as a line of text until you click it. Loading it tells that website, so nothing is sent until you choose.

## Go to anything

Press **Cmd+K** (**Ctrl+K** on Windows and Linux) from anywhere in Frink. If a dialog, a menu or a full-screen picture is open, close it first. One box opens with what needs you, then your last few chats. Type a few letters to find a chat, a project, one of your apps, a page or a setting, and press **Enter** to go there. Type the name of [your bot](bot.md), or just "bot", to open its chat. **Esc** closes the box and puts the cursor back where it was.

- It looks at names, not inside messages.
- If nothing matches, **Start a chat with this** opens a new chat with your words typed in. Nothing is sent until you send it.
- It does a few things too: try "new chat", "split view", "new folder" or "add app".
- In the terminal on a Mac, **Cmd+K** still clears the screen. On Windows and Linux the terminal keeps **Ctrl+K** too.

You can change the shortcut in **Settings → Shortcuts**.

## Find your way back in a long chat

The small marks beside a chat stand for your own messages; the long one is where you are reading. Point at them for a list of everything you asked in that chat, and click one to go there. In a narrow pane, scroll up and use the list button above the message box.

With the keyboard, **Cmd+Option+Up** and **Cmd+Option+Down** (**Ctrl+Alt** with the same arrows on Windows and Linux) go to your previous and next message.

## Make the sidebar shorter

Right-click **Flows**, **Work Queue** or **Plugins** and choose **Hide from sidebar**. Nothing stops or is deleted, and **Cmd+K** still finds them. Hiding **Flows** also hides the chats that Flows start. A hidden **Work Queue** comes back by itself while something in it has failed or needs you.

To bring a row back, go to **Settings → Preferences → Show in sidebar**. The small **+** beside **New Chat** holds **New Folder**, **Split view** and **Add app**. That **New Folder** is a place of its own beside your projects; to group chats inside a project, see [Group a project's chats](./projects.md#group-a-projects-chats).

## Talk instead of typing

Click the microphone beside the send button, or press **Cmd+Shift+S** (**Ctrl+Shift+S** on Windows and Linux), and talk. Your words appear in the message box as you speak, where the cursor is. Nothing is sent until you send it.

- **Stop** with the same button, the same keys or **Esc**. Sending also stops it, and waits for your last words first. After a minute of quiet it stops by itself. It also stops, and keeps your words, when you click into another text box or have something read aloud.
- **Undo** takes back one phrase at a time.
- The first time, Frink asks you to download it: about 1 GB, once. It is free, understands 25 European languages and runs on your computer, so what you say stays there and is never saved. **Settings → Voice** shows the download and can remove it.
- Words show up while you talk on a computer with a graphics chip Frink can use. On others they appear when you pause.

## Have a reply explained

Select words in a reply and click **Explain**, or click the question mark under a finished reply. A small panel says what they mean in plain English, and nothing is added to the chat. [Explain a reply](./explain.md) covers follow-ups and what is sent.

## Have a reply read aloud

Click the speaker button under a finished reply. Code, tables, and lines that are only a file path are skipped. A small player above the message box pauses, stops and changes the speed; leaving the chat stops it too.

The first time, Frink asks you to download its free voice. **Settings → Voice** has three choices:

- **Natural voice.** Free, after a one-time download of 225 to 260 MB. It runs on your computer, so the text stays there. Frink downloads it only when you click **Download**, and **Remove** deletes it. It includes eSpeak NG, which has its own license (GPLv3).
- **ElevenLabs.** Optional. Uses your own ElevenLabs account and key. The text you play is sent to ElevenLabs and uses your credits. The key is stored encrypted on your computer.
- **Your computer's voices.** Free and ready now, but robotic. On Linux, your system needs speech voices installed.

## Where to go next

Once you're chatting:

- [Projects & general chat](./projects.md): folders versus general chat, and how the picker works.
- [Files](./files.md): how the agent sees and edits your files.
- [The brief](./brief.md): see every chat that is waiting for you, and answer them from one small window.
- [The bot](./bot.md): one chat that gets things done for you, now or later, on websites and in your apps.
- [Changes](./changes.md): review what the agent changed, and ask it to commit or open a pull request.
- [The in-app browser](./browser.md): let the agent open, click through and screenshot your app beside the chat.
- [Task lifecycle](./task-lifecycle.md): what happens while an agent runs.
- [Permissions](./permissions.md): what the agent can do, and how to change it.
- [Flows](./flows.md): wire chats, triggers, and several agents into automations.
- [MCP servers](./mcp-servers.md): give your agents extra tools.
- [Worktree setup](./worktree-setup.md): run setup commands automatically when a chat's worktree is created.

## Seeing the welcome screen again

Frink shows the welcome screen once and then remembers. There's no setting to bring it back. It's a one-time hello.
