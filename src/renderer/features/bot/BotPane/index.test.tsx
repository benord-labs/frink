// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'jotai';
import { type ComponentProps, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOT_PANE_START, botPaneViewAtom } from '@/lib/bot/bot-chat';
import { appStore } from '@/lib/jotai-store';
import { BOT_REPLY_TIMES } from '../../../../shared/lib/bot/replies';
import { BOT_ITEM } from '@/lib/test-utils/bot-home';
import { BOT_PROFILE, type BotConnection, type BotTask } from '../../../../shared/types/bot';
import { BotPane } from './index';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../../lib/test-utils/fake-main');
  return installFakeMain();
});
main.answer = async () => null;

beforeEach(() => appStore.set(botPaneViewAtom, BOT_PANE_START));
afterEach(cleanup);

type PaneProps = ComponentProps<typeof BotPane>;

const TASK: BotTask = {
  id: 'task-1',
  title: 'Morning news',
  instructions: 'Tell me the news',
  when: { kind: 'repeat', cron: '0 8 * * *' },
  sites: [],
  appIds: [],
  isReminder: false,
  isOwn: false,
  nextAt: 1000,
  lastRunAt: null,
};

function Pane(props: Partial<PaneProps>) {
  const [profile, setProfile] = useState(BOT_PROFILE);
  return (
    <Provider store={appStore}>
      <BotPane
        profile={profile}
        mood="idle"
        items={[]}
        tasks={[]}
        now={0}
        trails={[]}
        files={[]}
        customize={null}
        instructions=""
        staysOff={[]}
        replyTimes={BOT_REPLY_TIMES}
        onReplyTimes={() => {}}
        asksToSend={false}
        onAsksToSend={() => {}}
        onOpenItem={() => {}}
        onStopTask={() => {}}
        onOpenFile={() => {}}
        onOpenPlace={() => {}}
        onInstructions={() => {}}
        always={[]}
        onAskFirst={() => {}}
        onTurnAppOff={() => {}}
        onProfile={setProfile}
        onClose={() => {}}
        {...props}
      />
    </Provider>
  );
}
const NOTION: BotConnection = {
  id: 'notion',
  kind: 'connector',
  name: 'Notion',
  icon: null,
  connected: false,
};
const NOTHING_YET = {
  signedInSites: null,
  connections: [],
  more: [],
  phonePaired: false,
  voiceReady: true,
};
const customizing = () => appStore.set(botPaneViewAtom, { ...BOT_PANE_START, tab: 'customize' });
const row = (name: string): HTMLElement => screen.getByRole('button', { name });

describe('BotPane', () => {
  it('shows one short line and no rows while there is nothing', () => {
    render(<Pane />);
    expect(screen.getByRole('tabpanel').textContent).toBe('Nothing yet');
  });

  it('stops something that is coming up from its row', () => {
    const onStopTask = vi.fn();
    render(<Pane tasks={[TASK]} onStopTask={onStopTask} />);
    fireEvent.click(row('Stop: Morning news'));
    expect(onStopTask).toHaveBeenCalledExactlyOnceWith(TASK);
  });

  it('renames on Enter, and Escape or an empty name keeps the old one', () => {
    render(<Pane />);
    const type = (value: string, key: string): void => {
      const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' });
      box.focus();
      fireEvent.change(box, { target: { value } });
      fireEvent.keyDown(box, { key });
    };
    const name = (): string =>
      screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value;
    type('  Momo ', 'Enter');
    expect(name()).toBe('Momo');
    type('Other', 'Escape');
    expect(name()).toBe('Momo');
    type('   ', 'Enter');
    expect(name()).toBe('Momo');
    expect(row('Say hi to Momo')).toBeTruthy();
  });

  it('shows what a task will do, word for word', () => {
    render(<Pane tasks={[TASK]} />);
    expect(screen.getByText('Tell me the news').hidden).toBe(true);
    fireEvent.click(row('Morning news'));
    expect(screen.getByText('Tell me the news').hidden).toBe(false);
  });

  it('says which ones the bot set for itself, and that one waits while it is held back', () => {
    const own = { ...TASK, title: 'Did the seller answer?', isOwn: true };
    const { rerender } = render(<Pane tasks={[own]} />);
    expect(screen.getByText('I set this myself')).toBeTruthy();
    expect(screen.queryByText('Waiting')).toBeNull();
    rerender(<Pane tasks={[own]} now={2000} />);
    expect(screen.getByText('Waiting')).toBeTruthy();
    rerender(<Pane tasks={[TASK]} now={2000} />);
    expect(screen.queryByText('I set this myself')).toBeNull();
    expect(screen.queryByText('Waiting')).toBeNull();
  });

  it('says when an answer goes that waits, and Next of any other job', () => {
    const beginsAt = new Date(2026, 5, 10, 9, 2).getTime();
    const job = { ...BOT_ITEM, state: 'queued' as const };
    render(
      <Pane
        items={[
          { ...job, id: 'a', beginsAt },
          { ...job, id: 'b' },
        ]}
      />,
    );
    expect(screen.getByText(/^Replies at 0?9:02/)).toBeTruthy();
    expect(screen.getByText('Next')).toBeTruthy();
  });

  it('says what a task waits for, and leaves news to the chat', () => {
    const news = { ...BOT_ITEM, isNews: true, state: 'done' as const, title: 'You sold a phone' };
    const whenSays = 'When Stockroom says: You bought a phone';
    const words = 'You bought a phone';
    const when = { kind: 'event', appId: 'stockroom', event: 'bought', words } as const;
    const { rerender } = render(<Pane items={[news]} />);
    expect(screen.getByRole('tabpanel').textContent).toBe('Nothing yet');
    const task = { ...TASK, title: 'Look up the price', when, whenSays, nextAt: null };
    rerender(<Pane items={[news]} tasks={[task]} />);
    expect(screen.getByText(whenSays)).toBeTruthy();
    expect(screen.queryByText('Paused')).toBeNull();
    expect(screen.queryByText('You sold a phone')).toBeNull();
  });

  it('keeps what failed or was dropped apart from what is done', () => {
    render(
      <Pane
        items={[
          { ...BOT_ITEM, id: 'a', title: 'Went well', state: 'done' },
          { ...BOT_ITEM, id: 'b', title: 'Went wrong', state: 'failed' },
          { ...BOT_ITEM, id: 'c', title: 'Said no', state: 'cancelled', said: 'no' },
        ]}
      />,
    );
    const group = (name: string) => screen.getByRole('region', { name }).textContent;
    expect(group('Done')).toContain('Went well');
    expect(group('Done')).not.toContain('Went wrong');
    expect(group('Not done')).toContain('Went wrong');
    expect(group('Not done')).toContain('Said no');
  });

  it('offers something to connect while nothing is connected, and the rest a press away', () => {
    customizing();
    const { rerender } = render(<Pane />);
    const rows = (): (string | null)[] =>
      Array.from(screen.getByRole('tabpanel').querySelectorAll('button'), (b) => b.textContent);
    expect(rows()).toEqual(['Character', 'Instructions', 'Replies']);
    rerender(<Pane customize={NOTHING_YET} />);
    expect(rows()).toContain('Connect an app');
    const onOpenPlace = vi.fn();
    const canva = { ...NOTION, id: 'canva', name: 'Canva' };
    rerender(
      <Pane
        customize={{ ...NOTHING_YET, connections: [NOTION], more: [canva] }}
        onOpenPlace={onOpenPlace}
      />,
    );
    expect(rows()).toEqual([
      'Browser',
      'Browser history',
      'NotionConnect',
      'Show more',
      'Character',
      'Instructions',
      'Replies',
      'Voice',
      'PhoneConnect',
    ]);
    fireEvent.click(row('Show more'));
    fireEvent.click(row('Canva Connect'));
    expect(onOpenPlace).toHaveBeenCalledExactlyOnceWith({ kind: 'connection', connection: canva });
    fireEvent.keyDown(row('Back'), { key: 'Escape' });
    expect(document.activeElement).toBe(row('Show more'));
  });

  it('keeps the pages it opened next to its browser', () => {
    customizing();
    render(<Pane customize={NOTHING_YET} />);
    fireEvent.click(screen.getByRole('button', { name: 'Browser history' }));
    expect(screen.getByRole('heading', { name: 'Browser history' })).toBeTruthy();
    expect(screen.getByText('Nothing yet')).toBeTruthy();
  });

  it('slides to the character, wears a pick at once, and Escape goes back to the row', () => {
    customizing();
    const { container } = render(<Pane />);
    fireEvent.click(row('Character'));
    expect(document.activeElement).toBe(row('Back'));
    fireEvent.click(screen.getByRole('radio', { name: 'Crown' }));
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Crown' }).checked).toBe(true);
    expect(container.querySelector('[data-mood="done"]')).not.toBeNull();
    fireEvent.keyDown(row('Back'), { key: 'Escape' });
    expect(document.activeElement).toBe(row('Character'));
  });

  it('sets when it answers people, and keeps the hours last shown while they are off', () => {
    customizing();
    const onReplyTimes = vi.fn();
    const { wait } = BOT_REPLY_TIMES;
    const { rerender } = render(<Pane onReplyTimes={onReplyTimes} />);
    fireEvent.click(row('Replies'));
    const longest = screen.getByRole('textbox', { name: 'Longest wait' });
    fireEvent.change(longest, { target: { value: '300' } });
    fireEvent.blur(longest);
    expect(onReplyTimes).toHaveBeenLastCalledWith({
      ...BOT_REPLY_TIMES,
      wait: { ...wait, to: 300 },
    });
    // Changed on the phone meanwhile
    const quiet = { from: '01:00', to: '10:00' };
    rerender(<Pane onReplyTimes={onReplyTimes} replyTimes={{ wait, quiet }} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Quiet hours' }));
    expect(onReplyTimes).toHaveBeenLastCalledWith({ wait, quiet: null });
    rerender(<Pane onReplyTimes={onReplyTimes} replyTimes={{ wait, quiet: null }} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Quiet hours' }));
    expect(onReplyTimes).toHaveBeenLastCalledWith({ wait, quiet });
  });

  it('has messages shown first only when the person turns it on', () => {
    customizing();
    const onAsksToSend = vi.fn();
    render(<Pane onAsksToSend={onAsksToSend} />);
    fireEvent.click(row('Replies'));
    const showFirst = screen.getByRole('switch', { name: 'Show me messages first' });
    expect(showFirst.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(showFirst);
    expect(onAsksToSend).toHaveBeenCalledWith(true);
  });

  it('comes back to the row it left, on the same tab, after a page took its place', () => {
    customizing();
    const { unmount } = render(<Pane customize={NOTHING_YET} />);
    fireEvent.click(row('Browser'));
    unmount();
    render(<Pane customize={NOTHING_YET} />);
    expect(document.activeElement).toBe(row('Browser'));
  });

  it('says in Instructions which sites it keeps off, once it knows', () => {
    appStore.set(botPaneViewAtom, { tab: 'customize', slide: 'instructions', row: null });
    const { rerender } = render(<Pane />);
    expect(screen.queryByText(/stays off/)).toBeNull();
    rerender(<Pane staysOff={['shop.example', 'bazaar.example']} />);
    expect(screen.getByText(/stays off shop.example, bazaar.example/)).toBeTruthy();
  });

  it('says in Instructions what needs no yes, and takes it back', () => {
    const onAskFirst = vi.fn();
    const app = {
      appId: 'stockroom',
      name: 'Stockroom',
      sites: ['https://shop.example'],
      why: 'List what you add',
    };
    appStore.set(botPaneViewAtom, { tab: 'customize', slide: 'instructions', row: null });
    render(<Pane always={[app]} onAskFirst={onAskFirst} />);
    expect(screen.getByText('Always do what Stockroom asks on shop.example.')).toBeTruthy();
    fireEvent.click(row('Ask me first for Stockroom'));
    expect(onAskFirst).toHaveBeenCalledExactlyOnceWith(app);
  });

  it('says there which pages an app reads by itself, and when it last did', () => {
    const app = { appId: 'stockroom', name: 'Stockroom', sites: ['https://shop.example'], why: '' };
    const reads = ['https://www.example.com'];
    appStore.set(botPaneViewAtom, { tab: 'customize', slide: 'instructions', row: null });
    const { rerender } = render(<Pane always={[{ ...app, reads, lastReadAt: null }]} />);
    expect(screen.getByText('Reads www.example.com.')).toBeTruthy();
    rerender(<Pane always={[{ ...app, reads, lastReadAt: Date.now() }]} />);
    expect(screen.getByText(/^Reads www\.example\.com\. Last: \d.*\.$/)).toBeTruthy();
  });

  it('says only that of an app that may do no more, and turns it off there', () => {
    const onTurnAppOff = vi.fn();
    const onAskFirst = vi.fn();
    const reads = ['https://www.example.com'];
    const app = { appId: 'stockroom', name: 'Stockroom', sites: [], why: '', reads };
    appStore.set(botPaneViewAtom, { tab: 'customize', slide: 'instructions', row: null });
    const always = [{ ...app, lastReadAt: Date.now(), onlyReads: true }];
    render(<Pane {...{ always, onAskFirst, onTurnAppOff }} />);
    expect(screen.getByText(/^Stockroom reads www\.example\.com\. Last: \d.*\.$/)).toBeTruthy();
    expect(screen.queryByText(/Always do what/)).toBeNull();
    fireEvent.click(row('Turn off Stockroom'));
    expect(onTurnAppOff).toHaveBeenCalledExactlyOnceWith(always[0]);
    expect(onAskFirst).not.toHaveBeenCalled();
  });
});
