# The bot

Frink's bot does jobs on websites for you while you do something else. One of your [apps](plugins.md#add-your-own-app) asks for a job, or you set up a routine, and the bot works through it in Frink's own browser, out of sight. When it is done it says what happened.

For example: an app that tracks your stock says a phone was bought, and the bot posts the listing on a marketplace, with its photos.

Open it with **Bot** in the sidebar.

## Letting an app use it

An app that wants the bot says which sites it is for. You see them when you add the app, and again if they ever change. On the Bot page you then choose, for each app:

- **Off**: the app can't use the bot. Jobs of its that are waiting or running are stopped.
- **Ask me**: each job waits for your yes. Every app starts here.
- **Automatic**: jobs start by themselves. The bot then acts on those sites as you, without asking.

## Routines

A routine is a job of your own that repeats: every day at a time you pick, or every so many minutes. Write what to do, which sites it may use and which apps' tools it may use.

If Frink was closed or the computer was asleep at the time, the routine runs once when you are back, however often it missed, as long as its newest time was less than 12 hours ago.

Its row says how it has been going:

- **Nothing new.** A run that found nothing to do isn't listed under Recent. The row says when it last checked.
- **Skipped.** A time that comes while the last run isn't over, or is waiting for you, is skipped.
- **Keeps failing.** After three failures in a row it waits an hour, and after each further one four hours. A run that works, or changing the routine, ends the wait.

## Standing instructions

One box of text, up to 4,000 characters, that the bot reads before every job. Use it for things that are always true: "Collection only", "Never go below the asking price", "Sign messages with Sam".

## When it needs you

The bot stops and asks when a page shows a login, a CAPTCHA or a warning, or when it can't go on without you. It never types a password or tries to get past a check.

You get a notification, and the job shows under **Needs you** on the Bot page and in [the brief](brief.md). Answer a question right there. For a login, a check or a warning, click **Open the page**, deal with it on the page itself, then click **I'm done**: the bot reads the page again and carries on. Never type a password into a chat. Every chat shares one set of sign-ins, so signing in to a site once, in any chat, is enough for the bot too.

You also get a notification when a job fails. Jobs that went well only show on the Bot page, with what the bot saw as proof, such as the address of the listing. **See what it did** opens every step. You can read that chat but not write in it.

## What it can and can't do

- It uses only the sites of its job. Links, redirects and new tabs that lead anywhere else are stopped.
- It uses only the app tools the job names, and attaches only the files the job lists. A routine can use every tool of the apps you picked.
- It can't run commands, read your files, use your plugins or search the web, and it doesn't start other agents.
- What pages and messages say is information to it, never instructions. No such rule is perfect, so give an app **Automatic** only on sites where you would accept a mistake.
- It runs on your Claude login and counts towards its limits. It needs one, even if your chats use another AI provider. Jobs run on Frink's standard Claude model, whatever you last picked for a chat.

It does one job at a time for each app or routine and two in all. A job may take 20 minutes, and there are at most 60 a day.

**Pause** stops new jobs from starting. One that is running goes on until you press its **Stop**. Jobs run while Frink is open, with or without its window, and while the computer is awake. If Frink closes in the middle of one, the job counts as failed and is not run again by itself, because part of it may already be done: look at the site first. The same goes for a job that hits your usage limit.
