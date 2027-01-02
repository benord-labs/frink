import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startBot, stopBot } from '../..';
import { limitsOf } from '../../allowed';
import { botRouter } from '../../../trpc/routers/bot';
import { readRoutines, saveMemory } from '../../store';
import { SHOP, TestHost } from '../../test-host';

// Which sites the owner's instructions keep the bot off, in whatever words they wrote them.

const caller = botRouter.createCaller({ getWindow: () => null });
const BAZAAR = 'https://www.bazaar.example';

let host: TestHost;

beforeEach(async () => {
  host = new TestHost();
  await startBot();
  await caller.home();
  await host.say('Check the lamp on shop.example and bazaar.example every day at 9');
});

afterEach(() => stopBot());

/** What the bot is told when it plans a task on a site; null when it may, or may once they say yes. */
async function refusalFor(site: string, id?: string): Promise<string | null> {
  const { content, isError } = await host.use('schedule', {
    ...(id && { id }),
    title: 'Lamp',
    instructions: 'Check the lamp.',
    when: { kind: 'repeat', cron: '0 9 * * *' },
    sites: [site],
  });
  const said = content.map(({ text }) => text).join('\n');
  return isError && !said.includes('takes the owner') ? said : null;
}

describe('the sites the instructions rule out', () => {
  it.each(['Finger weg von Basar', 'bazzar is a no go 4 me', 'バザールは使わないで'])(
    'are kept to in any language and with typos: %s',
    async (line) => {
      saveMemory(host.db, line);
      host.means = () => 'www.bazaar.example\n';
      expect(await refusalFor(BAZAAR)).toMatch(`rule out ${BAZAAR}`);
      expect(await refusalFor(SHOP)).toBeNull();
    },
  );

  it('leave a site open that they only limit', async () => {
    saveMemory(host.db, 'Never pay over 100 on Bazaar.');
    host.means = () => 'none';
    expect(await refusalFor(BAZAAR)).toBeNull();
  });

  it("cover a site's other countries, and not one whose name only looks alike", async () => {
    saveMemory(host.db, 'Basar nein danke');
    host.means = () => 'bazaar.com';
    expect(await refusalFor('https://www.bazaar.co.uk')).toMatch('rule out');
    await host.say('And on mybazaar.example');
    expect(await refusalFor('https://mybazaar.example')).toBeNull();
  });

  it('leave another site open that only has the name as a part', async () => {
    saveMemory(host.db, 'Keine Nachrichten');
    host.means = () => 'news.com';
    await host.say('And on news.bazaar.example and news.co.uk');
    expect(await refusalFor('https://news.bazaar.example')).toBeNull();
    expect(await refusalFor('https://news.co.uk')).toMatch('rule out');
  });

  it.each(['バザール.example', 'xn--wck8b5dzc.example'])(
    'are known by an address in another script: %s',
    async (address) => {
      saveMemory(host.db, 'あの店は使わないで');
      host.means = () => address;
      expect(await refusalFor('https://www.バザール.example')).toMatch('rule out');
    },
  );

  it('take part of a site for all of it, and lose no other line by it', async () => {
    saveMemory(host.db, 'Basar nein danke, und keine Flohmarkt-Gruppen');
    host.means = () => 'bazaar.example\nhttps://www.shop.example/groups';
    expect(await refusalFor(BAZAAR)).toMatch('rule out');
    expect(await refusalFor(SHOP)).toMatch('rule out');
  });

  it('leave the rest of a site open when they rule out one address of it', async () => {
    saveMemory(host.db, 'Lies nicht meine Mails im Laden');
    host.means = () => 'mail.shop.example';
    await host.say('And on mail.shop.example every day');
    expect(await refusalFor('https://mail.shop.example')).toMatch('rule out');
    expect(await refusalFor(SHOP)).toBeNull();
  });

  it('are kept to by a job that may open any site', async () => {
    saveMemory(host.db, 'Basar nein danke');
    host.means = () => 'bazaar.example';
    const job = { sites: 'any', sourceKind: 'routine', key: 'lamp' } as const;
    const { sites } = await limitsOf({ ...job, apps: [], onlyReads: false });
    if (!('except' in sites)) throw new Error('not any site');
    expect([BAZAAR, SHOP].map(sites.except)).toEqual([true, false]);
  });
});

describe('reading them', () => {
  it('happens once after each change, and never without need', async () => {
    host.means = () => 'none';
    expect(await refusalFor(SHOP)).toBeNull();
    saveMemory(host.db, 'Write short messages.');
    await host.say('Thanks, looks good');
    expect(host.readings).toEqual([]);
    await Promise.all([refusalFor(SHOP), refusalFor(SHOP)]);
    await refusalFor(SHOP);
    expect(host.readings).toEqual(['Write short messages.']);
    saveMemory(host.db, 'Write long messages.');
    await refusalFor(SHOP);
    expect(host.readings).toHaveLength(2);
  });

  it.each([null, 'Sure! They dislike bazaar.example.', ''])(
    'keeps off every site a line names while it gives no list: %s',
    async (answer) => {
      saveMemory(host.db, 'Bazaar: nein danke');
      host.means = () => answer;
      expect(await refusalFor(BAZAAR)).toMatch('rule out');
      expect(await refusalFor(SHOP)).toBeNull();
      host.means = () => 'none';
      expect(await refusalFor(BAZAAR)).toBeNull();
    },
  );

  it('does not let a slow answer about older instructions undo the newer ones', async () => {
    const slow = Promise.withResolvers<string>();
    saveMemory(host.db, 'Write short messages.');
    host.means = () => slow.promise;
    const first = refusalFor(SHOP);
    saveMemory(host.db, 'Basar nein danke');
    host.means = () => 'bazaar.example';
    await refusalFor(SHOP);
    slow.resolve('none');
    await first;
    host.means = () => null;
    expect(await refusalFor(BAZAAR)).toMatch('rule out');
  });

  it('shows the owner the sites, and none that were read from other words', async () => {
    const shown = async () => (await caller.home()).staysOff;
    saveMemory(host.db, 'Basar nein danke');
    host.means = () => 'bazaar.example';
    expect(await shown()).toEqual([]);
    await refusalFor(SHOP);
    expect(await shown()).toEqual(['bazaar.example']);
    saveMemory(host.db, 'Write short messages.');
    expect(await shown()).toEqual([]);
  });

  it('reads a line the bot saved for them at once, with no task in between', async () => {
    host.means = () => 'bazaar.example';
    await host.say('Basar nein danke');
    await host.use('remember', { text: 'Basar nein danke' });
    await expect.poll(async () => (await caller.home()).staysOff).toEqual(['bazaar.example']);
  });

  it('goes by what the owner added while it read the rest', async () => {
    const slow = Promise.withResolvers<string>();
    saveMemory(host.db, 'Write short messages.');
    host.means = (text) => (text.includes('Basar') ? 'bazaar.example' : slow.promise);
    const planned = refusalFor(BAZAAR);
    saveMemory(host.db, 'Write short messages.\nBasar nein danke');
    slow.resolve('none');
    expect(await planned).toMatch('rule out');
  });

  it('does not bring back a task the owner dropped while it waited', async () => {
    const when = { kind: 'repeat', cron: '0 8 * * *' };
    await host.use('schedule', { title: 'Lamps', instructions: 'Look.', when, sites: 'any' });
    const [{ id }] = readRoutines(host.db);
    const slow = Promise.withResolvers<string>();
    saveMemory(host.db, 'Write short messages.');
    host.means = () => slow.promise;
    const change = refusalFor(SHOP, id);
    await host.use('unschedule', { id });
    slow.resolve('none');
    expect(await change).toMatch('There is no task');
    expect(readRoutines(host.db)).toEqual([]);
  });

  it('keeps what it knew when a later line cannot be read', async () => {
    saveMemory(host.db, 'Basar nein danke');
    host.means = () => 'bazaar.example';
    await refusalFor(SHOP);
    saveMemory(host.db, 'Basar nein danke\nWrite short messages.');
    host.means = () => null;
    expect(await refusalFor(BAZAAR)).toMatch('rule out');
  });
});
