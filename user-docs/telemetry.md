# What Frink sends

Your chats, code, Flows and settings stay on your computer. Official builds of Frink report two things to its maintainers: anonymous usage counts and crash reports. This page lists all of it.

A build you make yourself from source contains no keys, so it sends none of this. `bun run dev` never sends anything either.

## Usage counts

These go to PostHog and answer questions like "how many installs opened Frink this week".

| Event | When | What it carries |
| --- | --- | --- |
| `desktop_opened` | Frink starts, you reopen its window, or you come back to it after hours away | How it was opened: `launch` (Frink started), `window_reopened` (you clicked Frink in the Dock after closing its window) or `returned_after_idle` (you came back after 4 hours or more without Frink in front). A start also says whether this is the install's first launch |
| `first_launch` | The first launch only | Nothing extra |
| `account_connected` | You connect or reconnect an AI account | Which agent it is (such as Claude Code or Codex), how it connects (the agent's own sign-in, an API key or a token), and whether it was a reconnect |
| `account_connect_failed` | Frink can't connect an AI account, or you leave the connect page or the sign-in without finishing | Which agent it is, and one of these reasons: not installed, not signed in, access denied, couldn't read the sign-in or start the agent bundled inside Frink, cancelled, or unknown. Each agent sends each reason at most once per launch |
| `project_opened` | You add or open a project | The project's local id, and whether it has a git remote (yes or no) |
| `workspace_created` | A chat is created in a project | The chat's and project's local ids, and whether it uses a worktree |
| `workspace_archived`, `workspace_deleted` | You archive or delete a chat, or Frink deletes a temporary chat | The chat's local id |
| `message_sent` | You send a message, including the one that starts a chat | The sub-chat's local id, the message's length in characters, the chat mode, and whether the message started the chat |
| `reply_finished` | Your AI finishes a reply in a chat. A reply you stop, one that fails, and one inside a Flow run are not counted | The sub-chat's local id |
| `pr_created` | A chat's reply links a new GitHub pull request | The chat's local id and the pull request number |
| `flow_created` | You first save a new Flow, an agent saves one for you, or you copy or import one | The Flow's local id, how it starts (manual, schedule, webhook, post-task, or none yet), and whether you, an agent, a copy or an import made it |
| `flow_run_completed` | A Flow run, or a whole batch, finishes | The Flow's local id, how it ended (completed, failed or cancelled), how many steps the Flow has, and how many runs the batch held (1 for a single run) |

A return after hours away is counted at most once every 4 hours. Reopening the window from the Dock only happens on a Mac: on Windows and Linux, closing the last window quits Frink, so opening it again counts as a start.

A batch counts as one `flow_run_completed`, not one per item; a cancelled batch is reported as failed. Running the same run again (Rerun, Carry on or Retry) is counted once while Frink stays open. Runs that end while Frink is starting up, before your preference has loaded, are not counted, so Flow numbers are a minimum.

Every event also carries the Frink version, your operating system and chip architecture, and the Electron and Node versions inside the app.

**What identifies you:** a random install ID. Frink generates it the first time it sends an event and keeps it in its app data folder. It is not built from your computer, your name, your email or your AI account, so it tells one install apart from another and nothing more. The local ids above are ids Frink made up for its own database, built from the time the item was created and a few random characters.

**What is never sent:** prompts, messages, replies, code, file names or paths, repository names or URLs, branch names, or error messages. About your AI accounts, Frink sends only which agent you connect, how it connects and why a connect failed, as listed above: never your email, account name, token or key.

Your IP address reaches PostHog as it does any server you connect to. Frink sends events with location lookup turned off.

### Turning usage counts off

Open **Settings → Preferences → Privacy** and switch off **Share Usage Analytics**. From that moment Frink records no usage events, and it sends none at launch while the switch is off. If the switch was off before Frink ever sent an event, no install ID is created.

## Crash reports

When Frink itself hits an error or crashes, an official build sends a report to Sentry: the error and its stack trace, the Frink version, details of your system such as its operating system and memory, and a short trail of what the app was doing (screen changes, clicks and internal calls, with values reduced to their type).

Before a report leaves your computer, Frink:

- replaces your home folder name in error messages and file paths,
- blanks anything in them shaped like a token or API key,
- cuts web addresses in them down to their kind, such as `https`,
- drops the whole report if the error came from code that handles prompts, file contents, terminal output or credentials.

When the app's native code crashes, the report says which process crashed, why, and where in the program. The crash dump stays out of it, because it holds pieces of that process's memory. If a page in Frink's browser crashes, its address is left out too.

The **Share Usage Analytics** switch does not turn crash reports off.

## Everything else

Connections you set up yourself, such as your AI provider, plugins, webhooks and the phone app, are covered in their own guides. Official builds also ask Frink's download server whether a newer version exists.
