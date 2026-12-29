# Frink for iPhone

A native Expo / React Native companion to the Frink desktop app. A tab bar switches between Chats, Flows and Queue, and each tab remembers where you were. The app opens on Chats, back in the conversation you last had on screen. The computer button at the top of each tab opens Settings. Execution and project files stay on your computer. This package has its own dependencies and lockfile, alongside the desktop and relay packages in the Frink repository.

## Development

Use Bun and Node 22.12 or newer. From this directory:

```sh
bun install --frozen-lockfile
```

The app uses native modules (Markdown, photo and file pickers), so Expo Go cannot run it. Develop with **Frink Dev**, a development build that installs beside the TestFlight app (bundle `dev.frink.mobile.dev`) and loads JavaScript live from your computer:

1. Register your iPhone once: `bunx eas-cli device:create`, then open the link on the phone. Turn on Settings → Privacy & Security → Developer Mode.
2. Build Frink Dev in the cloud: `bunx eas-cli build -p ios --profile development`, then install it from the link EAS prints. Rebuild only when native dependencies, permissions or the app icon change.
3. On the same network, start Metro with `bun run dev` and open Frink Dev.

Saving a file updates the phone in about a second. The TestFlight app is built with `bunx eas-cli build -p ios --profile production`.

Frink Dev loads from port 8081 by default, so run Metro on 8081 only from the checkout you want on your phone (normally your main checkout). To preview a worktree, start its Metro on another port, such as `bun run dev -- --port 8082`, and enter that address in Frink Dev. **Your computer** in the app shows the checkout, branch and commit the running code came from.

Start the desktop app from the repository root with `bun install --frozen-lockfile` and `bun run dev`. Configure an AI provider and a project there before starting a new chat on the phone.

## Connect your computer

1. In Frink desktop, open **Settings → Mobile** and turn on mobile access.
2. In the iPhone app, scan the QR code or paste the copied pairing link. Confirm your computer and tap **Connect**. Each code works once, for five minutes.

One iPhone can pair with several computers. Add another from **Settings → Computers → Add a computer**, or by scanning its code; the computers already paired stay paired. Tap a computer in that list to switch to it. Only the computer on screen is refreshed. Alerts keep arriving from every paired computer, and tapping one opens that computer's chat. If iOS gives this iPhone a new push token, a computer learns it the next time you switch to it, and its alerts resume then. If a computer's mobile access was reset, scanning its new code offers to replace its old pairing. The Lock Screen card shows the computer on screen.

The connection works over cellular or other Wi-Fi networks. Keep Frink open with a loaded window and the computer awake and online: on its charger, **Settings → Mobile → Stay awake for my phone** (on by default) keeps an idle computer awake while a phone is paired. On battery it sleeps as usual once agents finish, and closing a laptop's lid still puts it to sleep unless a display is attached. Both devices connect out to Frink's relay; no account or network setup is needed. Your phone pins the desktop's encryption key from the QR. The relay forwards encrypted frames and cannot read prompts, files, credentials or responses. It sees routing identifiers, IP addresses, traffic sizes and timing; it can interrupt connectivity.

## Use and recovery

Tap the computer button at the top of Chats, Flows or Queue to open **Settings** as a sheet. Choose Light, Dark, or System appearance and one of five Transparency levels. Both choices are saved on this phone and apply to every paired computer. iOS Reduce Transparency always uses opaque material. The subtle background stays constant as transparency changes.

- **Frink's bot:** its row is on top of Chats, with its face, its last line, and a dot when it needs you or has news. Its chat shows its background work between the messages, as on the desktop: say **Yes**, **Yes, always** or **Not now** to an app, answer a question, **Stop** a job, or **Try again**. A sign-in or a human check stays on the computer. **Voice** works here too: it reads out what the bot says and what waits for you, and a spoken yes is sent to its chat. A photo you attach or take is kept as a file it can upload. All this needs a Frink that knows them: an older computer shows no bot row, and an older app shows an ordinary chat.
- **Apps:** the apps you added in Frink sit in a row above the chats. Tap one to use it. See [Your apps](#your-apps).
- **Share to the bot:** in another app tap **Share**, then **Frink**, to put a link, words or up to ten photos in the message box of the bot's chat (of a new chat on a computer without the bot). It adds to what you typed, never sends by itself, and waits when your computer is out of reach. The share sheet row is an extension (`dev.frink.mobile.share`, or `dev.frink.mobile.dev.share` for Frink Dev) in the widgets' app group, so it needs a new build, not a Metro reload.
- **Queue:** see work needing attention and open its chat or Flow. Answer structured and free-text questions; allow or deny supported pending tool requests. What a sub-agent asks also shows in the chat that started it.
- **Flows:** open the Flows tab to inspect runs and step output, read a plan before approving it, skip supported failed steps, start a run, stop it, or enable/disable its automation. Retry failed steps on desktop.
- **Chats:** search recent conversations or browse projects, and start a new chat from the compose button. Switching tabs and back returns to the same draft and reading position. Continue conversations, load earlier messages, stop an active response, and start a chat in an existing project using the desktop's configured provider.
- **Pictures:** a picture Frink made or took, or one in a message, shows in its chat, the bot's too. Tap it to see all of it, pinch to zoom, or **Share** to save or post it. To spare mobile data only the newest three come by themselves (the bot's jobs have three of their own); tap **Show** for an older one. Under a picture Frink shows stand the desktop's words: its page's address, who made it, how much a page changed, or the screen size and theme. A recording does not show, as on the desktop. On an older computer every picture shows as a name, without words under it. Saving to Photos needs an app built after `NSPhotoLibraryAddUsageDescription` was added to `app.json`: iOS closes an older build that tries.
- Revoke a phone from desktop Mobile settings. Disabling mobile access revokes all phones. A revoked phone must pair again.
- When the computer stops answering, the app says when it was last reached and what to check. While a Mac runs on battery, **Settings** shows its charge, and at 20% or less the computer button shows it too.
- Connection errors preserve the current draft. A message that did not get through stays in its chat as **Not delivered** until you retry or discard it, also after the app closed. Commands are never automatically retried. After an uncertain response, refresh and check the computer's state before sending again.

The phone credential lives in the iOS Keychain on this device only. Desktop stores credential digests and its channel identity in its private app data. Sharing a pairing code grants control of this Frink instance; treat the code like an invitation to your computer.

## Your apps

An app you added in Frink opens full screen, as the real thing: search it, fill it in, add photos and files. It runs on the computer, and everything between it and the phone goes through the same encrypted connection as your chats. No row means there are no apps, or the computer has an older Frink. If the app isn't running, the screen says so and opens it once it is. Links to other sites ask before they open in your browser. If the computer can't be reached, a bar at the top says so and Frink leaves the page as it is; an app may still show its own error when a save fails, and lose what you typed. Frink never sends a form twice for you, so check the app before you save it again.

What does not work on the phone:

- **Offline use.** Service workers are off, so an app needs the computer.
- **Web sockets.** Parts of an app that update through one stay still. Streamed answers do work.
- **Saving files** from an app to the phone, and signing in to an app through another site. A sign-in form of the app's own works.
- **Your own `Authorization` header.** The app never receives one from the phone. Cookies work.
- **Big things:** an upload over 20 MB, or an answer over 32 MB.
- **Leaving Frink during a save.** iOS cuts it off. A half-sent upload never reaches the app; check there before you save again.

How it works: an iOS web view needs an address, so the phone serves the app at `http://127.0.0.1:<port>`, only while the app is on screen, and only to that web view (`modules/app-server`; its tests build the server with `swiftc`, so they need a Mac). Each app keeps its sign-in and saved data in a store of its own, as on the desktop; `patches/react-native-webview` adds that choice of store. A store's name begins with its computer's, and at each start, and whenever a computer is removed or paired anew, the phone clears the stores of computers it is no longer paired with. On iOS 16 nothing is kept once an app is closed. Each request goes through the encrypted channel (`src/lib/apps`) to the desktop, which sends it to that app's own address and nowhere else (`src/main/lib/mobile/apps`). A custom URL scheme was tried on iOS 26.5 and dropped: cookies were not stored, photo uploads failed, redirects were not followed, and nothing was cached. The web view and this server are native, so the app must be rebuilt; an older build shows no apps. The web preview draws a stand-in instead of the app.

## Alerts

In the iPhone app, open **Settings → Notifications** and turn on **When a chat finishes**, then allow notifications when iOS asks. When an ordinary chat finishes successfully, Frink on your computer sends a short alert, including while the app is in the background or the phone is locked. Tap it to open that chat. Stopped, failed and superseded turns, and individual Flow steps, send no alert. The computer must be awake and online with mobile access enabled.

The alert is sent once the chat is really finished. A chat still waiting on background work, such as a test run it is watching, alerts after its final reply and not each time that work wakes it. Frink also holds alerts while you are using the computer with Frink in front: a chat you saw finish there sends nothing, and one that finishes after you step away alerts once the computer has had no input for two minutes. With another app in front, alerts go to the phone straight away.

Frink also alerts when a chat needs you: a question, a permission request, a plan to review, or a task waiting on you. One you answer at the computer never reaches the phone; one still open when you leave it does.

Frink's bot alerts under its own name: when it needs a yes or an answer, has a reminder, found something, or could not finish. Its words are fixed too ("Can I get a quick yes?", "Here's your reminder."), so what it asks, found or reminds you of is only in its chat. A tap opens it at that very thing. The name you gave it is the one word of yours that leaves the computer in an alert. Each thing alerts once, and several at the same moment come as one alert ("I have a few things for you."). They come only while you are away from the computer, and not for what you saw in its chat on the phone. A reminder or a result that came while you were at the computer, with Frink in view, stays there: the computer told you. What needs your yes still alerts when you leave.

Alerts go through Expo's push service to Apple. Only a fixed message naming the kind of alert (a chat finished, has a question, needs a permission, has a plan ready, or a task needs you) and opaque pairing, chat and bot job ids leave the computer; prompts, code, chat titles (the bot's name aside) and credentials never do. Delivery is best effort: a failure the computer sees is shown under the switch. Turning the switch off or removing the phone in desktop Mobile settings stops future alerts. Forgetting the computer on the phone stops them too when the computer is reachable; otherwise that takes effect when you pair again or remove the phone on the desktop. An alert already accepted by the push service may still arrive.

`expo-notifications` is a native module, so the app must be rebuilt after it is added; a Metro reload is not enough. Before the first build with it, create an Apple Push Notifications key and let EAS store it: run `bunx eas-cli credentials -p ios`, choose the build profile, and set up **Push Notifications** for the bundle id (`dev.frink.mobile.dev` for Frink Dev, `dev.frink.mobile` for TestFlight). EAS then regenerates the provisioning profile with the push entitlement on the next `bunx eas-cli build -p ios --profile development` (or `production`). The key stays in EAS; never put it or an Expo access token in the desktop app.

To verify on a physical iPhone: install the rebuilt app, turn alerts on, start a chat, lock the phone, and check that an alert arrives and opens the right chat. Also check turning alerts off and removing the phone on the desktop. A bundle export or a push ticket alone does not prove delivery.

## Validation

```sh
bun run check
bun run test
bunx playwright install chromium
bun run test:ui
bun run export:ios
```

The UI tests run the React Native web rendering at phone sizes through the real encrypted phone transport against a mock relay and desktop API. `bun run web` is for that preview: browser-origin requests are deliberately rejected by the real desktop bridge, and web preview credentials are kept only in memory. An iOS bundle export validates bundling, not native compilation or device behavior.

The desktop bridge and domain tests are part of the repository-root `bun run test:run:coverage` suite. Mobile CI runs its own type check, transport tests, phone UI tests, and iOS bundle export.

### Review on the iOS simulator against fixture data

The web preview shares the navigation structure, but native bars and menus differ; verify native layout on the simulator. `tests/fixtures/sim-relay.ts` stands in for a computer: it speaks the phone's real channel protocol over TLS on 127.0.0.1 and answers with the UI tests' fixture data. Use a simulator that is not paired to your real computer, since pairing replaces that pairing.

```sh
mkdir -p /tmp/frink-sim-relay && cd /tmp/frink-sim-relay
openssl req -x509 -newkey rsa:2048 -nodes -days 365 -keyout key.pem -out cert.pem \
  -subj "/CN=Frink fixture relay" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "extendedKeyUsage=serverAuth"
xcrun simctl keychain <udid> add-root-cert cert.pem
cd - && SIM_RELAY_PORT=18443 bun tests/fixtures/sim-relay.ts   # prints the pairing link
xcrun simctl openurl <udid> "<printed frink-mobile://pair link>"
```

The desktop key is saved beside the certificate, so restarting the relay keeps the pairing. Requests that change something are appended to `/tmp/frink-sim-relay/requests.log`.

## MVP boundaries

Foreground polling refreshes the queue, runs, and chats; the only push alerts are the ones above. There is no offline execution, Flow canvas editing, terminal access. Complex presentation/consent requests remain on desktop. A sleeping or disconnected computer cannot execute work. Transcripts display text and pictures; rich tool cards remain available on desktop.

The mobile implementation and Frink styling are original to this repository. Other applications informed the connection research; their application code and assets were not copied. Package dependencies retain their own licenses.
