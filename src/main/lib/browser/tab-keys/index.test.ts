import { describe, expect, it } from 'vitest';
import type {
  BrowserController,
  BrowserPageState,
  BrowserTabKey,
} from '../../../../shared/types/browser';
import { stub } from '../test-stub';
import type { BrowserPage, BrowserSession } from '../types';
import { AGENT_HAS_PAGE_MESSAGE, pressTabKey } from './index';

/** A chat's tabs: closing the one shown shows the next, as the real session does. */
function tabs(ids: string[], controllers: Record<string, BrowserController> = {}) {
  const state = (id: string) =>
    stub<BrowserPageState>({ controller: controllers[id] ?? { kind: 'none' } });
  const moved: string[] = [];
  const fake = {
    moved,
    pages: ids.map((id) =>
      stub<BrowserPage>({
        id,
        state: () => state(id),
        goBack: () => void moved.push(`${id} back`),
        goForward: () => void moved.push(`${id} forward`),
      }),
    ),
    activePageId: ids[0] ?? null,
    selectPage: (id: string) => void (fake.activePageId = id),
    closePage: (id: string) => {
      fake.pages = fake.pages.filter((page) => page.id !== id);
      fake.activePageId = fake.pages[0]?.id ?? null;
    },
  };
  const press = async (key: BrowserTabKey) =>
    (await pressTabKey(stub<BrowserSession>(fake), key))?.id ?? null;
  return { fake, press };
}

describe('pressTabKey', () => {
  it('goes round the tabs both ways', async () => {
    const { press } = tabs(['p1', 'p2', 'p3']);
    const shown = [await press('previous'), await press('next'), await press('next')];
    expect(shown).toEqual(['p3', 'p1', 'p2']);
  });

  it('goes back and forward in the tab shown by the key before', async () => {
    const { fake, press } = tabs(['p1', 'p2']);
    for (const key of ['next', 'back', 'forward'] as const) await press(key);
    expect(fake.moved).toEqual(['p2 back', 'p2 forward']);
  });

  it('closes one tab a press, and does nothing once none is left', async () => {
    const { fake, press } = tabs(['p1', 'p2']);
    expect([await press('close'), await press('close')]).toEqual(['p2', null]);
    expect([await press('close'), await press('next')]).toEqual([null, null]);
    expect(fake.pages).toEqual([]);
  });

  it("refuses to close an agent's page, but closes one the person took over", async () => {
    const agent = { p1: { kind: 'agent', subChatId: 's1' } } as const;
    const held = tabs(['p1', 'p2'], agent);
    await expect(held.press('close')).rejects.toThrow(AGENT_HAS_PAGE_MESSAGE);
    expect(held.fake.pages).toHaveLength(2);
    const taken = tabs(['p1', 'p2'], { p1: { kind: 'human' } });
    expect(await taken.press('close')).toBe('p2');
  });
});
