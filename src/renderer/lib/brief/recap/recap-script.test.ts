import { expect, it } from 'vitest';
import type { RecapLine } from '../../../../shared/types/brief/recap';
import { splitSentences } from '../../../../shared/lib/voice';
import { keyAt, recapScript } from './recap-script';

const line = (key: string, kind: RecapLine['kind'], text: string): RecapLine => ({
  key,
  kind,
  text,
  chat: `Chat ${key}`,
  target: { chatId: key },
});

it('reads the panel top to bottom, and knows which row each sentence belongs to', () => {
  const script = recapScript({
    headline: 'Nothing is waiting for you. Three finished.',
    needs: [],
    lines: [
      line('a', 'done', 'It works. Not merged yet.'),
      line('b', 'problem', 'The upload failed.'),
      line('c', 'done', 'The page is faster.'),
    ],
    working: [{ key: 'w', title: 'Big move', detail: 'Working', target: null }],
  });

  expect(script.text.split('\n')).toEqual([
    'Nothing is waiting for you. Three finished.',
    'Hit a problem. Chat b: The upload failed.',
    'Done. Chat a: It works. Not merged yet.',
    'Chat c: The page is faster.',
    'Still working. Big move.',
  ]);
  const rows = Array.from({ length: 10 }, (_, sentence) => keyAt(script, sentence));
  expect(rows).toEqual([null, null, 'b', 'b', 'a', 'a', 'a', 'c', 'w', 'w']);
});

it('goes on after a question with unfinished code in it', () => {
  const ask = { key: 'n', chat: 'Shop', title: 'Run this?\n```\nnpm start' };
  const lines = [line('a', 'done', 'It works.')];
  const { text } = recapScript({ headline: 'Hello.', needs: [ask], lines, working: [] });
  expect(splitSentences(text).at(-1)).toBe('Chat a: It works.');
});

it('is not thrown off by a row with nothing to say aloud', () => {
  const chat = (key: string, title: string) => ({ key, title, detail: '', target: null });
  const working = [chat('a', 'Tests'), chat('b', '🚀'), chat('c', 'Big move')];
  const script = recapScript({ headline: 'Hello.', needs: [], lines: [], working });
  expect([1, 2, 3].map((sentence) => keyAt(script, sentence))).toEqual(['a', 'a', 'c']);
});
