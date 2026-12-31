import { clip } from '../../../brief/asks';
import { botHost } from '../../host';
import type { StoredRoutine } from '../../store';
import { isNight } from '../limits';
import { openEnds } from './open-ends';

/** Input this lately means somebody is there. */
const HERE_SECONDS = 120;
const NOTE_MAX = 600;

/** Whether the owner is at the computer, so today's look need not wait for its time. */
export const isOwnerHere = (): boolean =>
  !isNight(botHost.now()) && botHost.idleSeconds() < HERE_SECONDS;

/** What the look has to go on, besides the services. */
export const dailyData = ({ note }: StoredRoutine): string =>
  JSON.stringify({ yourLastNote: note && clip(note, NOTE_MAX), ...openEnds() });
