import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { askClaudeOnce } from '../../claude/one-shot';
import * as credentials from '../../credentials';
import { checkedLines, type RecapChat, writeRecap } from './write';

const chat = (id: string, texts: string[], extra: Partial<RecapChat> = {}): RecapChat => ({
  chatId: id,
  subChatId: id,
  name: `Chat ${id}`,
  accountId: null,
  replies: texts.map((text, index) => ({ messageId: `${id}-${index + 1}`, text, failed: false })),
  messageId: `${id}-last`,
  ...extra,
});
const point = (text: string, n = 1, outcome: 'done' | 'problem' = 'done') => ({ n, outcome, text });
const told = (...input: Parameters<typeof checkedLines>) =>
  checkedLines(...input).map(({ kind, text, target }) => [
    kind,
    text,
    'messageId' in target && target.messageId,
  ]);

describe('checkedLines', () => {
  const page = chat('page', ['It took 4,350 ms.', 'Nine pages now load in 1.8 seconds.']);

  it('keeps true words, with numbers written another way, and links the reply they came from', () => {
    const points = [point('**9 pages** load in 1.8 seconds.', 2), point('It took 4350 ms.', 1)];
    expect(told(page, points)).toEqual([
      ['done', '9 pages load in 1.8 seconds.', 'page-2'],
      ['done', 'It took 4350 ms.', 'page-1'],
    ]);
  });

  const own = [['done', 'Nine pages now load in 1.8 seconds.', 'page-2']];
  it.each([
    ['a number nobody said', [point('Pages load in 2 seconds.')]],
    ['part of a decimal', [point('Pages load in 8 seconds.')]],
    ['one false point of two', [point('Pages load fast.'), point('All 40 tests pass.')]],
    ['a line too long to hear', [point('word '.repeat(60))]],
    ['an empty line', [point(' ')]],
    ['no line at all', []],
  ])('uses the chat’s own words over %s', (_case, points) => {
    expect(told(page, points)).toEqual(own);
  });

  it.each(['two', 'fifteen', 'forty-eight', 'a hundred', 'a dozen', 'three thousand', 'a million'])(
    'uses the chat’s own words over a number nobody said, in words: %s',
    (count) => {
      expect(told(page, [point(`All good on ${count} pages.`)])).toEqual(own);
    },
  );

  it.each([
    ['The balance is -5.', 'The balance is 5.', false],
    ['The balance is -$1,240.', 'The balance is $1240.', false],
    ['The balance is 5.', 'The balance is minus 5.', false],
    ['The balance is -5.', 'It stands at minus 5.', true],
    ['Pages 3-5 are done on 2026-12-23.', 'Pages 3 to 5 are done.', true],
    ['Table Café-5 is booked.', 'Table 5 is booked.', true],
  ])('minds a minus sign: from "%s", "%s" is kept: %s', (reply, text, isKept) => {
    const [line] = checkedLines(chat('bank', [reply]), [point(text)]);
    expect(line.text).toBe(isKept ? text : reply);
  });

  it('links the newest reply when told of one that does not exist, and tells two things at most', () => {
    const points = [point('Fast.', 9), point('Small.', 2), point('New.', 2)];
    expect(told(page, points)).toEqual([
      ['done', 'Fast.', 'page-2'],
      ['done', 'Small.', 'page-2'],
    ]);
  });

  it('never calls a turn that was cut off done, but does one that failed first and was fixed', () => {
    const [first, second] = page.replies;
    const cutOff = { ...page, replies: [first, { ...second, failed: true }] };
    expect(told(cutOff, [point('Pages load fast.', 2)])[0][0]).toBe('problem');
    expect(told(cutOff, [point('It was slow.', 1, 'problem')])).toEqual([
      ['problem', 'Nine pages now load in 1.8 seconds.', 'page-2'],
    ]);
    const fixed = { ...page, replies: [{ ...first, failed: true }, second] };
    expect(told(fixed, [point('Pages load fast.', 2)])[0][0]).toBe('done');
  });
});

describe('writeRecap', () => {
  type Sent = { id: number; name: string; replies: { n: number; text: string }[] }[];
  let sent: { login: string; chats: Sent }[];
  let answer: (chats: Sent) => object | null;
  const login = (token: string) => ({
    token,
    label: null,
    isApiKey: false,
    type: 'claude-code' as const,
  });
  const ask: typeof askClaudeOnce = async (credential, prompt) => {
    const chats: Sent = JSON.parse(await prompt);
    sent.push({ login: 'token' in credential ? `${credential.token}` : '', chats });
    const structured = answer(chats);
    return structured && { text: '', structured };
  };

  beforeEach(() => {
    sent = [];
    answer = (chats) => ({ chats: chats.map(({ id }) => ({ id, points: [point('All good.')] })) });
    vi.spyOn(credentials, 'getClaudeCodeTokenById').mockImplementation(async (id) =>
      login(`${id}`),
    );
    vi.spyOn(credentials, 'getDefaultCredentialForType').mockResolvedValue(login('default'));
  });
  afterEach(() => vi.restoreAllMocks());

  it('gives each Claude login only its own chats, and the default one the rest', async () => {
    const written = await writeRecap(
      [
        chat('a', ['A.'], { accountId: 'work' }),
        chat('b', ['B.'], { accountId: 'home' }),
        chat('c', ['C.'], { accountId: 'work' }),
        chat('codex', ['D.']),
      ],
      ask,
    );
    expect(sent.map((call) => [call.login, call.chats.map(({ name }) => name)])).toEqual([
      ['work', ['Chat a', 'Chat c']],
      ['home', ['Chat b']],
      ['default', ['Chat codex']],
    ]);
    expect([...written.keys()].sort()).toEqual(['a', 'b', 'c', 'codex']);
  });

  it('never sends the chats of a signed-out login to another one', async () => {
    vi.mocked(credentials.getClaudeCodeTokenById).mockResolvedValue({ ...login(''), token: null });
    await writeRecap([chat('a', ['A.'], { accountId: 'work' })], ask);
    expect(sent.map((call) => call.login)).toEqual(['null']);
    expect(credentials.getDefaultCredentialForType).not.toHaveBeenCalled();
  });

  it('makes one call when the default login is also a chat’s own', async () => {
    vi.mocked(credentials.getDefaultCredentialForType).mockResolvedValue(login('work'));
    await writeRecap([chat('a', ['A.'], { accountId: 'work' }), chat('codex', ['D.'])], ask);
    expect(sent.map((call) => call.chats.map(({ name }) => name))).toEqual([
      ['Chat a', 'Chat codex'],
    ]);
  });

  it('sends the end of the last three replies, and stops at 25 chats', async () => {
    const long = chat('long', ['one', 'two', 'three', `${'x'.repeat(5_000)} the end`]);
    const more = Array.from({ length: 30 }, (_, index) => chat(`m${index}`, ['Done.']));
    await writeRecap([long, ...more], ask);
    const [call] = sent;
    expect(call.chats).toHaveLength(25);
    const { replies } = call.chats[0];
    expect(replies.map(({ text }) => text.slice(-7))).toEqual(['two', 'three', 'the end']);
    expect(replies[2].text).toHaveLength(1_500);
  });

  it('leaves out a chat the answer skipped, an unknown one, and everything when it fails', async () => {
    const chats = [chat('a', ['A.']), chat('b', ['B.'])];
    answer = () => ({
      chats: [
        { id: 1, points: [point('B is ready.')] },
        { id: 7, points: [point('Not a chat.')] },
      ],
    });
    expect([...(await writeRecap(chats, ask)).keys()]).toEqual(['b']);
    answer = () => null;
    expect((await writeRecap(chats, ask)).size).toBe(0);
  });
});
