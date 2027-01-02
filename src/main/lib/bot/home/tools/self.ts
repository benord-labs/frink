import log from 'electron-log';
import { BOT_MEMORY_MAX } from '../../../../../shared/types/bot';
import { botHost } from '../../host';
import { readReplyTimes, saveReplyTimes } from '../../replies';
import { botChanged, startJobs } from '../../runner';
import { asksToSend, saveAsksToSend } from '../../sends/setting';
import { readKeeps } from '../../reader';
import { jobsIn, readMemory, saveMemory, savePaused } from '../../store';
import { knowRules } from '../avoid';
import { newestFromOwner, saidLately, sentencesOf, theirWordsFor } from '../consent';
import { readProfile, saveProfile } from '../store';
import { assertNewest, needsYesToLine, ToolRefusal } from './refusal';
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
  const db = botHost.getDatabase();
  savePaused(db, true);
  botChanged();
  const running = jobsIn(db, ['running']).map(({ title }) => `“${title}”`);
  const finishing = running.length > 0 ? ` You still finish ${running.join(' and ')}: say so.` : '';
  return `You are asleep once this reply ends.${finishing} Reminders the owner set still come, so do not promise silence if there are any. Other tasks wait until the owner writes to you, and so does what is new in their apps: say so if there are any.`;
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
    ? 'On. Frink shows them each message you, a sub-agent or a task from schedule would send, before it goes. Jobs from their apps, and what a task does with an app’s own tools, are not held: say so in a few words.'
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
  // Read at once and not waited for, so the owner soon sees which sites it stays off.
  knowRules().then(botChanged, (error) => log.warn('[bot] could not read its rules', error));
}

/** The line in the owner's own words, if they wrote it and still want it. */
async function asTheyWrote(line: string): Promise<string | undefined> {
  const found = theirWordsFor(line);
  if (!found) return undefined;
  const { whole, said } = found;
  if (!said) return whole;
  const newest = newestFromOwner();
  if (!(await readKeeps({ line: whole, said }))) return undefined;
  assertNewest(newest);
  return whole;
}

/** The lines saved from one message of the owner's, the newest. */
const justSaved = new Set<string>();
let savedFrom = '';

export async function remember({ text }: Input<'remember'>): Promise<string> {
  const line = text.replace(/\s+/g, ' ');
  if (memoryLines().includes(line)) return 'Remembered.';
  const theirs = await asTheyWrote(line);
  if (!theirs) {
    const said = saidLately(1).join('') || 'nothing short enough to go by';
    const ask = `The owner did not write that, or what they wrote after it may take it back. They last wrote: "${said}". If they still want it, save it in their own words, with what comes after it if that is an instruction too, or ask them if you should remember this line.`;
    await needsYesToLine('remember', line, ask);
  }
  const added = theirs ?? line;
  const done = theirs ? `Remembered, as they wrote it: "${theirs}"` : 'Remembered.';
  // After the wait: the owner can have changed them meanwhile.
  const lines = memoryLines();
  if (lines.includes(added)) return done;
  // Half of this message, saved a moment ago. An older line may be more than it: "This week only."
  const now = newestFromOwner() ?? '';
  if (savedFrom !== now) justSaved.clear();
  savedFrom = now;
  const sentences = sentencesOf(added);
  const inIt = lines.filter(
    (each) => justSaved.has(each) && sentencesOf(each).every((one) => sentences.includes(one)),
  );
  keep([...lines.filter((each) => !inIt.includes(each)), added]);
  if (theirs) justSaved.add(added);
  return inIt.length > 0 ? `${done} It takes the place of: "${inIt.join('", "')}"` : done;
}

export async function forget({ text }: Input<'forget'>): Promise<string> {
  const lines = memoryLines();
  const wanted = text.toLowerCase();
  const found = lines.filter((each) => each.toLowerCase().includes(wanted));
  if (found.length !== 1) {
    const all = lines.join('\n') || 'There are none.';
    throw new ToolRefusal(`${found.length} lines have those words. The instructions are:\n${all}`);
  }
  await needsYesToLine(
    'forget',
    found[0],
    'Ask the owner if you should forget this line. If a new one takes its place, call remember with that one first, so that one question covers both.',
  );
  // The owner can have changed the others meanwhile.
  keep(memoryLines().filter((each) => each !== found[0]));
  return `Forgotten: ${found[0]}`;
}
