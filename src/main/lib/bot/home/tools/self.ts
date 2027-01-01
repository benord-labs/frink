import { BOT_MEMORY_MAX } from '../../../../../shared/types/bot';
import { botHost } from '../../host';
import { connectedKeptOut, keepOut, outliveLine } from '../../follow-ups/daily/kept-out';
import { stopDailyLook } from '../../follow-ups/daily/stop';
import { readReplyTimes, saveReplyTimes } from '../../replies';
import { botChanged, startJobs } from '../../runner';
import { asksToSend, saveAsksToSend } from '../../sends/setting';
import { readMemory, saveMemory, savePaused } from '../../store';
import { dropsLine, saidLately, theirWordsFor, wordsOf } from '../consent';
import { readProfile, saveProfile } from '../store';
import { needsYes, ToolRefusal } from './refusal';
import type { Input } from './schemas';

export function changeLook({ name, ...look }: Input<'change_look'>): string {
  const change = name ? { ...look, name: name.replace(/\s+/g, ' ') } : look;
  if (Object.values(change).every((value) => value === undefined)) {
    throw new ToolRefusal('Say what changes: name, body, colour or hat.');
  }
  const db = botHost.getDatabase();
  const known = Object.fromEntries(Object.entries(change).filter(([, value]) => value));
  saveProfile(db, known);
  botChanged();
  const { name: called, body, colour, hat } = readProfile(db);
  return `Done. You are ${called}: body ${body}, colour ${colour}, hat ${hat}.`;
}

/** What wakes it is the owner's next message, so a sleep asked for in this one holds. */
export function sleep(): string {
  savePaused(botHost.getDatabase(), true);
  botChanged();
  return 'You are asleep once this reply ends. What runs now goes on, and reminders the owner set still come, so do not promise silence if there are any. Other tasks wait until the owner writes to you: say so if there are any.';
}

export function replyTimes({ wait, quiet }: Input<'reply_times'>): string {
  const now = readReplyTimes();
  const times = { wait: wait ?? now.wait, quiet: quiet === undefined ? now.quiet : quiet };
  if (wait || quiet !== undefined) {
    saveReplyTimes(times);
    botChanged();
    startJobs();
  }
  const hours = times.quiet ? `${times.quiet.from} to ${times.quiet.to}` : 'none';
  return `You wait ${times.wait.from} to ${times.wait.to} seconds before an answer. Quiet hours: ${hours}.`;
}

/** Only the owner turns it off, with the switch: "Yes, keep showing me" is no yes to that. */
export function showBeforeSending({ on }: Input<'show_before_sending'>): string {
  if (!on && asksToSend(botHost.getDatabase())) {
    throw new ToolRefusal(
      'Only the owner can turn this off: Show me messages first, under Customize, Replies. Tell them where it is.',
    );
  }
  saveAsksToSend(botHost.getDatabase(), on);
  botChanged();
  return on
    ? 'On. Frink shows them each message you, a sub-agent or a task from schedule would send, before it goes. Jobs from their apps are not held: say so in a few words.'
    : 'Off. You send what they ask you to send.';
}

const memoryLines = (): string[] =>
  readMemory(botHost.getDatabase())
    .split('\n')
    .filter((each) => each.trim());

function keep(lines: string[]): void {
  const text = lines.join('\n');
  if (text.length > BOT_MEMORY_MAX) {
    throw new ToolRefusal(
      `The instructions are full (${BOT_MEMORY_MAX} characters). Drop one with forget first:\n${memoryLines().join('\n')}`,
    );
  }
  saveMemory(botHost.getDatabase(), text);
  botChanged();
}

/** Closes the services this line of theirs is about to the daily look; says so of those it read in. */
function staysOut(names: string[], line: string): string {
  const wasOut = connectedKeptOut().map(({ name }) => name);
  for (const name of names) keepOut(name, line);
  const out = connectedKeptOut().flatMap(({ name }) => (wasOut.includes(name) ? [] : [name]));
  if (out.length === 0) return '';
  stopDailyLook();
  return ` It also keeps your daily look out of all of ${out.join(' and ')}: say so. If they may have meant only a part of it, turn that service on again with own_looks, which has you ask them; the instruction stays.`;
}

export function remember({ text, staysOutOf }: Input<'remember'>): string {
  const line = text.replace(/\s+/g, ' ');
  const lines = memoryLines();
  if (lines.includes(line)) return `Remembered.${staysOut(staysOutOf, line)}`;
  const theirs = theirWordsFor(line);
  if (!theirs) {
    const said = saidLately(1).join('') || 'nothing short enough to go by';
    const ask = `That is not what the owner wrote. Keep to their own words (they last wrote: "${said}"), or read this line to them and ask if you should remember it.`;
    // She may read it out with a full stop and save it without one.
    needsYes(`remember:${wordsOf(line).join(' ')}`, ask);
  }
  const added = theirs ?? line;
  if (!lines.includes(added)) keep([...lines, added]);
  const done = theirs ? `Remembered, as they wrote it: "${theirs}"` : 'Remembered.';
  return done + staysOut(staysOutOf, added);
}

export function forget({ text }: Input<'forget'>): string {
  const lines = memoryLines();
  const wanted = text.toLowerCase();
  const found = lines.filter((each) => each.toLowerCase().includes(wanted));
  if (found.length !== 1) {
    const all = lines.join('\n') || 'There are none.';
    throw new ToolRefusal(`${found.length} lines have those words. The instructions are:\n${all}`);
  }
  if (!dropsLine(found[0])) {
    needsYes(`forget:${found[0]}`, `Ask the owner if you should forget "${found[0]}".`);
  }
  outliveLine(found[0]);
  keep(lines.filter((each) => each !== found[0]));
  return `Forgotten: ${found[0]}`;
}
