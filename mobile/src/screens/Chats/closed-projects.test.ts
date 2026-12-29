import { describe, expect, it } from 'vitest';
import type { KeyValue } from '../../lib/computer-store';
import { closedProjectsSaver, readClosedProjects, REMEMBERED, toggled } from './closed-projects';

function memory(): KeyValue & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
  };
}

describe('closed projects', () => {
  it('are remembered for each computer, and none are closed at first', async () => {
    const store = memory();
    const save = closedProjectsSaver(store, () => {});
    await save('mac', ['"stockroom"']);
    expect(await readClosedProjects(store, 'mac')).toEqual(['"stockroom"']);
    expect(await readClosedProjects(store, 'studio')).toEqual([]);
  });

  it('keeps the ones closed last when there are too many to store', async () => {
    const store = memory();
    const keys = Array.from({ length: REMEMBERED + 2 }, (_, index) => `p${index}`);
    await closedProjectsSaver(store, () => {})('mac', keys);
    expect(await readClosedProjects(store, 'mac')).toEqual(keys.slice(2));
  });

  it('are none again once the last one is opened', async () => {
    const store = memory();
    const save = closedProjectsSaver(store, () => {});
    await save('mac', ['"stockroom"', 'null']);
    expect(await readClosedProjects(store, 'mac')).toEqual(['"stockroom"', 'null']);
    await save('mac', []);
    expect(await readClosedProjects(store, 'mac')).toEqual([]);
  });

  it('tells of a failed save and still makes the next one', async () => {
    const store = memory();
    const { set } = store;
    const errors: string[] = [];
    const save = closedProjectsSaver(store, (error) => errors.push(error.message));
    store.set = async () => {
      throw new Error('locked');
    };
    await save('mac', ['a']);
    store.set = set;
    await save('mac', ['b']);
    expect(errors).toEqual(['locked']);
    expect(await readClosedProjects(store, 'mac')).toEqual(['b']);
  });
});

it('closes a project last in line, and opens it again', () => {
  expect(toggled(['a'], 'b')).toEqual(['a', 'b']);
  expect(toggled(['a', 'b'], 'a')).toEqual(['b']);
});
