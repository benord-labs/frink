import { z } from 'zod';
import { readTranscriptTail } from '../../../db/repos/sub-chat-messages';
import { clip } from '../../../brief/asks';
import { isFromOwner } from '../../home/consent';
import { readHome } from '../../home/store';
import { botHost } from '../../host';
import { jobsIn, lastRuns, OPEN_STATES, readRoutines, shownJobs } from '../../store';
import { PROOF } from '../../tools';
import { localTime } from '../../when';
import { DAILY_LOOK } from '../rules';
import { lettings } from './kept-out';

const DAY_MS = 86_400_000;
/** About two days of talk; an offer older than that has mostly lost its point. */
const MESSAGES = 16;
/** Most of what is stored is steps without words. */
const READ = 60;
const TEXT_MAX = 400;
const JOBS = 12;
/** What was told in a week, so the same is not told twice. */
const TOLD_DAYS = 7;
/** The owner may have it look every hour, and most of those runs tell nothing. */
const RUNS_MAX = 7 * 40;
const TOLD_MAX = 20;

const partsSchema = z.array(z.unknown());
const textSchema = z.object({ type: z.literal('text'), text: z.string() });

/** The last of what was said in the bot's chat, oldest first. */
function talk() {
  const db = botHost.getDatabase();
  const home = readHome(db);
  const tail = home && readTranscriptTail(db, home.subChatId, READ);
  const all = (tail?.messages ?? []).flatMap((message) => {
    const { data: parts = [] } = partsSchema.safeParse(message.parts);
    const said = parts.flatMap((part) => textSchema.safeParse(part).data?.text ?? []);
    const text = said.join('\n').trim();
    if (!text || (message.role === 'user' && !isFromOwner(message))) return [];
    return [{ by: message.role === 'user' ? 'owner' : 'you', text: clip(text, TEXT_MAX) }];
  });
  return all.slice(-MESSAGES);
}

/** What the bot itself left open or did lately, read here so that no agent has to go and find it. */
export function openEnds() {
  const db = botHost.getDatabase();
  const now = botHost.now();
  const told = lastRuns(db, DAILY_LOOK, now - TOLD_DAYS * DAY_MS, RUNS_MAX);
  return {
    chatLately: talk(),
    waitsForTheirAnswer: jobsIn(db, OPEN_STATES).flatMap(({ title, question }) =>
      question ? [{ title, question: clip(question, TEXT_MAX) }] : [],
    ),
    doneLately: shownJobs(db)
      .filter(
        ({ sourceId, endedAt }) => sourceId !== DAILY_LOOK && (endedAt ?? 0) > now - 2 * DAY_MS,
      )
      .slice(0, JOBS)
      .map(({ title, state, summary, endedAt }) => ({
        title,
        state,
        at: localTime(endedAt ?? now),
        result: clip((summary ?? '').split(PROOF)[0], TEXT_MAX),
      })),
    tasksThatRunAnyway: readRoutines(db).flatMap(({ id, name }) =>
      id === DAILY_LOOK ? [] : [name],
    ),
    theyLetYouInto: lettings(),
    youToldThemBefore: told
      .flatMap(({ state, nothingNew, summary, endedAt }) =>
        state === 'done' && !nothingNew && summary
          ? [{ at: localTime(endedAt ?? now), told: clip(summary.split(PROOF)[0], TEXT_MAX) }]
          : [],
      )
      .slice(0, TOLD_MAX),
  };
}
