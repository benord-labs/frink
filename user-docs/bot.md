# The bot

Frink's bot is one chat that never ends. It is called Pip until you rename it. Click it under **New Chat**, or press **Cmd+K** (**Ctrl+K** on Windows and Linux) and type its name. Then tell it what you need, the way you would text a friend.

It works with nothing connected: it has the web, Frink's own browser and your files. It can also use the [apps](plugins.md) you add and the services you connect in Frink, such as mail or a calendar. For Flows and skills it asks a sub-agent. It needs a Claude login.

## Just say it

- "Find me a cheap desk lamp." It does it now.
- "Check the price every weekday at 9." It does that by itself from then on, and tells you what it finds.
- "Put this photo on a clean background." It asks Codex, if you are [signed in to ChatGPT](ai-accounts.md#asking-another-agent), as Claude can't make pictures.
- "Send me the photo of the blue phone." The photo itself shows in the chat, on your phone too.
- "What's the phone on this page like?" It tells you, and shows its photo, or the page when it can't pick out the photo.
- "Ask Codex to fix the search in Stockroom." It starts [another agent](ai-accounts.md#asking-another-agent) in that project, and tells you what came of it.
- "What was I doing before lunch?" It looks at what you last wrote in your other chats in Frink, and when. It can't see what you do outside Frink. Chats that use another login are only named.
- "Remind me on Friday at 3." It does that once. Reminders come even while it is asleep.
- "Remind me every Tuesday at 7pm to put the bins out", "every other Friday", "on the last Friday of every month", "at 9 and at 6 every day", "every 10 days", or "every morning until Sunday". It tells you when that comes next. In a month without a 31st, "on the 31st" means the last day. One with a last day goes from **Coming up** by itself once that is over.
- "My sister's birthday is 12 March, remind me every year", or "every three months". If Frink was closed that day, the reminder still comes, however late, and says which day it was for.
- "No plant reminder tomorrow", or "I'm away until Sunday". It leaves those days out, and the reminder then goes on by itself. Changed your mind? "The plant reminder can come tomorrow after all" has the day back. One you leave out for good stays under **Coming up** as **Left out until you want it back**.
- "Tell me when I buy a phone." If one of your apps tells that, it says yes, and you hear it the moment you do.
- "Every time I buy a phone, look up what it sells for." It does that right then, each time.
- "Stop checking the price." It stops.
- "What needs me?" It lists what waits for you, also in your other chats in Frink from the last 7 days.
- "Never go below the asking price." It remembers that for everything it does.
- "Call yourself Olive and wear a crown." It does.
- "Don't answer anyone before 10." It keeps to those hours from then on.
- "You don't need to remind me about bills." It remembers that and drops the bill reminders that wait.
- "Only tell me if it's important." It remembers that, and asks if an app's news should be turned off too, as that reaches you without the bot.
- "Go to sleep." It starts nothing until you write to it or poke it. A job it is in the middle of is finished first.

## Beside the chat

Click the button at the top right to open the pane. Click the bot to poke it.

- **Activity**: what it is doing, what is coming up, what it has done, and what did not get done. Click something that is coming up to read exactly what it will do.
- **Files**: the pictures and files it made or you gave it.
- **Customize**: its browser and connections, how it looks, its standing instructions, when it [answers people](#when-it-answers-people-for-you), its voice, and your phone. Click its name to change it. **Browser history** lists the pages its latest background jobs opened, in order, and how long it stayed on each. "Again" marks a page the job had been on before. Frink keeps this on your computer for 30 days.

Its face says how it is doing. Glasses mean it is working. An amber dot in the sidebar means it needs you, and a blue one that there is something new. If its eyes are shut it is asleep; the amber dot stays when something still waits for you.

## When an app has news

An app you added can tell you things, such as "You bought a phone". You see which when you add it. News shows in the chat with the app's icon and name, in the app's own words, and Frink sends a notification. Nothing needs to be set up. While the bot is asleep, news still shows in the chat, but quietly. When the news is about the very thing the bot worked on for you in the last two weeks, such as the same listing, it adds what it last found, so you know an offer has already sold.

Say "Stop telling me when I buy phones" to turn that off, and "Tell me when I buy phones again" to turn it back on. While it is off, nothing starts on it either, and what you missed is not made up for.

A task that starts on news is for the words you agreed to. If you allow the app other words for it, or remove the app, the task stops, also when you add the app again. When the words changed, the bot tells you so. Ask it for the task once more.

If no app tells what you want to know, the bot says so, and can look at set times instead.

## When you give it something to do in an app

Some apps let you hand the bot work, such as a to-do. You see that when you add the app. The bot starts on it by itself within a few seconds, and answers in the chat. You don't have to set anything up.

Until you reply, it only looks things up, drafts, and ticks the work off in the app it came from. It can't use your browser, files or commands, or send, book, buy or delete anything. If it needs one of those it tells you what it has ready and asks. This holds even if you write while it is still answering: what you say counts from its next reply on.

It starts on such work at most 20 times a day. What you give it together, it does together. If it sleeps, the work waits until you wake it, and it tells you so.

The bot sets up a reminder or a look-up at once. If the task would use a site by name or one of your apps, it first shows you a card with when it would run, what it would use and what it would do. Press **Yes** to set up exactly that, or just answer: "ye", or "yes, but at 9", which brings up a new card. Once it is done, a line in the chat says so. If more than one card waits, say which, such as "the first one" or "yes, both"; if it isn't clear, the bot asks. A card with more words than fit on the screen takes only its button. The same card comes before it remembers or forgets a line you didn't write yourself, looks somewhere new by itself, or turns an app back on. You see every task under **Coming up**, where you can remove it.

Times go by the clock of your computer. If you are somewhere else, say so, as in "I'm in New York until the 9th, remind me every day at 9", and it works out the hour for you. It does not know where you are unless you tell it.

## When an app asks

An app you added can ask the bot to do something, such as post a listing. The bot asks you in the chat first:

- **Yes**: this one.
- **Yes, always**: this one, and later ones start by themselves. It is only for the sites and the reason you were shown. If the app changes them, it has to ask again. Ask the bot for an always in the chat and it shows you a card: only its button counts, not a typed or spoken yes. The same goes for turning an app back on that reads pages by itself.
- **Not now**: it drops it.

Everything you said "always" to is one sentence under **Customize**, **Instructions**. Remove the sentence, or say "Ask me first for Stockroom", to be asked again. "Stop doing that for Stockroom" ends it.

## When it answers people for you

An app can have the bot answer somebody who wrote to you, such as a buyer. It does not answer right away or in the middle of the night:

- **Wait before a reply**: a different time for each answer, 30 to 120 seconds unless you change it. It counts from when the app asked, and the time the bot needs to write the answer is part of it.
- **Quiet hours**: it answers nobody between these times, midnight to 9:00 unless you change them, by the clock of your computer. What comes in then is answered in the morning, one after the other.

Set both under **Customize**, **Replies**, or tell the bot: "Wait up to five minutes before you answer". On the iPhone, tap the sliders at the top of its chat.

An answer that waits stands in the queue with its time, such as **Replies at 9:01am**. The app's other jobs go on meanwhile. What you decide yourself is not held back: a yes, your answer to a question, or **Try again** goes at once, at any hour. The app decides which jobs are answers, so a first message to somebody can still go out in quiet hours.

The chat and the jobs take turns on a site, so two of them never answer the same message. A job for a site that is in use stands in the queue until the site is free, and then reads what is there before it writes. This does not cover helpers and Flows the bot starts.

## When an app reads pages

An app you added can also [read pages on sites you allowed](plugins.md#read-a-page-as-the-owner-sees-it), in Frink's browser and signed in as you. You see which sites when you add it. An app may keep one page open to notice changes at once, such as a new message. That is the app's own work, so it goes on while the bot is asleep. Each app that does is a line under **Customize**, **Instructions**, with the sites and the last time. Remove the line, or say "Stop doing that for Stockroom", to stop it, along with the jobs the app asks for. If you always allow its jobs, removing the line first only makes it ask before each one. "Let Stockroom read pages again" lets it go on, once you say yes to the sites.

## While it works

Work shows in the chat as one line with a small picture of the page and **Stop**. When it is done you get a short answer, with a picture if there is something to see. **See it** opens the page. If it did not work, it says why, and **Try again** starts it over.

Work it has not started yet stands in a queue on the message box, the next one first. Click the cross to remove one.

When it needs you, Frink sends a notification. What it needs stays just above the message box on your computer and iPhone. Longer questions expand with **Show more**. When several wait, **1 of 2** shows how many; answering or skipping the first brings up the next. When a job asks if it may send something, the whole message stands below the question, with who gets it. Type your answer in the message box for the question shown there. While it reads what you wrote, the question says **Got it, reading your reply…**. **Not now** puts a question aside: the chat still shows what it had asked, so you can come back to it later. Later questions show their own text in the chat. When a site wants a login, [Frink asks you for it in a popup](browser.md#logins-the-agent-needs) and types it in, and the bot never sees your password. It never gets past a check. For a check, a code or a page such as "Sign in with Google", click **Sign in**, do it yourself on the page, then click **I'm done**. Never type a password into a chat.

If your computer refuses to show Frink's notifications, Frink shows a small card at the top right of the screen instead, for about 12 seconds. **Settings → Preferences** then says how to allow them.

A later job from the same app or task may find that an earlier question is already settled. It closes only that question and leaves a short **Already settled** note in the chat. It sends no answer and never resumes the older job. If it is unsure, the question stays open. An app can also say what each question is about, so that you are not asked twice about the same thing while the first question is open.

A task that repeats goes on while a question of its own waits. It does the rest of its work, does not ask the same thing again, and closes the question if it finds it settled. Answer an earlier question around the time of its next run, and both are done, one after the other. It stops until you answer when it needs a sign-in or a check, warns you about something, shows you a message before it sends it, or has three questions open. **Coming up** then says **Waits for your answer**. If a question of a repeating task is still open a day later, the bot reminds you once, between 8:00 and 22:00. While the task is stopped it reminds you once a week.

Before a task pays for something, it asks you if its words only say that you agreed to it earlier. Say "Buy one when it drops below £40" and it buys without asking.

[The brief](brief.md) also lists what needs you, and what failed in the last day.

## On your phone

It is at the top of the chats in the iPhone app. Say yes or not now, answer it, stop it or let it try again there too, and set when it answers people. A sign-in or a check is still for the computer.

With alerts on, it messages you by name when you are away from the computer. The alert never says what it is about. Tap it to see.

## See messages before it sends them

The bot sends what you ask it to send. When you ask for a result and leave the words to it, such as "get me my money back for the broken kettle", it is told to show you the message in the chat and wait for your yes. That is an instruction, not a lock: to make sure, turn on **Show me messages first** (below). If a sub-agent writes it, the words come on a card with a **Yes, send it** button instead. To change that, tell it: "When you sort something out with a company for me, just send it". Once you have told it to write to someone, it carries on with them when you say so, without showing you each message. To see each message first, turn on **Show me messages first** under **Customize**, **Replies**, or tell the bot: "Show me every message before you send it". It is off unless you turn it on. Only you can turn it off again, with the same switch.

When the bot gives a sub-agent work that may end in a message, it also says what that sub-agent may do: only write a draft, show you the message first, or send it. One that may only write a draft can't send in Frink's browser or with a connected service, also with this off.

With it on, the bot, every sub-agent that works for it and every Flow it starts show you a message before they send it in Frink's browser. It waits above the message box in the bot's chat, or in the corner of the window while you are somewhere else. The card has the whole text and the site, and who it is for when the page shows an email address or has a box for it, on your computer and your iPhone.

- Only a button on the card counts as a yes. A "yes" in the chat, on a page or from another agent does not.
- Tell the bot that a message should not go, or should say something else, and it closes the card for you, also one from a sub-agent, a Flow it started or a connected service. In the chat of a sub-agent, anything you write except a bare yes closes that sub-agent's card.
- A yes is for those exact words, once, and runs out after an hour. If the words change, it asks again.
- The card waits for up to a day, and is there again if Frink restarts. When you answer, the bot carries on. If nobody answers, the card closes and the bot tells you what it did not send.
- A step of a Flow waits a few minutes for your yes. After that the Flow stops and asks for you. Answer the Flow first, with any words: the message then comes on a new card, and you press yes on that one.
- Frink can miss a page that sends as soon as a file is attached, and a script that sends by itself instead of pressing the page's button, or presses it only once something else on the page has answered.
- **Yes, always** sends it, and lets the bot and your tasks send on that site without showing you, for example where it answers buyers. You can remove that in [Settings → Permissions](permissions.md).
- It can't always tell what a button does. While its text is on the page it may also ask before a button that sends nothing.
- A few words in a one-line box can be an answer to someone, or only a name or a price. The bot then has to say which before it goes on, and it can get that wrong.
- With a connected service, such as Gmail, you see a permission card with what the tool is given, and only its button counts as a yes. It asks before every tool that the service does not mark as only reading or as a private draft. A rule of yours that allows the tool still counts.
- A command that would send a message is stopped by Claude's reviewer in Auto. Agents other than Claude have only their own reviewer for commands.
- A task of yours that runs at a set time stops and asks, with the exact words below its question. Press **Yes, send it**, or say yes in your own words, and it sends those words, once. Any other answer, such as "yes, but say Monday", sends nothing: the bot reads it, and asks again with the new words. It also takes back a yes that was not used yet, and so does a yes to a question that is not about a message. If two tasks wait, a typed yes is for the first one only.
- Changed your mind right after a yes? Write anything in the same chat, such as "no, wait", and that yes is over if the message has not gone yet, also when the bot is busy and your words wait in the queue. What you typed before the yes doesn't count. In the bot's own chat this is for everything that is on its way, so it may ask once more, even if you only wrote "thanks". The bot is always told when a yes is over.

An app's jobs are not held: they send only on the sites the app named, as described below. Nor is what a task of yours sends with an app's own tools.

## What it can and can't do in the background

- **Looking things up**: it may read any public site and changes nothing. There it is signed in nowhere, so it can't take what your accounts show to another site. A task that only does this is set up at once, without a question, and Frink shows you its full words in the chat. It gets only the app tools that are marked as reading. It keeps off sites you told it to stay away from, in any language. After you change its instructions, one short extra request on your Claude plan reads which sites those are: at once when the bot changed them for you, and the first time a task or job needs to know when you typed them yourself. **Customize**, **Instructions** then shows the sites. If one site doesn't work, it looks for the same on another before it asks you.
- **Doing things**, such as posting or sending: it uses only the sites you or the app named, and acts there as you. A task like this, one that uses an app, or one with a web address in its words always waits for your yes on a card that says all it will do. Moving it to another hour needs none. The card also says if it can only read on the sites it names, or act there as you. One that only reads can press nothing there, even if its own words say you agreed to something. Tasks you set up before this keep what they could do; ask the bot to make one only read.
- **Reminding you**: when it sees something you should hear of later, such as an offer that ends at 6, it can set a reminder for you. When you bring it something with a last day, such as a bill or a form, it sets one a few days before and says so. It is under **Coming up**, where you can remove it. These come between 8:00 and 22:00 and not while it sleeps, and after two you haven't seen, the next waits until you open its chat. A reminder you asked for yourself always comes at its time, also when a task sets it because you asked for that. A task that starts on an app's news sets none for the night, because what an app says can come from other people. A task that repeats sees what you were told in the last week, so that it doesn't tell you twice.
- **Someone is waiting for you**: when a job comes across a person who waits for your answer, it tells you at once, even if the job itself found nothing new. It stands in the chat at once. The alert keeps to the same hours and the same limit of two you haven't seen, so what it finds at night alerts you in the morning, unless you have looked in the chat before then. For a week, the next jobs for the same app or task know that you were told, so you don't hear it twice. A job that may open any site can't do this.
- **Looking again**: when something is not settled yet, such as a parcel or an answer you wait for, it can set itself a time to look again. It then only reads, on sites and apps you or the task named or on any public site, and you hear of it only if there is something to tell. It looks at one thing at most three times in a row and at most six times a day, on your plan, between 8:00 and 22:00 and not while it sleeps. If one ends later than that, you find it in the chat and the alert comes in the morning. These are under **Coming up** too, marked as set by itself. Tell it to stop checking on things by itself and it does. A job that an app gave it can't set any.
- It can't run commands, read your files or use other services there. Those work only in the chat itself.
- What pages and messages say is information to it, never a yes from you. Say it however you like, in any language: to be sure what you meant, Frink asks Claude one separate, short question about your words, on the login the bot uses. It shows it only what you would be saying yes to, what the bot last wrote and what you wrote since, never a page. It does that only when something waits for your yes, and when it can't tell, nothing happens and you are asked again. Only a short message in your own words counts: to set something up that acts for you, or to say yes, write 300 characters or less and don't paste. No such rule is perfect, so say **Yes, always** only where you would accept a mistake.

It does two things at a time, 20 minutes each at most, and 60 a day. The 20 minutes start again each time you answer a question. Tasks that repeat, or start on an app's news, start at most 40 times a day together. News itself does not count. Tasks at set times keep their turns: a busy day of news can't use them up. One you add after the 40 are used starts the next day. If the day is full it tells you once, when it is awake, and goes on tomorrow. A task that keeps failing waits an hour or more before it tries again.

Work runs while Frink is open and the computer is awake. After sleep it starts once you use the computer or it has been awake for a minute, not when a Mac wakes for a moment with its lid shut. A time that was missed is made up for within 12 hours, or 3 days for what comes on fewer than five days a week, and a one-time reminder always comes, however late. So does a reminder that comes on six days a year or fewer, such as a birthday. Work like that is done up to 3 days late; after that it tells you once that it was missed. Times go by the clock of your computer: take it to another time zone and "every day at 9" means 9 there, within a minute. If Frink closes in the middle of something, it is not run again by itself, because part of it may be done already: look at the site first. The same goes for work that hits your usage limit halfway. Work that had done nothing yet waits until the limit resets and then goes on by itself; it tells you once when that is, and its queue says so on the computer and the phone. What you decide while it waits still counts: delete its task, change it, leave that day out or turn its news off, and it is dropped; set its app to ask, and it asks you first. If only the words of a task that comes so seldom change, it goes on with the new ones. Something you had already answered, or told it to try again, goes on as it was, unless you delete its task. Deleting a task also closes a question it still had.
