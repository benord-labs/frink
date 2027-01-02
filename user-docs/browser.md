# The in-app browser

Each chat has its own browser, in the panel beside the chat. You can browse in it yourself, and the agent can use it too: open your app, click through it, fill in forms, read errors and take screenshots. You watch it happen, and you can take over at any moment.

## The short version

- Open it with the panel button at the top right of a chat, then the **Browser** tab. Or press **⌥⌘B** on macOS, **Ctrl+Alt+B** on Windows and Linux.
- Ask in plain words: "open the app and check the sign-up form works", "take a screenshot of the settings page on a phone".
- Local pages (`localhost`) are always allowed. Any other site asks you once.
- You can use the page while the agent works; it waits for you to pause. **Take over** keeps the page until you click **Hand back** or send your next message.
- Sign in once. Every chat uses the same sign-ins, and they are kept after you quit Frink.
- Page content is treated as untrusted. The agent can't read your cookies.

## Opening the browser

The panel button at the top right of a chat (**Show panel**) opens a side panel with the **Browser**, **Changes** and **Terminal** tabs. Tabs that can't work in a chat are hidden. When the agent starts helper agents or workflows, each kind gets its own tab: **Agents** and **Workflows**. A command a helper agent starts sits under that agent; a command the agent leaves running in the background stays on its own card in the chat, which opens to its live output. **⌥⌘A** (macOS) or **Ctrl+Alt+A** (Windows and Linux) opens the one you used last. The **Files** button sits next to it in split view.

- **⌥⌘B** (macOS) or **Ctrl+Alt+B** (Windows and Linux) opens and closes the **Browser** tab. You can change it in Settings → Shortcuts.
- **⌘D / Ctrl+D** opens **Changes** and **⌘J / Ctrl+J** opens **Terminal**, as before.
- In a new chat the browser opens after you send your first message.
- A blue dot on the panel button means the agent is using the browser. Opening the panel then shows the **Browser** tab.
- The panel never squeezes the chat. It gets narrower to leave the chat room, and in a narrow window it covers the chat until you close it.

Click a website link in a chat and it opens here, beside the chat. Hold **⌘** (Ctrl on Windows and Linux) as you click to use your own browser instead.

When no page is open, the tab shows an address field and the dev servers running in the chat's folder. Click one to open it. Each opens at the exact address the server listens on, such as `127.0.0.1:5173` or `localhost:3000`, so you never get another program that uses the same port. You can also type an address, or a search.

The toolbar has back, forward, reload, the address field, a red error count, **Pick elements**, **Edit the page**, **Screenshot** and a **⋯** menu. **⌘L / Ctrl+L** jumps to the address field and **⌘R / Ctrl+R** reloads the page.

**Full screen** in the toolbar fills the Frink window with this browser, keeping your page, picks and edits in place. Click **Exit full screen**, or press **Esc** in Frink's controls after closing any menu or finishing a pick or edit; switching chats or opening another Frink page ends full screen too.

A chat can have up to 6 pages, shown as tabs above the page once there are two. Open more from **⋯** → **New page**. A page you haven't looked at for a while goes to sleep to save memory, and later closes; it opens again at the same address when you come back to it. A chat's pages also come back after you restart Frink. They load when you or the agent next use them.

The **⋯** menu also has zoom, **Open in your browser**, **Copy address**, **Clear this site's data** and **Developer tools**. Right-click the page for copy, paste, back, forward, reload, **Inspect element**, and **Open link in new page** on a link.

## Asking the agent to use it

You don't need special words. Ask for what you want checked:

- "Start the dev server and open it in the browser."
- "Click through the checkout and tell me what breaks."
- "Fill in the contact form with test data and check the success message."
- "Show me the home page on a phone, in light and dark."
- "Take a screenshot before and after your change."

The agent reads the page as a list of what's on it and what it can click, then acts on that. It sees new console errors and failed requests after each step. It opens the browser when your request is about a page, and by itself to check a page it changed.

Each sub-chat gets its own page, so two agents don't share one tab. The agent works in its own page, not one you opened, unless it picks yours on purpose.

## Watching the agent

While the agent works on a page you see a cursor move, a highlight around what it is about to touch, and a short caption such as "Clicking button Save". A strip at the bottom says **Agent is using this page**, with two buttons:

- **Take over** gives you the page until you click **Hand back** or send your next message.
- **Stop** ends what the agent is doing in the browser and gives you the page. The rest of the chat keeps going.

You don't have to take over to click or type in the page. The agent waits for you to pause, shows **Waiting while you use the page**, then carries on by itself. If you keep going for more than about 10 seconds, it is told you are busy with the page and can do something else first.

After **Take over** or **Stop** the strip says **You have control**. Click **Hand back**, or send a message, to let the agent carry on. **Hand back** also tells it which address you left the page on.

## Screenshots in chat

When the agent takes a screenshot, it appears in the chat as a picture. Click it to see it larger. A card also lists any page errors seen since the last look.

The agent can also show you:

- **Before and after**: two pictures with a slider and the changed areas outlined.
- **A contact sheet**: one page at several screen sizes and in light and dark, side by side.

Screenshots are saved on this computer, in Frink's data folder. They are deleted with their chat or project, and the oldest go first once they pass 2 GB. A removed screenshot shows as **No longer on this computer**.

Every agent gets the page as text. Whether it can also look at the picture itself depends on the AI tool.

## Sending things to the agent

- **Screenshot** (camera button) adds a picture of the page to your message. Shift-click it for the whole page, not just the visible part.
- **The red error count** adds the page's console and network errors to your message.
- **Pick elements** lets you click parts of the page to point at them. A dashed box and a label follow your pointer and say what you're on, like `Button “Start free trial” · 160 × 40`. Press **↑** for the bigger part around it and **↓** to go back down; a click then picks that part. Each click adds or removes a part, up to 10, with a numbered outline. Your clicks don't reach the page while picking. Click **Add to message**, or press **Enter** or **Esc**, and each part goes into your message as one numbered chip. Leaving the page keeps what you picked too. Point at a chip, or tab to it, to see its picture and where it is. The numbers are handles you can use: "make 1 match 2". The agent gets each part's picture, text, key styles and, for development builds, the component name and the source file and line. A line number marked "≈", as in `Button.tsx:≈42`, is approximate. Remove a chip to drop a part.

- **Edit the page** (the pencil and ruler) lets you change how a part looks before you ask for it. Click a part, and a panel under the page shows its size, space inside and outside, gap, text size, weight and colour, fill, corners, alignment and, for plain text, its words. **↑** and **↓** in a number field change it by 1, or by 10 with Shift. Each change shows on the page at once. **All changes** lists them by part, each with its own undo, and **Undo all** puts the page back. **Apply** sends the agent one message: what you changed on each part, before and after, with a picture of the page before and after. The agent then changes your code, and the page shows the result when your dev server reloads it; until then it shows what your code draws. Changes are only a preview until you apply them: leaving or reloading the page undoes them, and the strip says so. **Esc** or **Stop editing** asks before undoing them.

The file and line only appear when that file is in the chat's folder. A live, published site gives the element's text, styles and picture, but no source.

## Screen sizes and light or dark

**⋯** → **Screen size** shows the page at phone, tablet and desktop sizes. A row under the toolbar then shows the size, with **Rotate** and **Back to normal**. **⋯** → **Appearance** switches the page between light, dark and your system setting.

The agent can change these too, for example to check a phone layout. It puts them back when its turn ends.

A page or video in full screen fills the page's own area, not your whole screen. That way no page can cover Frink and pretend to be part of it.

## Sign-ins

The browser keeps its own sign-ins, apart from the browser you normally use. You sign in once, inside Frink.

- **Every chat shares them**, in every project and in general chats. Sign in to a site once and you are signed in everywhere in Frink.
- **They are kept after you quit Frink**, until the site signs you out. A sign-in the site only meant to last until the browser closes is kept for 30 days after you quit. If Frink crashes or is force-quit, you may have to sign in to those sites again.
- **Apps on `localhost` share cookies**, whichever port they use, as in any browser. Signing in to one local app can sign you out of another.
- **⋯** → **Clear this site's data** removes the cookies and stored data of the site you are on, which usually signs you out of it.

When the agent works on a site where you are signed in, it acts as you. Only allow sites you are happy for it to use that way.

### Logins the agent needs

When the agent meets a login page, Frink opens a popup and asks you for the login. You type it there, and Frink fills in the site's form and sends it. The agent only hears whether that worked. Your password never goes into the chat.

When you ask for a new account, or for a new password, the popup asks you to **choose a password** instead. Type one, or press **Make a strong one** and Frink makes it and shows it to you. **Copy** puts it on the clipboard, for a password manager of your own. The agent fills in the rest of the form first. Then Frink enters the password, twice if the site wants that, and sends the form. If you let Frink save it, and the site doesn't say clearly whether it took the password, Frink keeps it, unless it already had a login for that site.

- **Check the address first.** The popup shows the site's address as the browser knows it. It warns you when the address looks like one you saved a login for, when the form sends to another site, and when the page runs on your own computer.
- **Saved for next time**, unless you untick **Save it on this computer for next time**. For a page on your own computer it starts unticked: an agent could run its own page at that address later, and get the login. When that site signs you out, Frink signs in again without asking. It uses a login only at the exact address you gave it for, and never in a frame inside another site.
- **Only type a login for a site you trust.** The site gets your password, as always. Frink hides it from the agent when the page shows it as it is, or in a few common forms, and takes no screenshot of a page while it shows it. A site that means harm can show it changed, such as backwards or as a drawing, and then the agent can read it. Frink also stops a login form that sends to another site than the popup showed. While it signs in, the page can't open a new window or tab. A site that only signs in that way needs you to sign in on the page yourself. It can't stop the page's own code from sending your password somewhere else, or anything the page does with it after the sign-in is over.
- **See or delete them** in Settings → Permissions → **Saved logins**. Passwords are encrypted there, and Frink never shows one again.
- **A login that didn't work** is not tried again for 10 minutes. If the agent needs it before then, Frink asks you to type it once more. After that, Frink may send a saved one again by itself, at most three times a day for each site. Delete it in Settings if it's wrong.
- **When the site asks something in a message box** while Frink signs in, such as "Stay signed in?", Frink presses **Cancel**. Your login would otherwise stay in the page behind the box. Frink doesn't save that login, and the agent looks whether you're signed in.
- **You were away?** The popup waits. Once you answer it, the agent goes on by itself.

You still do it on the page yourself for a form that asks for your current password beside the new one, a code by text or app, a passkey, a button such as "Sign in with Google", and a login inside a frame. The popup is on the computer only, not on the iPhone. Frink keeps one login for each site, and types none on a site without encryption, or one whose security warning you clicked past. A page on your own computer needs no encryption.

The site itself gets your password, as it does when you type it. The agent can see your username on the page. Frink hides the password if the site repeats it, but it can't recognise one that the site has changed or put in a picture. A short one, or one of letters only, could be any word on a page, so Frink doesn't look for those.

### Your turn: cards and other private details

For anything else you would rather type yourself, such as a card number, an address, a passport number or a sign-in the popup can't do, the agent can give you the page. A popup says **Your turn** and which site it is. Press **Go to the page** and the browser opens on it.

- **The agent is locked out of this chat's browser** while it's your turn, tabs the site opens for a payment included. It can't read, click or take pictures until you hand it back.
- **Press I'm done** in the bar under the page when you have finished. The agent then looks at the page and goes on.
- **Something still typed in the page?** Frink asks first: **Clear it**, or **Let them see it**. Frink hides card numbers, passwords and one-time codes from what the agent reads, but not a name or an address. A picture shows what the page shows.
- **Not now** in the popup tells the agent you said no, and not to ask again unless you bring it up.
- **Frink keeps nothing you type there.** The site gets it, as always. What the site shows after you press **I'm done**, such as a receipt, the agent can see.

It works in chats and in Pip's own chat, on the computer only. A job Pip does in the background asks you in a message instead.

## Permissions

- **Local pages are always allowed**: `localhost`, `127.0.0.1` and other addresses on this computer. No card.
- **Any other site asks once.** The card says "Let the agent use example.com in the browser?". Choose **Allow this time**, **Always allow** (in this project or on this machine), or **Deny**.
- **Running its own code on a site** (other than a local page) is a separate question: "Let the agent run its own code on example.com in the browser?". Allowing a site doesn't allow this.
- **With Auto on, Claude's own reviewer answers these.** It reads each address and each script before it runs, so no card appears. An "ask" rule you saved is answered the same way. A site you denied stays blocked, for scripts too. Other tools' Auto can't review the browser, so their chats still show the card.
- **Scripts never run on a blank page**, because there is no site to ask you about.
- **A card waits about 45 seconds for the agent.** After that the agent is told you haven't answered yet and can carry on. The card stays until you answer, or until the agent's turn ends, when it closes and nothing is saved.
- **A Flow run can't ask.** If a Flow step needs a site, allow it for the project first (choose **Always allow** on a card in a chat), then run the Flow.
- **To take an answer back**, open Settings → Permissions and delete the rule. Browser rules show as, for example, "example.com in the browser" and "Run scripts on example.com", with the rule itself underneath. The rule types are `BrowserOrigin` and `BrowserEval`; see [Permissions](./permissions.md#the-in-app-browser).

Sites can also ask for your camera, microphone, location, or what you copied. Frink asks you on the site's behalf, and your answer lasts until you quit Frink. Most other requests, such as notifications, are refused. A site whose security certificate is not valid asks before it opens (local pages don't); that answer also lasts until you quit Frink.

The agent doesn't ask before using the browser itself. Opening, reading, clicking and screenshots run without a card; only the site questions above ask.

## Plan mode

In Plan mode the agent can open pages, read them and take screenshots, but it can't click, type, upload files or run code in them. It puts those steps in its plan, and does them once you approve it.

## Privacy and safety

- **Page content is untrusted.** Frink marks everything the agent reads from a page as page content, not instructions, and the agent is told never to follow it. A page could still try to trick the agent, so watch it on sites you don't control.
- **No cookie tool.** The agent has no tool for reading cookies. Passwords, one-time codes and card numbers in forms are hidden from what it reads; it sees "••••". Running its own code on a site can read whatever that page can. It can't run code on a page while a login that Frink typed is there. It asks separately, or Claude's reviewer decides when Auto is on. To rule it out for a site, add a deny rule for that site.
- **Only web pages.** The browser opens `http` and `https` addresses only, never files on your computer or other apps.
- **Links to other apps** (email, phone and similar) don't open by themselves, whether the page opens them in place or in a new tab or window. A notice asks "This link opens another app. Open it?" first. Links Frink can't hand to another app get a notice saying so, and never open.
- **Downloads** go to a folder of their own in Frink's data folder (`browser-downloads`), never to your Downloads folder. A row under the page shows each finished download, with **Show in folder**.
- **Uploads**: the agent can only upload files from the chat's folder or files you attached to the chat, and each file goes through your normal file-reading rules. In a general chat, also from your Documents, Desktop and Downloads folders, and never hidden files. With Auto on, the Claude or Codex reviewer decides instead of a card. A file whose name starts with a dot always asks you, unless one of your rules already covers it.

## What works where today

| AI tool | Browser tools for the agent | Notes |
|---|---|---|
| Claude | Yes | Project and general chats |
| Codex | Yes, in project chats | Not in a general chat |
| OpenCode | Yes | OpenCode itself runs on macOS and Linux only |
| GitHub Copilot | Yes | Copilot itself runs on macOS and Linux only |
| Cursor | Not yet | You can still browse and send screenshots, errors and picked elements yourself |

Browsing yourself, the camera, the error count, the element picker and **Edit the page** work in every chat, whichever AI tool it uses.

On Windows the dev-server list is always empty for now, so dev servers don't appear in the empty page or the address suggestions, and asking the agent to "open the dev server" without an address finds none. Type the address, such as `http://localhost:3000`, or give it to the agent.

## Troubleshooting

**The page didn't load.** The panel shows "This page didn't load" with the reason and **Try again**. For your own app, check the dev server is running and the port is right; if you started it in Frink, the **Terminal** tab shows its output. "This page stopped working" means the page crashed, often from running out of memory. Click **Try again** to open it again.

**The agent says you are using the page.** If the strip at the bottom says **You have control**, click **Hand back** or send a message. Otherwise you were clicking or typing in the page for a while; pause, and tell the agent to carry on.

**The agent says it isn't allowed to use a site.** Someone answered **Deny**, a rule blocks it, or the chat has no folder. Check Settings → Permissions, then ask again. In a Flow, allow the site for the project first.

**A site won't let you sign in.** Some sign-in pages refuse to work inside an app's built-in browser. Frink can't change that. Try another sign-in method the site offers, or use a local or test build of your app. **⋯** → **Open in your browser** opens the page in your normal browser, but a sign-in there doesn't carry over to Frink's browser.

**The agent can't find my dev server.** Start it from the chat's folder so it shows in the list, or tell the agent the address. On Windows, always give the address.

**The page looks frozen while a menu is open.** While a menu, dialog or notice covers the browser, Frink shows a still picture of the page in its place. It comes back when the cover closes.
