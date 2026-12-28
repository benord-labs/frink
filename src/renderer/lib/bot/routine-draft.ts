import { normalizeAgentUrl } from '../../../shared/lib/browser/origin';
import type { BotRoutine, BotRoutineInput } from '../../../shared/types/bot';

/** A routine as typed; `sites` is one address on each line. */
export type RoutineDraft = {
  name: string;
  instructions: string;
  kind: BotRoutine['when']['kind'];
  time: string;
  minutes: string;
  sites: string;
  appIds: string[];
};

export function draftOf(routine?: BotRoutine): RoutineDraft {
  const when = routine?.when;
  return {
    name: routine?.name ?? '',
    instructions: routine?.instructions ?? '',
    kind: when?.kind ?? 'daily',
    time: when?.kind === 'daily' ? when.time : '09:00',
    minutes: when?.kind === 'every' ? String(when.minutes) : '60',
    sites: routine?.sites.join('\n') ?? '',
    appIds: routine?.appIds ?? [],
  };
}

/** The sites typed, one per line, as origins. Throws, in plain words, for one that is no address. */
function readSites(text: string): string[] {
  const typed = text.split(/\s+/).filter(Boolean);
  return [...new Set(typed.map((site) => normalizeAgentUrl(site).origin))];
}

const MINUTES_A_WEEK = 10_080;

export function isComplete({ name, instructions, kind, time, minutes }: RoutineDraft): boolean {
  const every = Math.round(Number(minutes));
  const hasTime = kind === 'daily' ? time !== '' : every >= 1 && every <= MINUTES_A_WEEK;
  return name.trim() !== '' && instructions.trim() !== '' && hasTime;
}

/** What to save. Throws like `readSites`. */
export function routineFrom(draft: RoutineDraft, saved?: BotRoutine): BotRoutineInput {
  const { kind, time, minutes, appIds } = draft;
  return {
    id: saved?.id,
    name: draft.name.trim(),
    instructions: draft.instructions.trim(),
    when: kind === 'daily' ? { kind, time } : { kind, minutes: Math.round(Number(minutes)) },
    sites: readSites(draft.sites),
    appIds,
    enabled: saved?.enabled ?? true,
  };
}
