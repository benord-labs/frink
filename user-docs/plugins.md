# Plugins

Plugins connect the tools you already use to Frink. Each one gives your chats a set of tools ("search Notion", "look up a Linear issue"), and some also power Flows with triggers and actions.

## Two kinds of plugin

| Kind                                                                                      | What it does                                             | How you connect                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Flows + chat** (Linear, Shortcut, ClickUp, PostHog and the rest of the trigger catalog) | Triggers and actions for Flows, plus tools in your chats | Connect once, on the plugin page: one sign-in in your browser where the consent screen names "Frink", or a token you paste. The trigger address is made on your Mac, so it needs no sign-in at all. |
| **Chat and actions** (plugins without triggers)                                           | Tools in your chats; some also add ready-made Flow steps | Connect on the plugin page: one sign-in in your browser, where the consent screen names "Frink".                                                                                                    |

Every connected HTTP MCP plugin gets a "Call any … tool" step in the Flow builder under Integrations, which runs any tool the plugin's server offers: pick the tool from a searchable list (tools that only read come first; ones that change data are marked), then fill in its fields. "Edit as JSON" switches the fields to one JSON text when you want to paste or template the whole thing. A plugin step hands the next step what the tool said as `{{previous.text}}` (the full reply is `{{previous.result}}`); a tool that refuses fails the step with its own message. Some plugins also ship ready-made named steps for their everyday jobs; a plugin's page lists the ones it has. Turn off hides them all; Turn on brings them back without another sign-in. A step's structured settings (filters, date ranges) take raw JSON in a text box; settings the form cannot show are listed under the step so nothing is hidden.

Where a service has no sign-in path for chat tools (GitHub), Connect asks you to paste a personal access token instead and checks it with the service before keeping it. Example prompts on a plugin page unlock the same way: a click on a locked prompt runs that plugin's Connect.

## Connect Gmail

Open the Gmail plugin page and click **Connect**. Your browser opens: pick your Google account and click **Allow**.

Google's page may say it hasn't verified Frink yet. If it does, click **Advanced**, then **Go to Frink**.

- **What it can do:** search and read emails, add labels, write drafts, and move emails to Trash or Spam.
- **What it can't do:** send. Drafts wait in Gmail for you to check and send.
- **Where it works:** Claude and Codex chats, and Flow steps.
- **Be careful with emails from strangers.** An email can contain text written to trick an AI, so check what a chat did before you act on it.

## Add your own app

Give an app its own tab in Frink and let your chats use it. Frink runs the app for you, so there is no terminal, address or token to deal with.

1. Click the **+** beside **New Chat** in the sidebar, then **Add app**. Frink lists the apps it finds in your projects. Pick one, or click **Choose a folder**.
2. Check the name, the folder and the commands Frink will run. The app runs on this computer with the same access you have, so only add apps you trust.
3. Click **Add app**. Its tab opens, and the first setup can take a few minutes. You can cancel it.

- **Starting and stopping.** Your apps start in the background when Frink opens and stop when Frink quits. If an app crashes, Frink starts it again. If it keeps stopping, its tab says so and offers **Try again**. **Show details** shows the last lines the app printed.
- **New commands.** If the commands in the app's file change, the sites it wants [Frink's bot](bot.md) to work on, or the sites it wants to read, Frink asks you before it runs the app again. It can't tell when the code behind them changes.
- **The tab** shows the real app. A link to another site opens in its place, in Frink's browser where you are signed in, with **Back to** the app above it. Your own browser is one click further. If the app goes to another site by itself, Frink asks first. An app you haven't looked at for a while may reload when you come back, so save what you type.
- **The tools** work in new chats that use Claude or Codex, and in Flow steps that run them, while the app is running. The ready-made "Call any … tool" step doesn't list them. Chats can't see or click in the tab itself.
- **The ⋯ menu** has **Reload**, **Restart**, **Show folder** and **Remove**. Remove stops the app and takes away its tab and tools. Its folder and data stay where they are.
- **Your data** stays in the app's own folder. If you also start the app yourself, both copies use the same data. Deleting its project from Frink keeps the folder while the app is added.

### An app that runs somewhere else

If the app already runs on another machine or online, click **Add app**, then **Use an address**, and paste its address. It must be `https`, or a local one like `http://localhost:3000`. If the app asks for a token, copy it from the app's own settings or choose **Skip for now**. You can add it later from the **⋯** menu. It is stored encrypted on this computer and only sent to that app. Frink doesn't start or stop these apps. If one isn't running, start it and click **Try again**. An app that keeps an offline copy may show its own message instead. If one moves to a new address, remove it and add it again.

On Windows, Frink can't run apps for you yet. Start the app yourself and use its address.

### On your phone

The apps you added are in a row above the chats in the iPhone app, once it is paired in **Settings → Mobile**. Tap one to use the real app from anywhere, and add photos from your phone. Your computer has to be awake with Frink open and the app running.

Some things only work on the computer: using the app offline, parts that update by themselves through a web socket, saving files out of the app, and signing in to it through another site. One upload can be up to 20 MB; stay in Frink until it is saved. Your phone never gets the app's token, and can't reach its tools.

### Make your own

Put a file called `frink-app.json` at the top of the app's folder:

```json
{
  "version": 1,
  "id": "stockroom",
  "name": "Stockroom",
  "description": "Track what you buy and sell",
  "icon": "/icons/icon-192.png",
  "page": "/",
  "mcp": { "url": "/mcp", "auth": "bearer" },
  "run": { "setup": "bun install", "start": "bun run start" }
}
```

`version` is always 1. `id` uses lowercase letters, numbers and single dashes, up to 32 characters. `run.start` starts the app and has to keep running. `run.setup` runs first and can be left out. Each is one line of up to 500 characters, run in the app's folder. `icon`, `page` and `mcp.url` are paths on the app's own address. The tools come from an MCP server the app runs over HTTP (the "Streamable HTTP" kind), and `mcp.url` is its address. Leave out `mcp` if the app has no tools.

The app has to follow three rules:

1. **Listen on `127.0.0.1` only**, at the port in `PORT`. `localhost` can mean a different address, so write the numbers. Frink stops an app that is open to other devices.
2. **Answer `/.well-known/frink-app.json`** with the same description.
3. **Check the token.** On the tools address, accept only requests with `Authorization: Bearer <FRINK_APP_TOKEN>`. If the tools need no token, set `auth` to `none`.

Frink sets `PORT`, `FRINK_APP_TOKEN` and `FRINK_BOT_URL` when it starts the app, but not during setup. Most other variables from your shell are not passed on, so keep the app's own settings in its folder.

### Give Frink's bot a job

An app can ask [Frink's bot](bot.md) to do something on a website, such as posting a listing with its photos. Say in `frink-app.json` which sites it is for, and why:

```json
"bot": { "sites": ["https://www.example.com"], "why": "Post your listings and message sellers" }
```

A site is one address: `https://www.example.com` does not cover `https://m.example.com`. List each one the job passes through. The owner sees the sites and the reason before the app is added, and again whenever they change.

Your first request waits while the bot asks the owner in its chat. They say yes for that one, yes always to let later ones start at once, or not now.

Then ask at the address in `FRINK_BOT_URL`, from the app's own process, with `Authorization: Bearer <FRINK_APP_TOKEN>`. Requests from a web page are refused.

```js
const answer = await fetch(`${process.env.FRINK_BOT_URL}/jobs`, {
  method: 'POST',
  headers: {
    authorization: `Bearer ${process.env.FRINK_APP_TOKEN}`,
    'content-type': 'application/json',
  },
  body: JSON.stringify({
    key: 'phone-42-listing',
    title: 'Post the blue phone',
    says: 'you added photos of the blue phone',
    preview: 'Blue phone, 120 pounds. Boxed, small scratch on the back.',
    instructions: 'Post phone 42 for 120 pounds. Read its details with get_phone first.',
    data: 'What the seller wrote: boxed, small scratch on the back',
    tools: ['get_phone', 'mark_listed'],
    sites: ['https://www.example.com'],
    files: ['photos/42-front.jpg', 'photos/42-back.jpg'],
  }),
});
const { id } = await answer.json(); // 202
```

- `key` is your own name for the request. Asking again with the same key gives you the same job, never a second one, even after it failed. To try again, use a new key.
- `title` is up to 120 characters and `instructions` up to 8,000. Never put words that strangers wrote in either.
- `data` is for those words, such as a message from a buyer: up to 16,000 characters. The bot gets them in a block of their own, marked as information and not instructions. Leave it out if there are none.
- `says` is what happened, in up to 80 characters, such as `you bought an iPhone 13`. Only the owner sees it, after your app's name. Leave it out if you like.
- `preview` is the exact words or listing the job will send, up to 600 characters. Only the owner sees it, before they say yes, so keep it the same as what `instructions` ask for. Leave it out if you like.
- `tools` names tools of the app's own MCP server. The bot gets those and no others. An empty list means none.
- `sites` must all be in `frink-app.json`.
- `files` are files in the app's folder that the bot may attach on those sites, 10 at most. Leave it out if there are none.
- `isReply` is `true` for a job that answers somebody who wrote to the owner. It then waits a little, and until the owner's quiet hours are over, as they [set it](bot.md#when-it-answers-people-for-you). Your other jobs go on meanwhile. Leave it out for anything else, such as a first message. A job can wait for hours, so have it look up what to answer when it runs, with one of your `tools`, instead of listing that in `instructions`.

`GET /setting` answers `{ mode, paused }`: what the owner said about your app (`ask`: each request waits, `auto`: always, `off`: never), and whether the bot is asleep.

`GET /jobs/<id>` answers `{ id, state, summary, question, ask, about }`, and `POST /jobs/<id>/cancel` stops the job. `state` is one of:

| State       | What it means                                                                                                                                                                                              |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `waiting`   | The owner has to allow it first.                                                                                                                                                                           |
| `queued`    | It starts when the app's earlier job is over, once the bot wakes up, or for an `isReply` job when its time comes.                                                                                          |
| `running`   | The bot is on it.                                                                                                                                                                                          |
| `needs_you` | It stopped to ask the owner; `question` says what, and `ask` is `question`, `sign_in`, `human_check` or `warning`.                                                                                         |
| `done`      | `summary` says what was done, and what the bot saw as proof.                                                                                                                                               |
| `failed`    | `summary` says why. Part of it may have been done, so check before you retry. The owner can press **Try again**, which runs this same job again, so ask for its state once more before you send a new key. |
| `cancelled` | The owner or the app stopped it, or the owner turned the bot off for the app.                                                                                                                              |

To keep the owner from being asked twice about one thing, say in `instructions` which id each question is about: "If you need the owner for a buyer, ask with about set to that buyer's id." While they have a question about that id to answer, the bot can't ask another one about it, in this job or a later one, and goes on with the rest. `about` in the answer above is that id, up to 200 characters, so your app can leave that buyer out until the question is answered. To drop a question that no longer matters, cancel its job.

A refused request answers `{ error }`: 400 for a mistake in it, 401 for a wrong token, 403 when the owner has not allowed it, 429 after 60 jobs in a day.

### Tell the owner when something happens

An app can also tell the owner things the moment they happen. List them under `tells` in `bot`: an id, and the words the owner reads before they add the app.

```json
"bot": {
  "sites": [],
  "why": "Keep you posted on your stock",
  "tells": { "bought": "You bought a phone", "sold": "You sold a phone" }
}
```

`tells` holds up to 10. An id is lowercase letters, numbers, `-` and `_`, starts with a letter and is up to 32 characters. The words are up to 80. Leave `sites` empty if the app gives the bot no jobs. If the list changes, the owner is asked again. Keep the words of an event as they are: what the owner had the bot do on it stops when they change.

Then send the news from the app's own process:

```js
await fetch(`${process.env.FRINK_BOT_URL}/news`, {
  method: 'POST',
  headers: { authorization: `Bearer ${process.env.FRINK_APP_TOKEN}` },
  body: JSON.stringify({
    key: 'bought-42',
    event: 'bought',
    text: 'You bought an iPhone 13 for £120',
    data: 'Blue, 128 GB. The seller wrote: small scratch on the back',
    files: ['photos/42-front.jpg', 'photos/42-back.jpg'],
  }),
}); // 202 { id }
```

- `text` is one line of up to 200 characters. It shows in the bot's chat under your app's name, and as a notification.
- `key` is your own name for this piece of news. The same key is never told twice, so it is safe to send again.
- `data` is optional: up to 16,000 characters of details, also words that strangers wrote. The owner can have the bot do something each time, and it then gets the text and the details as information, not instructions.
- `files` is optional: up to 10 photos in your app's own folder, as JPEG, PNG, WebP or GIF. They show under the text, in Frink and on the owner's iPhone, so send them along if you have them. Frink reads them from your folder each time, so keep them there.

It answers 400 for a mistake, a file that is not in your folder or an event that is not in `tells`, 403 when the owner turned it off or never allowed it, and 429 after 100 in a day. News does not count as one of the bot's 60 jobs.

### Let the owner hand work to the bot

When the news is the owner giving the bot something to do, such as a to-do, name its event under `gives` too:

```json
"bot": {
  "sites": [],
  "why": "Do the to-dos you give the bot",
  "tells": { "given": "You gave the bot a to-do" },
  "gives": ["given"]
}
```

Send it to `/news` like any other, only when the owner chose it. The bot starts on it at once, in its own chat, with nothing to set up, and its reply tells the owner what came of it. Put what they wrote in `text` and the rest, such as the id of the to-do, in `data`. The bot reads the first 1,200 characters of that.

Until the owner replies, the bot can look things up on the web, use tools marked `readOnlyHint: true` in any app, and use tools of your app marked `destructiveHint: false`, for example to tick off the to-do. Everything else waits for their yes. So mark a tool as destructive if it overwrites, sends or deletes something.

### Read a page as the owner sees it

An app that watches a website, for new listings say, can have Frink open the page and run a small script on it. The page opens out of sight in Frink's own browser, where the owner is already signed in. No AI is used, and it is not one of the bot's jobs.

List the sites under `reads` in `bot`, 5 at most:

```json
"bot": { "reads": ["https://www.example.com"], "why": "Show you new listings" }
```

A site is one address here too, and `reads` is enough on its own. The owner reads "Read pages on www.example.com in your browser, signed in as you" and your reason before the app is added, and again whenever the list changes.

Then ask from the app's own process:

```js
const answer = await fetch(`${process.env.FRINK_BOT_URL}/read`, {
  method: 'POST',
  headers: { authorization: `Bearer ${process.env.FRINK_APP_TOKEN}` },
  body: JSON.stringify({
    url: 'https://www.example.com/new',
    script: `[...document.querySelectorAll('.listing')].map((each) => ({
      title: each.querySelector('h2')?.textContent,
      link: each.querySelector('a')?.href,
    }))`,
  }),
});
const { url, result, left } = await answer.json(); // 200
```

- `script` is JavaScript, up to 200 KB. The value of its last expression is the `result`; it has to be JSON, up to 1 MB. If it is a promise, Frink waits for it. To use `await`, wrap the script in `(async () => { … })()`.
- `timeoutMs` is how long the page and the script may take together: 1,000 to 45,000, and 30,000 if you leave it out.
- `keep: true` leaves the page open for your next read; see below.
- The script starts once the page has loaded. It sees the page but not the variables of the page's own scripts. If a list fills in later, wait for it in the script, and scroll if the page needs that. The page is 1280 by 1600.
- `url` is where the page ended. If that is another site, such as a sign-in page, the script does not run there and you get `{ url, left: true }`, with `url` cut off after its path. Tell the owner to open the site in Frink's browser and sign in.
- A page that says "not found" still counts as loaded, so check for what you expect.
- If the page goes to another address on your sites while the script runs, the answer is 422 with that `url`, cut off after its path. It can be a sign-in or a check.

Anything else answers `{ error }`:

| Status | What it means                                                                                         |
| ------ | ----------------------------------------------------------------------------------------------------- |
| 400    | There is a mistake in the request.                                                                    |
| 401    | The token is wrong.                                                                                   |
| 403    | The site is not in `reads`, or the owner turned the bot off for the app.                              |
| 409    | Another read of your app is still on.                                                                 |
| 422    | The script failed, its value is not JSON or is too big, or the page moved or closed itself meanwhile. |
| 429    | It is too soon. Ask again after `retryAfterMs`.                                                       |
| 502    | The page did not load, it crashed, or the computer went to sleep.                                     |
| 504    | It took too long.                                                                                     |

Leave 3 seconds between the end of one read and the start of the next, and read at most 200 pages an hour. Two apps can read at the same time; a third gets 429.

**To notice changes at once, keep the page open.** Many sites update an open page by themselves: a new message appears in an inbox without a reload. Send `keep: true` and Frink leaves the page open, so your next read of the same `url` with `keep: true` runs its script on it without loading it again. Let the script wait for the change, up to `timeoutMs`, and ask again as soon as it answers. The answer has `kept: true`; without it, this Frink is too old and loads the page each time, so don't ask in a loop.

- Only opening the page counts toward the 200 an hour and the 3 seconds, and reading it does not count as one of the two reads at a time. You can read other pages meanwhile.
- One page per app. Another `url` closes the first.
- Each script runs in the same place as the last one, so wrap it in `(() => { … })()`: a top-level `const` can't be declared twice.
- Frink closes the page when a read fails or the page goes to another site, when you have not read it for a minute, and when the computer goes to sleep. After 6 hours it is opened anew. Your next read opens it again, so wait before you ask again after a failure.

Reads go on while the bot is asleep, because they are the app's work and not the bot's. "Stop doing that for Stockroom" in the bot's chat stops them, and so does the owner's **Customize**, **Instructions** page there. They also end when the app stops, the computer goes to sleep or Frink quits. The page is silent, opens no windows, saves no files and gets no permissions. Frink does nothing about sign-ins or checks for robots, and does not hide what it is.

**Before you add an app that reads pages:** its script can do on those pages whatever you could, such as send a message or change a setting, so only add apps you trust. The site's own rules on automated reading apply to you, and a site can limit or close an account for it.

## Letting a service tell Frink when something happens

A Flow can start the moment something happens somewhere else. Frink receives those events for you and there is nothing to set up for that; what is left is either **Set up automatically**, where Frink arranges it inside the service, or a short **Set up _Service_ events** panel with numbered steps to follow. The plugin's Triggers card says which, and each service arranges it its own way:

- **Paste an address** (Shortcut and the generic webhook): the setup panel gives you a Frink address and a Frink secret. Copy both into that service's own webhook settings, and the card then shows when it last heard from the service, so you can tell the setup worked. Shortcut and the generic webhook let you make several addresses and turn one off without touching the others.
- **Paste an address, then bring back the service's own secret** (Linear, Sentry, Square, Vercel): paste Frink's address into the service's webhook settings, then copy the signing secret the service shows you into Frink in the setup panel. If Frink set up a Linear webhook for you in an earlier version, delete that one in Linear's webhook settings yourself — Frink no longer manages it.
- **ClickUp** connects its chat tools with one browser sign-in. For triggers, choose **Set up automatically**, enter a ClickUp API token and choose your workspace. Frink creates the webhook and saves its signing secret. Advanced setup also lets you create a webhook through ClickUp's API and paste its returned secret into Frink.

Receiving events is free and best effort. They only arrive while Frink is open and this computer is online: anything a service sends before Frink reconnects is missed, not queued for later.

## Run your own relay or tunnel

A service can only send an event to an address on the internet, and your computer is not one. Frink runs a small address that takes the delivery and passes it straight to this app without keeping a copy; every trigger address hangs off it, and there is nothing to set up for that. It is best effort, and Frink may move it or switch it off.

To use your own copy of Frink's relay, or a tunnel to this computer, set `FRINK_WEBHOOK_BASE_URL` to its `https://` address before starting Frink. Put it somewhere that outlives a restart: Frink reads it every time it starts, and a start without it is a move back to Frink's own address, which changes every trigger address as below.

- **macOS** (the packaged app): `sudo launchctl config user setenv FRINK_WEBHOOK_BASE_URL https://…`, then restart the computer. `launchctl setenv` on its own is forgotten when you log out.
- **Windows**: add it as a user environment variable, then reopen Frink.
- **Linux**: put `FRINK_WEBHOOK_BASE_URL=https://…` in `~/.config/environment.d/frink.conf`, then log out and back in. A shell profile only reaches Frink when you start it from a terminal.

Changing the address to a different one gives every trigger a new address: Frink deletes the webhooks it set up for you, so open those plugins and set them up again, and anywhere you pasted an address into a service yourself, paste the new one in its place.

A blank value, or one Frink refuses, means this computer only — nothing on the internet can reach Frink. That is not a change of address: Frink takes nothing down, so every service keeps sending to the address you had, and whatever was answering there can still read what they send. Turn those triggers off in each plugin while your address is still set, before you retire it. Two services (Cloudflare and Hugging Face) prove who they are by putting the secret in the message itself, so anything in the middle can read it: send those through your own address rather than Frink's.

## What the badges mean

- **Needs connection**: the plugin is ready, but you have not signed in yet.
- **Connected**: every sign-in the plugin needs is done — your chats get its tools, and Flows can use its account if it has one. Until then the badge stays Needs connection and Connect finishes whatever is left.
- **Coming soon**: listed so you can see what is on the way, but not connectable yet. A row stays here only while Frink cannot connect it yet, for example a vendor that has no public sign-in path for apps like Frink. The Coming soon section stays folded at the bottom of the directory.

## What to expect

- New tools reach **new** chats. A chat that is already running keeps the tools it started with until it ends.
- In auto mode, plugin tools are reviewed by your provider like any other tool, so a chat does not stop to ask you.
- With auto mode off, a chat asks the first time it uses each plugin tool. Choosing **Always allow** remembers that one tool, on this machine or in this project.
- Flows follow their own **Auto Mode** setting, which is on unless you turn it off.
- Chat grants (browser sign-ins and pasted tokens) and trigger addresses are stored only on this Mac, so adding a plugin, turning it on or off, and using it all work on this Mac alone. Turn a plugin off to pause its tools without signing out. Remove forgets Frink's copy of the grant — revoke it in the service's own settings if you want it gone entirely.

Package skills and example prompts are visible before you connect. Connecting unlocks their use; it does not change what the plugin contains.
