import { afterEach, describe, expect, it } from 'vitest';
import { clearPictures, keptPicture, loadPicture, PICTURES_LIMIT, type Picture } from './pictures';

const picture = (size = 10): Picture => ({ uri: 'x'.repeat(size), ratio: 1 });
let asked: string[] = [];
const load = (key: string, answer: Picture | null = picture(), deviceId = 'studio') =>
  loadPicture(key, deviceId, async () => {
    asked.push(key);
    return answer;
  });

afterEach(() => {
  asked = [];
  clearPictures('studio');
  clearPictures('laptop');
});

describe('pictures in memory', () => {
  it('fetches one once, however many ask and however often', async () => {
    const lamp = picture();
    expect(await Promise.all([load('lamp', lamp), load('lamp', lamp)])).toEqual([lamp, lamp]);
    expect(await load('lamp')).toBe(lamp);
    expect(keptPicture('lamp')).toBe(lamp);
    expect(asked).toEqual(['lamp']);
  });

  it('asks again for one the computer had not, and after a failure', async () => {
    expect(await load('lamp', null)).toBeNull();
    const lost = loadPicture('lamp', 'studio', () => Promise.reject(new Error('offline')));
    await expect(lost).rejects.toThrow('offline');
    await load('lamp');
    expect(asked).toEqual(['lamp', 'lamp']);
  });

  it('lets go of the ones used longest ago, but never of the newest', async () => {
    const third = PICTURES_LIMIT / 3;
    for (const key of ['a', 'b', 'c']) await load(key, picture(third));
    await load('a');
    await load('d', picture(third));
    expect(['a', 'b', 'c', 'd'].map((key) => !!keptPicture(key))).toEqual([
      true,
      false,
      true,
      true,
    ]);
    await load('huge', picture(PICTURES_LIMIT + 1));
    expect(['a', 'c', 'd', 'huge'].map((key) => !!keptPicture(key))).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });

  it('forgets a computer’s pictures, also one still on its way', async () => {
    await load('lamp');
    await load('desk', picture(), 'laptop');
    let arrive: (found: Picture) => void = () => {};
    const late = loadPicture('late', 'studio', () => new Promise((resolve) => (arrive = resolve)));
    clearPictures('studio');
    arrive(picture());
    await late;
    expect(['lamp', 'late', 'desk'].map((key) => !!keptPicture(key))).toEqual([false, false, true]);
  });
});
