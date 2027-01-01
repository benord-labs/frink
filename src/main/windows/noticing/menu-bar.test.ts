import { expect, it, vi } from 'vitest';
import type { SignLine } from './menu';
import { createEye } from './menu-bar';

type Picture = { name: string; isEmpty: () => boolean };
type Shown = { shows: string; tip: string; menu: SignLine[] };

const MENU: SignLine[] = [{ label: 'On', enabled: false }];

/** A menu bar of our own, with each eye that stands in it. */
function start({ isMissing = false } = {}) {
  const eyes = new Set<Shown>();
  const createTray = vi.fn((first: Picture) => {
    const eye: Shown = { shows: first.name, tip: '', menu: [] };
    eyes.add(eye);
    return {
      setImage: ({ name }: Picture) => void (eye.shows = name),
      setToolTip: (tip: string) => void (eye.tip = tip),
      setContextMenu: (menu: SignLine[]) => void (eye.menu = menu),
      destroy: () => void eyes.delete(eye),
    };
  });
  const menuBar = createEye({
    eye: (isReading) => ({ name: isReading ? 'open' : 'closed', isEmpty: () => isMissing }),
    createTray,
    buildMenu: (lines: SignLine[]) => lines,
  });
  return { menuBar, eyes, createTray };
}

it('shows one eye for as long as it is on, closed while it does not read', () => {
  const { menuBar, eyes, createTray } = start();
  menuBar.show({ isReading: true, tip: 'On', menu: MENU });
  expect([...eyes]).toEqual([{ shows: 'open', tip: 'On', menu: MENU }]);
  menuBar.show({ isReading: false, tip: 'Paused', menu: MENU });
  expect([...eyes]).toEqual([{ shows: 'closed', tip: 'Paused', menu: MENU }]);
  expect(createTray).toHaveBeenCalledOnce();
  menuBar.hide();
  expect([...eyes]).toEqual([]);
});

it('fails when its picture is missing, as nobody would see that it is on', () => {
  const { menuBar, eyes } = start({ isMissing: true });
  expect(() => menuBar.show({ isReading: true, tip: 'On', menu: MENU })).toThrow("can't be shown");
  expect([...eyes]).toEqual([]);
});
