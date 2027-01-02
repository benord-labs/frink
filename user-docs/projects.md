# Projects & general chat

Every chat in Frink either has a **project** (a folder the agent can read and write) or it doesn't (a **general chat**). You choose this with the picker right under the message box — the one that reads **Open project ▾** on a fresh chat.

The whole choice comes down to one question: **where do the files live?**

## Your options

Open the picker and you'll see **General chat** at the top, then your projects under **Recent**, then **Add project** at the bottom. **Add project** opens three ways to add one: **Start from scratch**, **Open a folder** and **Clone from GitHub**.

### 💬 General chat — no files

No project, no folder. The agent can answer questions, explain things, and help you think. This is the default: if you just type and send without touching the picker, you get a general chat.

Pick **General chat** explicitly if you want the picker to say so.

**What the agent can run here.** A general chat works from your home folder and is governed by the same permission rules as any project chat. For **commands**, Frink asks the first time and **Allow on this machine** saves the approval machine-wide, never asking for that command again. File **writes and edits** ask each time on Claude and Codex, with no save option yet in a general chat (a rule added in Settings can cover them). File **reads** prompt on Claude. Codex reads files by running commands, so a read there asks like any other command. Frink also keeps a built-in deny list for credential paths (`~/.ssh`, `~/.aws`, `.env` files) on the surfaces it gates — it is a static check, not a sandbox, so some paths around it exist (search tools, Codex reads, commands whose targets Frink can't resolve). [Permissions](./permissions.md#whats-always-blocked-system-deny-list) states the exact coverage; OS-level sandboxing to close these structurally is the planned follow-up.

**Auto works here too.** [Auto permission mode](./permissions.md#auto-permission-mode) is available in a general chat on Claude and Codex, exactly as it is in a project chat. Worth knowing before you switch it on: Auto lets the agent change files inside the folder the chat works in without asking, and a general chat's folder is your **whole home folder** — including other projects on disk. The credential deny list above still applies. If you want that freedom scoped to one repo, open it as a project instead.

### ✨ Start from scratch — Frink picks the location

Frink creates a fresh, empty folder for you and the agent builds into it. You don't choose or even see a path — Frink auto-generates a location and tracks the project for you. Best for "I just want to build a thing" with no setup.

> Where does it actually go? Frink stores these under `~/.frink/builds/<name>` on your computer. You normally never need to know that — the project shows up in your sidebar and the **Open result** button (where available) opens what you built.

These projects are **plain folders with no Git** — nothing to install, nothing to configure. If you later want version history, you can add Git yourself; Frink doesn't require it.

### 📂 Open a folder — you pick the location

Opens a folder picker so **you** decide where the project lives. The folder can be **empty** (a new project at a location you control) or **already contain code** (your existing work — Frink just starts working in it). This is the path developers use to open an existing codebase.

### ⭳ Clone from GitHub

Paste a repo (`owner/repo` or a full GitHub URL) and Frink clones it to your computer and opens it as a project.

### Pick one of your projects

Anything you've created or opened before is listed under **Recent**, most recently used first, with how long ago you last worked in it. Pick one to start a fresh chat scoped to that project.

## Start from scratch vs. open a folder — what's the difference?

Both give you a project; they differ only in **where the folder lives and whether it already has code**:

| You pick | Frink does | Use when |
|----------|-----------|----------|
| **Start from scratch** | makes an empty folder and picks the location for you | you just want to build, don't care where |
| **Open a folder** | opens the folder you pick (empty *or* with existing code) | you want to choose the location, or open code you already have |

## Switching it for a chat

The picker only sets the context for the chat you're about to start. Open a new chat and it resets to **Open project** (general chat on send) — your previous projects are always one click away in the list.

## Linked projects

A chat has one main project. The chat's working folder, branch, worktree and `CLAUDE.md` come from it. You can also link your other projects to the chat with **Link project** in its file tree or under the message box; see [Link another project](./files.md#link-another-project). Claude, OpenCode and Copilot can read and search a linked project without asking, and Cursor can read it. Codex reads files by running commands, which are checked as usual. With each message you send, Frink tells the agent which projects are linked. Changes there are handled like any change outside the chat's folder. [Permissions](./permissions.md#linked-projects) has the details for each provider.

- A linked project is its registered folder, on whatever branch is checked out there. Its row in the file tree shows that branch.
- Under the message box, linked projects show as chips next to the chat's project name. Use the **×** on a chip to unlink that project, or **Link project** (just a plus when the row is narrow) to link another. Up to two show as chips, and the rest sit behind a count such as **+1 linked**, which lists them with their own **×**. When the row is narrow, fewer chips show and more sit behind the count. A warning sign on a chip or on the count means a project's folder can't be found.
- Typing **@** in the message box finds files in the chat's project and in its linked projects, grouped under each project's name: the chat's project first, then each linked project, marked **linked**. A file you pick from a linked project goes into your message with its full path, so the agent looks for it in that project and not in the chat's folder.
- **@** finds your other chats too, in every chat and in the bot's. The last ones you used are listed under the other choices, and typing part of a name finds older ones. The chat goes into your message as a link: press it later to open that chat. The agent is told which chat you mean, not what was said in it.
- General chats and chats in a virtual folder can't link projects.
- Moving a chat into one of its linked projects makes that project its main project.
- **Fork chat** keeps the chat's links on the copy.

## Group a project's chats

Hover a project in the sidebar, open its **…** menu and choose **New folder**, for example **Working on**. General Chats has it too. A folder only groups chats: each chat keeps its project, its worktree and its place in time, and nothing changes on your disk.

- **Put a chat in:** drag it onto the folder, or open the chat's **…** menu and choose **Move to folder**. Several selected chats drag together.
- **Take a chat out:** drag it back onto the project, or choose **Remove from folder** in the same menu.
- **Rename or remove a folder:** use the folder's own **…** menu. Removing one never deletes a chat: its chats go back to the project's list, and the message that appears has an **Undo**.
- A folder belongs to one project. Moving a chat to another project takes it out of its folder.
- Chats that a Flow's batch or run groups together stay in that group, so they have no **Move to folder**.
- The iPhone app does not show folders yet.
