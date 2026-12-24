# The brief

The brief is a small window that lists the chats waiting for you, so you can answer them in one place. It opens over whatever app you are in.

## Open it

- **Shortcut:** **Control+Option+Space** on macOS, **Ctrl+Alt+Space** on Windows and Linux. Press it again to close.
- **Menus:** **What needs me?** in the menu under the Frink icon in your menu bar or system tray. On macOS it is also in the Frink menu.
- **Settings:** Settings → Preferences → The brief → **Open the brief**.

A second shortcut, the same keys plus **Shift**, opens it with a picture of your screen. See [Show it your screen](#show-it-your-screen).

Change either shortcut, or turn it off, in the same place in Settings. If another app already uses it, Settings says so.

On some Linux desktops (Wayland) your system may ask you to allow the shortcut, and it decides where the window appears.

## What it shows

- **Needs you:** questions, plans to approve, and chats whose last reply asks you something. Watched pull requests that are ready to merge show here too, and so do chats stopped at a usage limit, or cut off when Frink closed, that will not carry on by themselves, with the reason. Questions older than a week are behind **Show older questions**.
- **Finished:** chats that finished since you last closed the brief. Click one to open its chat at that reply.
- **Not finished:** work that chats built and never landed, three at most. See below.
- **Nothing new:** scheduled chats that ran and need nothing.
- **Hit a problem** and **Done:** your catch-up, while there is one. See [Catch up](#catch-up).
- **Working:** what is still running, and chats waiting to carry on by themselves, after a usage limit or after Frink closed, with when they do. Shown when nothing needs you, beside a catch-up, or when you ask.

Frink spots a question by its wording, in English only, so it can miss one. It then shows under Finished.

## Catch up

A catch-up says how each chat you have not read turned out, one line or two for each, problems first. Click a line to open its chat at the reply it came from.

- **When you come back:** after half an hour without touching the computer, Frink writes a catch-up if something finished while you were away. If the brief is closed, a notification says how many chats finished and how many need you. Click it to open the brief.
- **When you ask:** click **Catch me up** in the brief, or type "catch me up" and press **Enter**. If nothing is new, the last catch-up comes back, for up to a day.

Click **Play** to have it read aloud, starting with what needs you. The line you are hearing is marked. **Pause**, **Stop reading** and **Esc** work while it plays, and the brief stays open until it ends, even if you click away. It uses the voice you chose in Settings → Voice; see [Have a reply read aloud](./getting-started.md#have-a-reply-read-aloud).

Once you have seen a catch-up, the chats in it count as read, and it stays for another half an hour. Being open is not enough: its last line has to be in front of you for two seconds before you move the mouse, scroll, click or press a key. It covers chats that stopped in the last week. Scheduled chats, and chats that already show under Needs you, are not in it.

A chat counts as read once its end has been on your screen and you then did something in Frink. Reading a chat on your phone does not count yet.

Claude writes the lines. It gets the newest replies you have not read, up to three from each chat, in one request for each Claude login, and this uses a little of your allowance. A chat that uses another provider goes to your default Claude login. If Claude cannot be reached, or a chat's own login is signed out, a line is the start of the chat's own reply. The same goes for chats past the newest 25 on one login.

- To keep a chat out, open its **⋯** menu in the sidebar and choose **Leave out of catch-ups**. It then does not show under Finished either, but still shows when it needs you.
- To stop catch-ups by themselves, turn off **Catch me up when I come back** in Settings → Preferences → The brief. You can still ask for one.
- To send nothing to Claude, turn off **Put each question in plain words** in the same place. Catch-ups then use each chat's own words.

## Not finished

A chat shows here when nothing has happened in it for a day and it left work behind:

- its own worktree holds changes that are not on your main branch, and it has no open pull request, or
- a pull request it opened was closed without merging in the last two weeks.

A chat that carries on by itself, after a usage limit or after Frink closed, is not listed here.

Click a line to open its chat. **Ask it to finish** asks the chat to say what is left and finish it, without opening or merging a pull request; you can undo it for five seconds. **Not needed** hides the line until the work changes. Frink never deletes anything here.

Frink checks at most once an hour, using what is already on your computer. If your main branch here is behind, work that has already merged can still show. Work in the project's own folder is never listed. Worktrees an agent makes itself, in the chat's project, are included from the turn that made them.

## Answer

Pick a row with **↑** and **↓**. Then choose a suggested answer with **←** and **→**, or type your own, and press **Enter**.

Each answer waits five seconds, so you can **Undo** it. If the chat has moved on in the meantime, nothing is sent: your words stay on the row with the reason, and you get a notification if the brief is closed. If you quit Frink within the five seconds, the answer is not sent.

### Answer several chats at once

Type one message for more than one chat, such as "usage limits first, and yes to the shop builder", and press **Enter**. Name each chat, or use a word from its question. Each part goes to its own chat, with its own **Undo**.

- If any part was a guess, the brief first shows what would go where. Press **Enter** to send it, or change your words.
- Words that fit no chat stay in the box.
- If it cannot tell which chats you mean within eight seconds, nothing is sent. Press **Enter** again to send all of it to the open question.
- A plan is never approved this way. Approve it on its own row.

Only your own words, or one of a chat's suggested answers, are ever sent. This needs a Claude login and **Put each question in plain words** turned on. Your message, and the names, questions and suggested answers of the waiting chats, go to Claude on one login: that of the first waiting Claude chat, or your default one. That includes chats that use another provider. A message that is only for the open question is sent as before, without Claude.

### Ask what is running

Type "what's running?" and press **Enter** to list the chats that are working. Nothing is sent to any chat.

### Show it your screen

Press **Control+Option+Shift+Space** on macOS, or **Ctrl+Alt+Shift+Space** on Windows and Linux, or click **Show it my screen** in the brief. The brief opens with a picture of the display your pointer is on. Type a question, such as "why is this failing?", and press **Enter**.

- **To** is the chat it goes to: the question you had picked, or else the chat you used last. You can choose another recent chat, or a new chat in one of your recent projects.
- Click the picture to make it larger, then drag a box to keep only that part. A smaller part is easier for the AI to read.
- **Remove** drops the picture. So does closing the brief before you send.
- You can **Undo** for five seconds. If the chat is busy, nothing is sent, and the picture and your words stay.

Frink takes a picture only when you ask. It stays in memory on your computer until you send it. After that it is part of the chat, and goes to that chat's AI provider like any other picture you attach.

On macOS, Frink needs the **Screen Recording** permission. The first time, macOS asks. If it is off, the brief has a button that opens the right page of System Settings. You may need to restart Frink after you turn it on. On some Linux desktops (Wayland), your system asks you which screen to share.

### Other choices

- **Open chat** (**⌘Enter**, or **Ctrl+Enter** on Windows and Linux) shows the whole chat in Frink.
- **Not needed** hides a question until its chat says something new.
- Permission requests, approvals and several questions at once are answered in Frink, so those rows open it.

## Plain words

For Claude chats, Claude writes one short line and a few suggested answers for each question, using the chat's own login. The chat's own question stays under the short line. This sends the end of the chat's last reply to Claude and uses a little of your allowance. To stop it, turn off **Put each question in plain words** in Settings → Preferences → The brief. This also turns off answering several chats at once, and catch-ups then use each chat's own words. Other chats always show their own words.
