// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Activity,
  NoticedPage,
  NoticedSwitch,
  WatchState,
} from '../../../../shared/types/noticed';
import { newTestQueryClient, renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { WhereWasI } from '..';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const at = (time: string): number => new Date(`2026-06-22T${time}:00`).getTime();
const VANS = { app: 'example.browser', name: 'Browser', site: 'vans.example' };

const van: Activity = {
  id: 'van',
  title: 'Hire a van, step 2 of 3',
  places: [VANS],
  from: at('11:45'),
  to: at('11:52'),
  isInFront: false,
  ended: 'unfinished',
  claims: [
    {
      says: 'It stopped at "Driving licence number".',
      because: [{ id: 7, at: at('11:49'), says: 'Driving licence number' }],
    },
  ],
  seen: [{ id: 6, at: at('11:45'), says: 'Saturday 27 June' }],
};
const news: Activity = {
  ...van,
  id: 'news',
  title: 'Front page',
  places: [{ ...VANS, site: 'news.example' }],
  ended: 'nothing open',
  claims: [],
  seen: [{ id: 3, at: at('10:03'), says: 'Ferry strike ends' }],
};

const PAGE: NoticedPage = {
  now: at('13:02'),
  activities: [news, van],
  gaps: [{ id: 9, from: at('12:05'), to: at('13:02'), gap: 'The Mac was locked' }],
  blocked: { apps: [{ id: 'example.notes', name: 'Notes' }], sites: [] },
};
const EMPTY: NoticedPage = { ...PAGE, activities: [], gaps: [], blocked: { apps: [], sites: [] } };
const ON: WatchState = { is: 'on', skips: null };

function open(state: WatchState | null, page: NoticedPage = PAGE, madeUpSpeed: number | null = 60) {
  const asked = vi.fn();
  const kept = newTestQueryClient();
  const known: NoticedSwitch = state && { state, madeUpSpeed };
  const live = { tell: (next = known): void => void next };
  const { unmount } = renderWithTrpc<unknown>(
    <WhereWasI onClose={vi.fn()} />,
    async ({ path, input }, tell) => {
      asked(path, input);
      if (path === 'noticed.switchLive') {
        live.tell = (next = known) => tell(next);
        live.tell();
        return new Promise(() => {});
      }
      if (path === 'noticed.page') return structuredClone(page);
      if (path === 'noticed.find')
        return [
          {
            id: 7,
            from: at('11:49'),
            to: at('11:52'),
            place: VANS,
            title: van.title,
            says: ['Driving licence number'],
          },
        ];
      return null;
    },
    kept,
  );
  return { asked, kept, live, unmount, user: userEvent.setup() };
}

const keptNames = (kept: ReturnType<typeof newTestQueryClient>): string =>
  JSON.stringify(
    kept
      .getQueryCache()
      .getAll()
      .map(({ queryKey }) => queryKey),
  );

const button = (name: string | RegExp) => screen.findByRole('button', { name });

describe('Where was I', () => {
  it('starts off, says so, and turns on with one press', async () => {
    const { asked, user } = open({ is: 'off' }, EMPTY);
    expect(await screen.findByRole('status')).toHaveTextContent('Off. Nothing is read.');
    expect(screen.queryByRole('button', { name: 'Forget' })).toBeNull();
    await user.click(await button('Turn on'));
    expect(asked).toHaveBeenCalledWith('noticed.turnOn', undefined);
  });

  it('turns off with one press, and says so when that failed', async () => {
    render(<Toaster />);
    const { asked, user } = open(ON);
    asked.mockImplementation((path) => {
      if (path === 'noticed.turnOff') throw new Error('broken');
    });
    await user.click(await button('Turn off'));
    expect(asked).toHaveBeenCalledWith('noticed.turnOff', undefined);
    expect(asked).not.toHaveBeenCalledWith('noticed.turnOn', undefined);
    expect(await screen.findByText(/That didn't work/)).toBeInTheDocument();
    expect(screen.getByText('broken')).toBeInTheDocument();
  });

  it('shows at once what was seen or forgotten elsewhere, as in the menu bar', async () => {
    const page = { ...PAGE };
    const { live } = open(ON, page);
    await screen.findByText(van.title);
    page.activities = [];
    live.tell();
    await waitFor(() => expect(screen.queryByText(van.title)).toBeNull());
  });

  it('says why something from the menu bar failed, and why it has nothing to show', async () => {
    const { live } = open({ is: 'off' }, EMPTY);
    await button('Turn on');
    expect(screen.queryByRole('alert')).toBeNull();
    live.tell({ state: { is: 'off' }, madeUpSpeed: 60, failed: 'The list is damaged.' });
    expect(await screen.findByRole('alert')).toHaveTextContent('The list is damaged.');
    cleanup();
    const next = open(ON);
    await screen.findByText(van.title);
    next.asked.mockImplementation((path) => {
      if (path === 'noticed.page') throw new Error('The day is unreadable.');
    });
    next.live.tell();
    expect(await screen.findByRole('alert')).toHaveTextContent('The day is unreadable.');
  });

  it('keeps nothing that was seen once it is closed', async () => {
    const { kept, unmount } = open(ON);
    await screen.findByText(van.title);
    expect(keptNames(kept)).toContain('page');
    unmount();
    await waitFor(() => expect(keptNames(kept)).not.toContain('page'));
  });

  it('says when the day is made up, and only then', async () => {
    open(ON);
    expect(await screen.findByText(/This is a made-up day/)).toBeInTheDocument();
    cleanup();
    open(ON, PAGE, null);
    await screen.findByText(van.title);
    expect(screen.queryByText(/This is a made-up day/)).toBeNull();
  });

  it('is not there in a Frink with nothing to notice with', async () => {
    const { asked } = open(null);
    await waitFor(() => expect(asked).toHaveBeenCalledWith('noticed.switchLive', undefined));
    expect(screen.queryByText('Where was I')).toBeNull();
  });

  it('puts what was left unfinished on top, and names what is not known', async () => {
    open(ON);
    await screen.findByText(van.title);
    const groups = screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'));
    expect(groups).toEqual([
      'Left open',
      'No sign of anything left open',
      'Nothing was read',
      'Never read',
    ]);
    expect(screen.getByText('The Mac was locked')).toBeInTheDocument();
  });

  it('does not say that what is still in front was left', async () => {
    const letter = { ...van, id: 'letter', title: 'Dear Mara', isInFront: true };
    open(ON, { ...PAGE, activities: [letter, van, news] });
    expect(await screen.findAllByText('Dear Mara')).toHaveLength(1);
    const [left, inFront] = screen.getAllByRole('region');
    expect(left).toHaveAccessibleName('Left open');
    expect(left).toHaveTextContent(van.title);
    expect(inFront).toHaveAccessibleName('In front now');
    expect(inFront).toHaveTextContent('Dear Mara');
  });

  it('opens a line on the words that show it', async () => {
    const { user } = open(ON);
    const line = await button(/Hire a van/);
    expect(line).toHaveAttribute('aria-expanded', 'false');
    expect(line).toHaveTextContent('vans.example · It stopped at "Driving licence number".');
    await user.click(line);
    const shows = within(line.closest('li') ?? line).getByRole('list');
    expect(shows).toHaveTextContent('Driving licence number');
  });

  it('keeps a line open when what is known about it changes', async () => {
    const page = { ...PAGE, activities: [news, { ...van, ended: 'nothing open' as const }] };
    const { kept, user } = open(ON, page);
    await user.click(await button(/Hire a van/));
    page.activities = [news, van];
    await kept.invalidateQueries();
    await screen.findByRole('region', { name: 'Left open' });
    expect(await button(/Hire a van/)).toHaveAttribute('aria-expanded', 'true');
    expect(await button(/Front page/)).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the place of someone who uses the keyboard', async () => {
    const page = { ...PAGE, activities: [news, { ...van, ended: 'nothing open' as const }] };
    const { live, user } = open({ is: 'off' }, page);
    (await button('Turn on')).focus();
    await user.keyboard('{Enter}');
    live.tell({ state: ON, madeUpSpeed: 60 });
    await button('Turn off');
    // Not on "Turn off", where a second Enter would undo the first.
    expect(screen.getByRole('status')).toHaveFocus();
    await user.tab();
    expect(await button('Forget')).toHaveFocus();

    (await button(/Hire a van/)).focus();
    page.activities = [news, van];
    live.tell({ state: ON, madeUpSpeed: 60 });
    await screen.findByRole('region', { name: 'Left open' });
    expect(await button(/Hire a van/)).toHaveFocus();
  });

  it('leaves the focus alone when nobody had it, or has it no longer', async () => {
    const { live } = open({ is: 'off' });
    const turnOn = await button('Turn on');
    turnOn.focus();
    turnOn.blur();
    live.tell({ state: ON, madeUpSpeed: 60 });
    await button('Turn off');
    expect(document.body).toHaveFocus();
  });

  it.each(['unknown', 'nothing open'] as const)(
    'shows five of the rest, and all on a press: %s',
    async (ended) => {
      const closed = Array.from({ length: 7 }, (_, n) => ({
        ...news,
        ended,
        id: `n${n}`,
        title: `Page ${n}`,
      }));
      const { user } = open(ON, { ...PAGE, activities: closed });
      await screen.findByText('Page 4');
      expect(screen.queryByText('Page 5')).toBeNull();
      await user.click(await button('Show 2 more'));
      expect(screen.getByText('Page 6')).toBeInTheDocument();
      await user.click(await button('Show fewer'));
      expect(screen.queryByText('Page 5')).toBeNull();
    },
  );

  it('shows everything that was left open', async () => {
    const left = Array.from({ length: 7 }, (_, n) => ({ ...van, id: `v${n}`, title: `Form ${n}` }));
    open(ON, { ...PAGE, activities: left });
    expect(await screen.findByText('Form 6')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Show/ })).toBeNull();
  });

  it('goes on with the clock when nothing new is seen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const page = { ...PAGE };
    open(ON, page);
    await screen.findByText(van.title);
    page.activities = [];
    await vi.advanceTimersByTimeAsync(60_000);
    await waitFor(() => expect(screen.queryByText(van.title)).toBeNull());
  });

  it('opens a line without a claim on what was seen', async () => {
    const { user } = open(ON);
    await user.click(await button(/Front page/));
    expect(screen.getByText('Ferry strike ends')).toBeInTheDocument();
  });

  it('refuses a site or a whole app from the line that shows it', async () => {
    const { asked, user } = open(ON);
    await user.click(await button(/Hire a van/));
    await user.click(await button('Never read vans.example'));
    expect(asked).toHaveBeenCalledWith('noticed.never', VANS);
    await user.click(await button('Never read Browser'));
    expect(asked).toHaveBeenCalledWith('noticed.never', { ...VANS, site: null });
  });

  it('takes a refusal back', async () => {
    const { asked, user } = open(ON);
    await user.click(await button('Allow again'));
    expect(asked).toHaveBeenCalledWith('noticed.allow', { app: 'example.notes' });
  });

  it('pauses and forgets by a length', async () => {
    const { asked, user } = open(ON);
    await user.click(await button('Forget'));
    await user.click(await screen.findByRole('menuitem', { name: 'The last 10 minutes' }));
    expect(asked).toHaveBeenCalledWith('noticed.forget', { length: 600_000 });
    await user.click(await button('Pause'));
    await user.click(await screen.findByRole('menuitem', { name: '1 hour' }));
    expect(asked).toHaveBeenCalledWith('noticed.pause', { length: 3_600_000 });
  });

  it('says why the window in front stays unread after forgetting', async () => {
    open({ is: 'on', skips: 'forgotten' });
    expect(await screen.findByRole('status')).toHaveTextContent('until you go to another one');
  });

  it('says the day of what was not today', async () => {
    const [evening, night] = [at('23:50'), new Date('2026-06-23T00:05:00').getTime()];
    open(
      { is: 'off' },
      {
        ...PAGE,
        now: night,
        activities: [{ ...van, to: evening }],
        gaps: [
          { id: 9, from: at('12:05'), to: at('13:02'), gap: 'The Mac was locked' },
          { id: 10, from: evening, to: night, gap: 'It was paused' },
        ],
      },
    );
    expect(await button(/Hire a van/)).toHaveTextContent(/Mon (11:50pm|23:50)$/);
    const times = [...document.querySelectorAll('time')].slice(1).map((time) => time.textContent);
    expect(times[0]).toMatch(/^Mon (12:05pm to 1:02pm|12:05 to 13:02)$/);
    expect(times[1]).toMatch(/^Mon (11:50pm to Tue 12:05am|23:50 to Tue 0?0:05)$/);
  });

  it('looks up words in place of the day', async () => {
    const { asked, user } = open(ON);
    await user.type(await screen.findByRole('searchbox'), 'licence');
    expect(await screen.findByText('Driving licence number')).toBeInTheDocument();
    expect(asked).toHaveBeenCalledWith('noticed.find', { query: 'licence' });
    expect(screen.queryByText('Left open')).toBeNull();
  });

  it('looks up no more than it is allowed to ask for', async () => {
    const { asked, user } = open(ON);
    await user.click(await screen.findByRole('searchbox'));
    await user.paste('x'.repeat(300));
    await waitFor(() =>
      expect(asked).toHaveBeenCalledWith('noticed.find', { query: 'x'.repeat(200) }),
    );
  });

  it('keeps what a search found no longer than it shows', async () => {
    const { kept, user } = open(ON);
    const box = await screen.findByRole('searchbox');
    await user.type(box, 'licence');
    await screen.findByText('Driving licence number');
    await user.clear(box);
    await screen.findByText('Left open');
    await waitFor(() => expect(keptNames(kept)).not.toContain('find'));
  });

  it('says why the bot can’t answer this', async () => {
    open(ON);
    expect(await screen.findByText(/thinks with an online model/)).toBeInTheDocument();
  });
});
