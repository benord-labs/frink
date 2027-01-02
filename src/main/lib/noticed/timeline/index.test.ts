import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Kept, Look } from '../seen';
import { gapsIn, lookUp } from '.';

const at = (time: string): number => new Date(`2026-06-22T${time}`).getTime();
const NOW = at('17:00:00');

function look(id: number, time: string, texts: string[], site: string | null = null): Kept {
  const parts: Look['parts'] = texts.map((text, n) => ({ role: n === 0 ? 'title' : 'text', text }));
  const where = { app: 'example.app', name: 'Workbench', site, isPrivate: false };
  return { id, at: at(time), window: `w${id}`, from: 'app', where, parts };
}

const DAY: Kept[] = [
  look(1, '09:00:00', ['Letter to Ida', 'Dear Ida, the blue boat']),
  { id: 2, at: at('10:00:00'), gap: 'locked' },
  look(3, '10:30:00', ['Boats for sale', 'A blue one, 12 feet'], 'boats.example'),
  { id: 4, at: at('10:40:00'), gap: 'not allowed' },
  look(5, '10:40:20', ['Letter to Ida', 'Dear Ida, the green boat']),
];

afterEach(() => vi.unstubAllEnvs());

const ids = (query: string): number[] => lookUp(DAY, NOW, query).map(({ id }) => id);

describe('lookUp', () => {
  it('finds the looks that have every word, newest first, with the lines that have one', () => {
    expect(ids('blue boat')).toEqual([3, 1]);
    expect(lookUp(DAY, NOW, 'BLUE')[1]).toMatchObject({
      title: 'Letter to Ida',
      says: ['Dear Ida, the blue boat'],
    });
    expect(ids('blue green')).toEqual([]);
  });

  it('finds an app and a site by name', () => {
    expect(ids('workbench')).toEqual([5, 3, 1]);
    expect(ids('boats.example')).toEqual([3]);
  });

  it('tells what was in front at a time and the quarter of an hour after it, gaps too', () => {
    expect(ids('10:26')).toEqual([2, 3, 4, 5]);
    expect(ids('9.30')).toEqual([1]);
    expect(lookUp(DAY, NOW, '9.30')[0]).toMatchObject({ says: ['Dear Ida, the blue boat'] });
    expect(ids('10:30am')).toEqual([3, 4, 5]);
  });

  it('takes a time without am or pm for both, the latest first', () => {
    const late = look(6, '15:10:00', ['Letter to Ida']);
    const all = [...DAY, late];
    const found = (query: string) => lookUp(all, NOW, query).map(({ id }) => id);
    expect(found('3:15')).toEqual([6]);
    const early = look(7, '03:10:00', ['Letter to Ida']);
    expect(lookUp([early, late], NOW, '3:15').map(({ id }) => id)).toEqual([6, 7]);
    // In front at both times, and still one line.
    expect(lookUp([early], NOW, '3:15')).toHaveLength(1);
    expect(found('10:30')).toEqual([3, 4, 5]);
    expect(found('03:15')).toEqual([]);
    expect(found('3:15am')).toEqual([]);
  });

  it('finds both hours of the night the clock is set back', () => {
    vi.stubEnv('TZ', 'Europe/London');
    const first = Date.UTC(2026, 9, 25, 0, 30);
    const [early, late] = [first, first + 60 * 60_000].map((time, n) => ({
      ...look(n + 1, '09:00:00', [`Letter ${n}`]),
      at: time,
    }));
    expect(new Date(first + 60 * 60_000).getHours()).toBe(new Date(first).getHours());
    const found = lookUp([early!, late!], first + 8 * 60 * 60_000, '1:30am');
    expect(found.map(({ id }) => id).sort()).toEqual([1, 2]);
  });

  it('finds a word whichever way its accent is written', () => {
    const menu = look(1, '09:00:00', ['Menu', 'Le café'.normalize('NFD')]);
    expect(lookUp([menu], NOW, 'CAFÉ'.normalize('NFC'))).toHaveLength(1);
  });

  it('leaves out what was only on a button or grey in a box: nobody sent or wrote that', () => {
    const chat = look(1, '11:49:00', ['Ida']);
    if (!('parts' in chat)) throw new Error('not a look');
    chat.parts.push(
      { role: 'hint', text: 'Message Ida' },
      { role: 'button', text: 'Send' },
      { role: 'text', text: 'Can you bring the boat?' },
    );
    expect(lookUp([chat], NOW, '11:49')[0]).toMatchObject({ says: ['Can you bring the boat?'] });
    expect(lookUp([chat], NOW, 'send')).toEqual([]);
    expect(lookUp([chat], NOW, 'message')).toEqual([]);
  });

  it('takes a time that has yet to come today for yesterday, when nothing is known', () => {
    expect(ids('11pm')).toEqual([]);
  });

  it('takes a bare number for a word, not a time', () => {
    expect(ids('12')).toEqual([3]);
  });

  it('gives nothing for an empty question', () => {
    expect(ids('  ')).toEqual([]);
  });
});

describe('gapsIn', () => {
  it('names each gap of a minute or more with why, and leaves out shorter ones', () => {
    expect(gapsIn(DAY, NOW)).toEqual([
      { id: 2, from: at('10:00:00'), to: at('10:30:00'), gap: 'The Mac was locked' },
    ]);
  });

  it('leaves the end of a gap open while it goes on', () => {
    const paused: Kept[] = [{ id: 9, at: at('16:50:00'), gap: 'paused' }];
    expect(gapsIn(paused, NOW)[0]).toMatchObject({ to: null, gap: 'It was paused' });
  });
});
