import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Activity } from '../../../../shared/types/noticed';
import { play, type Session, sessionSchema } from '../replay';
import { type Gap, isLook, type Kept, type Look, type Part } from '../seen';
import { whatWasGoingOn } from './index';

const FOLDER = join(__dirname, '../sessions');
const read = (file: string): Session =>
  sessionSchema.parse(JSON.parse(readFileSync(join(FOLDER, `${file}.json`), 'utf8')));

function at(file: string, time: string): Activity[] {
  const session = read(file);
  return whatWasGoingOn(play(session, time).seen, new Date(`${session.day}T${time}`).getTime());
}

const clock = (time: number) => new Date(time).toTimeString().slice(0, 5);
const brief = (activities: Activity[], ended: Activity['ended']) =>
  activities
    .filter((each) => each.ended === ended)
    .map(({ title, claims }) => [title, clock(claims[0]!.because[0]!.at), claims[0]!.says]);

it('puts what was left on top after a morning of work, and says what may be open below it', () => {
  const all = at('a-whole-day', '13:02:30');
  expect(brief(all, 'unfinished')).toEqual([
    [
      'Hire a van, step 2 of 3',
      '11:50',
      'The last words typed were “Robin Vale”. Empty below it: “Driving licence number”.',
    ],
    [
      'Which weight for the autumn order?',
      '09:12',
      "The last words typed were “Hello, we'd like the 120 g for the big notebooks and”.",
    ],
  ]);
  // The box it names is part of what shows it.
  expect(all[0]!.claims[0]!.because.map(({ says }) => says)).toEqual([
    'Robin Vale',
    'Driving licence number',
  ]);
  expect(brief(all, 'unknown').map(([title, time]) => [title, time])).toEqual([
    ['Autumn range', '11:26'],
    ['Lina Moss', '11:52'],
    ['Sam Reed', '11:38'],
    ['Autumn prices', '10:33'],
  ]);
});

it('keeps what was left half typed above the small one that came last', () => {
  const all = at('last-was-the-small-one', '12:06:00');
  expect(all.map(({ title, ended }) => [title, ended])).toEqual([
    ['Toast, by Rosa', 'unfinished'],
    ['Rosa', 'unknown'],
    ['Parking permit, step 2 of 3', 'unknown'],
    ['Pictures', 'nothing open'],
  ]);
});

it('keeps the rest of the day in the order of time', () => {
  const rest = at('a-whole-day', '17:00:00').filter(({ ended }) => ended === 'nothing open');
  expect(rest.map(({ to }) => to)).toEqual(rest.map(({ to }) => to).sort((a, b) => b - a));
});

it('finds nothing left open in an hour without a task', () => {
  const all = at('nothing-in-particular', '21:00:00');
  expect(new Set(all.map(({ ended }) => ended))).toEqual(new Set(['nothing open']));
});

const START = Date.UTC(2026, 5, 22, 9);
const title = (text: string): Part => ({ role: 'title', text });
const text = (words: string): Part => ({ role: 'text', text: words });
const field = (words: string): Part => ({ role: 'field', text: words, hasFocus: true });
const hint = (words: string): Part => ({ role: 'hint', text: words });
const send: Part = { role: 'button', text: 'Senden' };

/** One look a minute, each a window and what is in it. */
function seen(...looks: [string, Part[], Partial<Look>?][]): Kept[] {
  const where = { app: 'example.unknown', name: 'Unknown', site: null, isPrivate: false };
  return looks.map(([window, parts, more]) => {
    const id = looks.findIndex((each) => each[1] === parts) + 1;
    return { id, at: START + id * 60_000, window, where, from: 'app', parts, ...more };
  });
}
const doing = (kept: Kept[]) => whatWasGoingOn(kept, START + 60 * 60_000);

const DRAFT = 'Dienstag passt mir gut, aber';
const empty = [title('Mara'), text('Mara: Dienstag?'), hint('Nachricht'), send];
const typing = [title('Mara'), text('Mara: Dienstag?'), field(DRAFT), send];
const elsewhere: [string, Part[]] = ['w9', [title('Musik'), { role: 'row', text: 'Lied 4' }]];

it('says a draft was left when the owner went to another window', () => {
  const [first] = doing(seen(['w1', empty], ['w1', typing], elsewhere));
  expect(first).toMatchObject({ title: 'Mara', ended: 'unfinished' });
  expect(first?.claims[0]).toEqual({
    says: `The last words typed were “${DRAFT}”.`,
    because: [{ id: 2, at: START + 120_000, says: DRAFT }],
  });
});

it.each<[string, Part[], Part[], Activity['ended']]>([
  ['typed in it', [hint('Text')], [field(DRAFT)], 'unfinished'],
  [
    'typed in it, with its grey text apart',
    [field(''), hint('Text')],
    [field(DRAFT)],
    'unfinished',
  ],
  ['a box came above it', [hint('Text')], [hint('An'), field(DRAFT)], 'unfinished'],
  ['a box came below it', [hint('Text')], [field(DRAFT), hint('An')], 'unfinished'],
  ['one of two it can be', [field('')], [field(''), field(DRAFT)], 'unknown'],
  ['what was sent is changed', [hint('Text')], [field(DRAFT), hint('Text')], 'unknown'],
  [
    'what was sent is changed, with its grey text apart',
    [field(''), hint('Text')],
    [field(DRAFT), field(''), hint('Text')],
    'unknown',
  ],
  [
    'what was sent is changed in its own box',
    [text(DRAFT), hint('Text')],
    [field(DRAFT)],
    'unknown',
  ],
  ['it, with the time', [text(`${DRAFT} 08:55`), hint('Text')], [field(DRAFT)], 'unknown'],
  [
    'it, in two lines',
    [text('Hello,'), text(DRAFT), hint('Text')],
    [field(`Hello,\n${DRAFT}`)],
    'unknown',
  ],
  ['a short word that is in a line', [text('Noor'), hint('Text')], [field('oo')], 'unfinished'],
  ['a short word that ends another', [text('Book'), hint('Text')], [field('ok')], 'unfinished'],
  ['a short word that ends one', [text('You: ok'), hint('Text')], [field('ok')], 'unknown'],
])('knows which box was empty before: %s', (_, before, after, ended) => {
  const [was, now] = [before, after].map((boxes) => [title('Mara'), ...boxes, send]);
  const [mara] = doing(seen(['w1', was!], ['w1', now!], elsewhere));
  expect(mara).toMatchObject({ title: 'Mara', ended });
});

it('keeps an answer that came after what was sent among what may be open', () => {
  const chat = (...lines: string[]): [string, Part[]] => [
    'w1',
    [title('Mara'), ...lines.map(text), hint('Nachricht'), send],
  ];
  const [mine, hers] = [`Ich: ${DRAFT}`, 'Mara: Gut. Um wie viel Uhr?'];
  const [mara] = doing(
    seen(['w1', empty], ['w1', typing], chat(mine), chat(mine, hers), elsewhere),
  );
  expect(mara).toMatchObject({ title: 'Mara', ended: 'unknown' });
  expect(mara?.claims[0]?.says).toContain(hers);
});

it('says what is still in front was not left, until something else is or nothing can be', () => {
  const inFront = (kept: Kept[]) => doing(kept).filter((each) => each.isInFront).length;
  const now = seen(['w1', empty], ['w1', typing]);
  expect(inFront(now)).toBe(1);
  for (const gap of ['locked', 'asleep', 'paused', 'off', 'not allowed'] as const) {
    const left: Kept[] = [...now, { id: 3, at: START + 180_000, gap }];
    // It can have been sent while it wasn't watching, and not while the Mac was locked.
    const ended = gap === 'paused' || gap === 'off' ? 'unknown' : 'unfinished';
    expect(doing(left)).toMatchObject([{ isInFront: false, ended }]);
    expect(inFront([...left, { ...now[1]!, id: 4, at: START + 240_000 }])).toBe(1);
  }
  expect(doing(seen(['w1', empty], ['w1', typing], elsewhere))).toMatchObject([
    { title: 'Mara', isInFront: false },
    { title: 'Musik', isInFront: true },
  ]);
});

describe('an app that never says where the cursor is', () => {
  const box = (words: string): Part => ({ role: 'field', text: words });
  const letter = (...words: string[]): [string, Part[]][] =>
    words.map((each) => ['w1', [title('Rowan'), box(each)]]);

  it('tells of a box with a text that got longer, and not that it was typed', () => {
    const [first] = doing(seen(...letter('Hi Rowan', 'Hi Rowan, and more'), elsewhere));
    expect(first).toMatchObject({ title: 'Rowan', ended: 'unknown' });
    expect(first?.claims[0]).toEqual({
      says: "The text in a box was getting longer, up to “Hi Rowan, and more”. This app doesn't show whether that was typed.",
      because: [{ id: 2, at: START + 120_000, says: 'Hi Rowan, and more' }],
    });
  });

  it.each<[string, [string, Part[]][]]>([
    ['that only stood there', letter('Hi Rowan')],
    ['with something else in it each time', letter('Page 3', 'Page 4', 'Search the whole shop')],
    [
      'while the cursor is somewhere else',
      [
        ['w1', [title('Rowan'), box('Hi Rowan'), { ...hint('Search'), hasFocus: true }]],
        ['w1', [title('Rowan'), box('Hi Rowan, and more'), { ...hint('Search'), hasFocus: true }]],
      ],
    ],
  ])('says nothing about a box %s', (_, looks) => {
    expect(doing(seen(...looks, elsewhere)).flatMap(({ claims }) => claims)).not.toContainEqual(
      expect.objectContaining({ says: expect.stringContaining('getting longer') }),
    );
  });
});

it('says where the typing stopped when what was added ends like what was there', () => {
  const [before, after] = ['Bitte Tee und', 'Bitte Tee und Milch und'];
  const [first] = doing(
    seen(['w1', [title('Mara'), field(before)]], ['w1', [title('Mara'), field(after)]], elsewhere),
  );
  expect(first?.claims[0]?.says).toBe(`The last words typed were “${after}”.`);
});

const draft: [string, Part[]][] = [
  ['w1', empty],
  ['w1', typing],
];

it.each<[string, Kept[]]>([
  ['its window closed', seen(...draft, [...elsewhere, { afterClosed: true }])],
  [
    'what came right after it was missed',
    [
      ...seen(...draft),
      { id: 3, at: START + 180_000, gap: 'missed' as const },
      ...seen(elsewhere).map((each) => ({ ...each, id: 4, at: START + 240_000 })),
    ],
  ],
  ['its window went on to another page', seen(...draft, ['w1', [title('Danke')]])],
  ['the words are gone', seen(...draft, ['w1', empty])],
  [
    'the words turn up in another window',
    seen(...draft, ['w2', [title('Entwürfe'), { role: 'row', text: `Mara | ${DRAFT}` }]]),
  ],
  [
    'the words are on the page, but the box is not',
    seen(...draft, ['w1', [title('Mara'), text('Mara: Dienstag?'), text(DRAFT)]]),
  ],
  [
    'the new line is about the words',
    seen(...draft, [
      'w1',
      [title('Mara'), text(`Geht nicht: ${DRAFT} ist zu lang`), hint('Nachricht')],
    ]),
  ],
  [
    'a line came under the words that went to the page',
    seen(...draft, [
      'w1',
      [title('Mara'), text(`Ich: ${DRAFT}`), text('Nicht zugestellt'), hint('Nachricht')],
    ]),
  ],
])("can't tell what became of a draft when %s", (_, kept) => {
  expect(doing(kept).find((each) => each.title === 'Mara')?.ended).toBe('unknown');
});

describe('a time when nothing was read', () => {
  const gap = (id: number, why: Gap['gap']): Kept => ({ id, at: START + id * 60_000, gap: why });
  const look = (id: number, ...[window, parts]: [string, Part[]]): Kept => ({
    ...seen([window, parts])[0]!,
    id,
    at: START + id * 60_000,
  });
  const left = seen(...draft);

  it('makes a draft unsure when it came before anything else was seen', () => {
    for (const gaps of [
      [gap(3, 'paused')],
      [gap(3, 'not allowed'), gap(4, 'paused'), gap(5, 'missed')],
      [gap(3, 'not allowed'), gap(4, 'missed')],
    ])
      expect(doing([...left, ...gaps, look(6, ...elsewhere)])[0]).toMatchObject({
        ended: 'unknown',
        claims: [
          {
            says: `The last words typed were “${DRAFT}”. What came right after it wasn't read, so what became of it wasn't seen.`,
          },
        ],
      });
  });

  it('is told beside a draft when it came later, and not when only one look was missed', () => {
    const later = (why: Gap['gap']) =>
      doing([...left, look(3, ...elsewhere), gap(4, why), look(5, ...elsewhere)])[0];
    for (const why of ['off', 'paused', 'crashed', 'forgotten', 'no permission'] as const)
      expect(later(why)).toMatchObject({
        ended: 'unfinished',
        claims: [
          {
            says: `The last words typed were “${DRAFT}”. Later there was a time when nothing was read.`,
          },
        ],
      });
    for (const why of ['missed', 'locked', 'asleep', 'not allowed'] as const)
      expect(later(why)?.claims[0]?.says).toBe(`The last words typed were “${DRAFT}”.`);
    const [since] = doing([gap(0, 'off'), ...left, look(3, ...elsewhere)]);
    expect(since?.claims[0]?.says).toBe(`The last words typed were “${DRAFT}”.`);
  });

  it('does not reach back from one missed look, also when the Mac is locked after it', () => {
    const gaps = [gap(4, 'missed'), gap(5, 'locked')];
    const [first] = doing([...left, look(3, ...elsewhere), ...gaps, look(6, ...elsewhere)]);
    expect(first?.claims[0]?.says).toBe(`The last words typed were “${DRAFT}”.`);
  });

  it('is over for a draft that is there again', () => {
    const again = doing([...left, gap(3, 'paused'), look(4, 'w1', typing), look(5, ...elsewhere)]);
    expect(again[0]).toMatchObject({
      ended: 'unfinished',
      claims: [{ says: `The last words typed were “${DRAFT}”.` }],
    });
  });
});

const LINES = Array.from({ length: 30 }, (_, index) => `const line${index} = ${index};`);

describe('words that left their box', () => {
  const chat = (...lines: string[]): Part[] => [
    title('Chat'),
    hint('Suche'),
    ...lines.map(text),
    hint('Nachricht'),
    send,
  ];
  const before = [title('Chat'), hint('Suche'), text('Mara: Dienstag?'), field(DRAFT), send];

  it.each<[string, string[], string]>([
    [
      'stand in a list of drafts',
      [`Entwurf: ${DRAFT}`, 'Jonas: bis morgen'],
      `is no longer in the box. The page had: “Entwurf: ${DRAFT}”, “Jonas: bis morgen”.`,
    ],
    [
      'did not arrive',
      ['Mara: Dienstag?', DRAFT, 'Nicht zugestellt'],
      'went from the box to the page. Under it: “Nicht zugestellt”.',
    ],
    [
      'did not arrive, in the same line',
      ['Mara: Dienstag?', `Nicht gesendet: ${DRAFT}`],
      `is no longer in the box. The page had: “Nicht gesendet: ${DRAFT}”.`,
    ],
    ['may have been sent', ['Mara: Dienstag?', DRAFT], 'went from the box to the page.'],
    [
      'are nowhere',
      ['Mara: Dienstag?'],
      "was in the box, and later it wasn't. Whether it was sent, saved or deleted wasn't seen.",
    ],
  ])('are never called done when they %s', (_, lines, says) => {
    const [first] = doing(seen(['w1', before], ['w1', chat(...lines)], elsewhere));
    expect(first?.ended).toBe('unknown');
    expect(first?.claims.map((each) => each.says)).toEqual([`“${DRAFT}” ${says}`]);
  });

  it('are looked for in the talk itself, under a list that shows them too', () => {
    const lines = [`Mara | ${DRAFT}`, 'Jonas | bis morgen', DRAFT, 'Nicht zugestellt'];
    const [first] = doing(seen(['w1', before], ['w1', chat(...lines)], elsewhere));
    expect(first?.claims[0]?.says).toMatch(/page\. Under it: “Nicht zugestellt”\.$/);
  });

  it('are told with the three lines right under them, and with what left the box before', () => {
    const after = [DRAFT, 'Heute', '9:01', 'Gelesen', 'Mara: gut', 'Mara: wann?'];
    const more = [title('Chat'), hint('Suche'), ...after.map(text), field('Um neun am See'), send];
    const end = chat(...after, 'Um neun am See');
    const [first] = doing(seen(['w1', before], ['w1', chat(...after)], ['w1', more], ['w1', end]));
    expect(first?.claims.map((each) => each.says)).toEqual([
      '“Um neun am See” went from the box to the page.',
      `“${DRAFT}” went from the box to the page. Under it: “Heute”, “9:01”, “Gelesen”.`,
    ]);
  });

  it('are not gone when the window was only read in part', () => {
    const cut: Part = { missing: 'unreadable' };
    const part = [title('Chat'), hint('Suche'), text('Mara: Dienstag?'), cut];
    const says = (...looks: Part[][]) =>
      doing(seen(...looks.map((each): [string, Part[]] => ['w1', each])))[0]!.claims[0]!.says;
    expect(says(before, part)).toBe(
      `“${DRAFT}” stood where the cursor was. Then the window went on to “Chat”, so what became of it wasn't seen.`,
    );
    expect(says(before, part, before)).toBe(`“${DRAFT}” stood where the cursor was.`);
    // Words that are on the page have left their box, however much of it was read.
    const went = `“${DRAFT}” went from the box to the page.`;
    expect(says(before, [title('Chat'), text(DRAFT), cut])).toBe(went);
    // And a later look at a part of the page takes nothing back.
    const failed = chat(DRAFT, 'Nicht zugestellt');
    expect(says(before, failed, part)).toBe(`${went} Under it: “Nicht zugestellt”.`);
  });

  it('are found by a few letters only when those are the whole line', () => {
    const ok = [title('Chat'), hint('Suche'), text('Mara: gut?'), field('ok'), send];
    const says = (...lines: string[]) =>
      doing(seen(['w1', ok], ['w1', chat('Mara: gut?', ...lines)]))[0]?.claims[0]?.says;
    expect(says('ok')).toBe('“ok” went from the box to the page.');
    expect(says('okay, bis dann')).toBe(
      '“ok” is no longer in the box. New in the window: “okay, bis dann”.',
    );
  });

  it('are told of a long letter too, if it was seen being written', () => {
    const letter = (...lines: string[]) => [
      title('Brief'),
      text('An Mara'),
      field([...LINES, ...lines].join('\n')),
      send,
    ];
    const gone = [title('Brief'), text('An Mara'), hint('Text'), send];
    const [written] = doing(
      seen(['w1', letter('Bis')], ['w1', letter('Bis Freitag')], ['w1', gone], elsewhere),
    );
    expect(written).toMatchObject({ title: 'Brief', ended: 'unknown' });
    expect(written?.claims[0]?.says).toMatch(/^“Bis Freitag” was in the box, and later it wasn't/);
  });

  it('tells what came under them later', () => {
    const [sent, failed] = [chat(DRAFT), chat(DRAFT, 'Nicht zugestellt')];
    const [first] = doing(seen(['w1', before], ['w1', sent], ['w1', failed], elsewhere));
    expect(first?.claims[0]?.says).toContain('Under it: “Nicht zugestellt”.');
  });

  describe('more than once to the same person', () => {
    type Sent = [words: string, atOnce: string[], later?: string[]];
    /** Each is typed, goes, and has more under it when the next one is typed. */
    const talk = (to: string, ...all: Sent[]): [string, Part[]][] => {
      const before: string[] = [`${to}: hallo`];
      return all.flatMap(([words, atOnce, later = atOnce]): [string, Part[]][] => {
        const page = (...rest: Part[]): Part[] => [title(to), ...before.map(text), ...rest, send];
        const looks: [string, Part[]][] = [
          ['chat', page(hint('Nachricht'))],
          ['chat', page(field(words))],
          ['chat', page(text(words), ...atOnce.map(text), hint('Nachricht'))],
        ];
        before.push(words, ...later);
        return [...looks, ['chat', page(hint('Nachricht'))]];
      });
    };
    const first = (...looks: [string, Part[]][]) => doing(seen(...looks, elsewhere))[0]!;
    const all = (...looks: [string, Part[]][]) => first(...looks).claims.map(({ says }) => says);
    const ok = ['Zugestellt'];
    const others = ['Ada', 'Cleo', 'Dov'].flatMap((to) => talk(to, [`Bis morgen, ${to}`, ok]));

    it('are each told with what stands under them, not under the next', () => {
      const went = 'went from the box to the page. Under it:';
      const failed = ['Nicht zugestellt'];
      expect(
        all(...talk('Kai', ['Gießt du?', failed, [...failed, 'Kai: hm?']], ['Bin weg', ok])),
      ).toEqual([
        `“Bin weg” ${went} “Zugestellt”.`,
        `“Gießt du?” ${went} “Nicht zugestellt”, “Kai: hm?”.`,
      ]);
      // Also one that nothing is odd about.
      expect(all(...talk('Kai', ['Gießt du?', [], ['Kai: ja']], ['Bin weg', ok]))).toContain(
        `“Gießt du?” ${went} “Kai: ja”.`,
      );
      // The same words again.
      expect(all(...talk('Kai', ['Gießt du?', failed], ['Gießt du?', ok]))).toEqual([
        `“Gießt du?” ${went} “Zugestellt”.`,
        `“Gießt du?” ${went} “Nicht zugestellt”.`,
      ]);
    });

    it('come first when one before the last left otherwise than most', () => {
      // Also when the next one was the same again.
      for (const next of ['Bin weg', 'Gießt du?']) {
        const kai = talk('Kai', ['Gießt du?', ['Nicht zugestellt']], [next, ok]);
        const found = first(...kai, ...others);
        expect(found.title).toBe('Kai');
        expect(found.claims[0]?.says).toContain('“Nicht zugestellt”');
      }
    });

    it('stay in the order of time when there is only an answer under one', () => {
      const kai = talk('Kai', ['Gießt du?', ok, [...ok, 'Kai: ja']], ['Bin weg', ok]);
      expect(first(...kai, ...others).title).toBe('Dov');
      const late = talk('Kai', ['Gießt du?', [], ['Kai: ja']], ['Bin weg', ok]);
      expect(first(...late, ...others).title).toBe('Dov');
    });
  });

  it('come first when they left otherwise than most in that app, and the newest first among others', () => {
    const talk = (to: string, under: string[], app = 'chat'): [string, Part[], Partial<Look>][] => {
      const where = { app, name: app, site: null };
      const words = `${DRAFT} ${to}`;
      const page = (...rest: Part[]): Part[] => [title(to), text(`${to}: Dienstag?`), ...rest];
      return [
        [app, page(field(words), send), { where }],
        [app, page(text(words), ...under.map(text), hint('Nachricht'), send), { where }],
      ];
    };
    const talks = [
      ...talk('Ada', ['Zugestellt 9:01']),
      ...talk('Ben', ['Nicht zugestellt']),
      ...talk('Cleo', ['Zugestellt 9:03']),
      ...talk('Dov', ['Zugestellt 9:12']),
    ];
    const names = (...looks: [string, Part[], Partial<Look>][]) =>
      doing(seen(...looks, elsewhere)).map((each) => each.title);
    expect(names(...talks)).toEqual(['Ben', 'Dov', 'Cleo', 'Ada', 'Musik']);
    // What is usual in one app says nothing about another.
    expect(names(...talks, ...talk('Eli', ['Zugestellt 9:20'], 'mail')).slice(0, 2)).toEqual([
      'Eli',
      'Ben',
    ]);
    // Two alike are no habit yet.
    expect(names(...talks.slice(0, 6))).toEqual(['Cleo', 'Ben', 'Ada', 'Musik']);
  });
});

it.each(['Rated 4/5', 'Rated 4.2/5', 'Page 1 of 9', 'Invoice of 3/12', 'Photo 2 / 8'])(
  'makes nothing of “%s” on a page with a box to search in',
  (line) => {
    const page = [title('Oak shelf'), text('A nice shelf'), text(line), hint('Search the shop')];
    expect(doing(seen(['w1', page], elsewhere)).map(({ ended }) => ended)).toEqual([
      'nothing open',
      'nothing open',
    ]);
  },
);

describe('words that are still in their box', () => {
  const link = (words: string): Part => ({ role: 'link', text: words });
  const shop = (...parts: Part[]) => [title('Shop'), link('Home'), ...parts];
  const ended = (...looks: [string, Part[]][]) => doing(seen(...looks, elsewhere))[0]?.ended;

  it('are only perhaps left when the page answered them, as a search does', () => {
    expect(
      ended(
        ['w1', shop(hint('Search'))],
        ['w1', shop(field('oak shelf'), text('41 results'), link('Oak shelf 80 cm'))],
        // The same number of lines again is no sign that it didn't.
        ['w1', shop(field('oak shelf'), text('40 results'), link('Oak shelf 80 cm'))],
      ),
    ).toBe('unknown');
    const found = (words: string, ...names: string[]) => shop(field(words), ...names.map(link));
    expect(
      ended(
        ['w1', shop(hint('Search'), link('Oak shelf'), link('Lamp'))],
        ['w1', found('oa', 'Oak shelf', 'Lamp')],
        ['w1', found('oak', 'Oak shelf')],
      ),
    ).toBe('unknown');
  });

  it('are left open with lines below the box that stay as they are', () => {
    const tip = text('Shift and Enter for a new line');
    expect(ended(['w1', [...empty, tip]], ['w1', [...typing, tip]])).toBe('unfinished');
  });

  it('are only perhaps left when they stood there from the start, as a name to sign in with', () => {
    const page = [title('Sign in'), text('Welcome back'), field('ida@example.com'), send];
    expect(ended(['w1', page])).toBe('unknown');
    // Another box was empty before, not this one.
    const other = [title('Sign in'), text('Welcome back'), field('ida'), hint('Code'), send];
    expect(
      ended(['w1', [...page.slice(0, 2), field('ola'), hint('Code'), send]], ['w1', other]),
    ).toBe('unknown');
  });

  it('come before what stood in a box from the start, also when that was later', () => {
    const page = [title('Sign in'), text('Welcome back'), field('ida@example.com'), send];
    const all = doing(seen(...draft, ['w2', page], elsewhere));
    expect(all.map((each) => each.title)).toEqual(['Mara', 'Sign in', 'Musik']);
  });

  it('are told with the boxes still empty below them, not with one above', () => {
    const form = (name: Part) => [
      title('Anmelden'),
      hint('Suche'),
      text('Kurs'),
      name,
      hint('Ort'),
      send,
    ];
    const [first] = doing(
      seen(['w1', form(hint('Name'))], ['w1', form(field('Jo Lind'))], elsewhere),
    );
    // Once, and not again as an empty box.
    expect(first?.claims.map((each) => each.says)).toEqual([
      'The last words typed were “Jo Lind”. Empty below it: “Ort”.',
    ]);
  });

  it('are not taken for a short word that is in another window too', () => {
    const ok = [title('Mara'), text('Mara: Dienstag?'), field('ok'), send];
    const other: [string, Part[]] = ['w2', [title('Jonas'), text('Jonas: alles ok')]];
    expect(ended(['w1', empty], ['w1', ok], other)).toBe('unfinished');
  });

  it('count also when another box was used after it', () => {
    const mail = (...boxes: Part[]) => [title('Mail'), ...boxes, send];
    const body = { role: 'field' as const, text: DRAFT };
    const [first] = doing(
      seen(
        ['w1', mail(hint('To'), hint('Text'))],
        ['w1', mail(hint('To'), field(DRAFT))],
        ['w1', mail(field('mara@example.com'), body)],
        elsewhere,
      ),
    );
    expect(first).toMatchObject({ ended: 'unfinished', claims: [{}, {}] });
  });
});

it('puts half-typed words above an empty box, also when both are in one window', () => {
  const other = [title('Jonas'), text('Jonas: bis morgen'), hint('Nachricht'), send];
  expect(
    doing(seen(['w1', typing], ['w1', other], elsewhere)).map((each) => [each.title, each.ended]),
  ).toEqual([
    ['Mara', 'unknown'],
    ['Jonas', 'unknown'],
    ['Musik', 'nothing open'],
  ]);
});

it('says that a line was growing in an app that names no boxes, and that it may be typed', () => {
  const bare = (...lines: string[]): Part[] => lines.map((words) => ({ text: words }));
  const kept = seen(
    ['w1', bare('Einkauf', 'Milch und zwei')],
    ['w1', bare('Einkauf', 'Milch und zwei Brote von')],
  );
  expect(doing(kept)[0]).toMatchObject({
    ended: 'unknown',
    claims: [{ because: [{ says: 'Milch und zwei Brote von' }] }],
  });
});

it("doesn't take a short word in someone else's line for the owner's own", () => {
  const ok = [title('Mara'), text('Mara: Dienstag?'), field('ok'), send];
  const after = [title('Mara'), text('Mara: alles ok'), hint('Nachricht'), send];
  expect(doing(seen(['w1', ok], ['w1', after]))[0]?.ended).toBe('unknown');
});

it("doesn't call words in a box above everything else unfinished: it may be for searching", () => {
  const search = [title('Suche'), field('regal eiche'), { role: 'link' as const, text: 'Regale' }];
  expect(doing(seen(['w1', search], elsewhere))[0]?.ended).toBe('unknown');
});

it('says where the typing stopped, also in the middle of a message', () => {
  const page = (words: string) => [
    title('Brief'),
    field(`Liebe Mara,\n${words}\nBis bald, Jo`),
    send,
  ];
  const kept = seen(['w1', page('Wir kommen')], ['w1', page('Wir kommen am Freitag mit')]);
  expect(doing(kept)[0]?.claims[0]?.says).toBe(
    'The last words typed were “Wir kommen am Freitag mit”.',
  );
});

const whole = (...lines: string[]): Part[] => [title('Datei'), field(lines.join('\n'))];

it.each<[string, Part[], Part[]]>([
  ['a long file', whole(...LINES), whole(...LINES.toSpliced(12, 1, 'const neu = 12;'))],
  ['a terminal', whole('$ npm test', 'läuft'), whole('$ npm test', 'läuft', '12 passed')],
  [
    'a long file beside other things',
    [text('Ordner'), ...whole(...LINES), send],
    [text('Ordner'), ...whole(...LINES, 'const neu = 30;'), send],
  ],
  [
    'a text that is only there in part',
    [title('Datei'), { ...field('Es war einmal ein Haus am See'), missing: 'cut' }, send],
    [title('Datei'), { ...field('Es war einmal ein altes Haus am See'), missing: 'cut' }, send],
  ],
])("doesn't call %s unfinished for having text in it, but says where it changed", (_, a, b) => {
  expect(doing(seen(['w1', a], elsewhere)).map(({ ended }) => ended)).not.toContain('unfinished');
  expect(doing(seen(['w1', a], elsewhere)).flatMap(({ claims }) => claims)).toEqual([]);
  const changed = doing(seen(['w1', a], ['w1', b], elsewhere))[0];
  expect(changed?.ended).toBe('unknown');
  expect(changed?.claims[0]?.says).toMatch(/^The last change ended at “/);
});

it("doesn't guess where a cut text changed when its end moved too", () => {
  const cut = (words: string): Part[] => [title('Datei'), { ...field(words), missing: 'cut' }];
  const kept = seen(
    ['w1', cut('Es war einmal ein Haus am See')],
    ['w1', cut('Es war einmal ein Haus im')],
  );
  expect(doing(kept).flatMap(({ claims }) => claims)).toEqual([]);
});

it('takes scrolling through a long text for no change', () => {
  const part = (from: number): Part[] => [
    title('Datei'),
    { ...field(LINES.slice(from, from + 12).join('\n')), missing: 'cut' },
  ];
  const all = doing(seen(['w1', part(0)], ['w1', part(9)], elsewhere));
  expect(all.flatMap(({ claims }) => claims)).toEqual([]);
});

it('keeps two documents with one name apart, and knows one that is opened again', () => {
  const plan = (words: string) => [title('Plan'), text(words)];
  const garden = plan('Beds along the south wall');
  const kept = seen(['w1', garden], ['w2', plan('Hire two people soon')], ['w3', [...garden]]);
  expect(doing(kept).map((each) => each.seen.map(({ id }) => id))).toEqual([[1, 3], [2]]);
});

it('asks no more of an app than an empty box, with or without grey words in it', () => {
  const asks = [title('Mara'), text('Mara: Dienstag?')];
  const search = hint('Suche');
  for (const box of [[field('')], [hint('Nachricht')], [field(''), hint('Nachricht')]])
    expect(doing(seen(['w1', [search, ...asks, ...box, send]], elsewhere))[0]).toMatchObject({
      ended: 'unknown',
      claims: [{ says: 'The box under “Mara: Dienstag?” was empty.' }],
    });
});

it('takes two names that begin alike in one window for two documents', () => {
  const kept = seen(
    ['w1', [title('Plan'), text('Beds along the south wall')]],
    ['w1', [title('Plan B'), text('Hire two people soon')]],
  );
  expect(doing(kept).map(({ title: name }) => name)).toEqual(['Plan B', 'Plan']);
});

it('names empty cells only in a column that was being filled', () => {
  const table = (...rows: string[]): Part[] => [
    title('Preise'),
    ...rows.map((words) => ({ role: 'row' as const, text: words })),
  ];
  const kept = seen(
    ['w1', table('Klein | 6 | ', 'Mittel | 7 | neu', 'Groß |  | ')],
    ['w1', table('Klein | 8 | ', 'Mittel | 7 | neu', 'Groß |  | ')],
  );
  expect(doing(kept)[0]).toMatchObject({
    ended: 'unknown',
    claims: [{ says: 'Still empty beside “Groß”, in a column that was being filled.' }],
  });
});

it('keeps replies that begin alike apart, but follows a message named after its text', () => {
  const reply = (to: string, words: string) => [title(to), text(`Frage von ${to}`), field(words)];
  const kept = seen(
    ['w1', reply('Mara', 'Hallo, vielen Dank für')],
    elsewhere,
    ['w1', reply('Jonas', 'Hallo, vielen Dank fürs')],
    ['w1', reply('Jonas, Freitag', 'Hallo, vielen Dank fürs Warten')],
  );
  expect(doing(kept)).toMatchObject([
    { title: 'Jonas, Freitag', seen: [{ id: 3 }, { id: 4 }] },
    { title: 'Mara', seen: [{ id: 1 }] },
    { title: 'Musik' },
  ]);
});

it('never reads a password box, and says that what came of it was not seen', () => {
  const ticket = at('paused-at-the-till', '17:00:00').find((each) => each.title === 'Your ticket');
  expect(ticket?.ended).toBe('unknown');
  expect(ticket?.claims[0]?.says).toContain('password box');
});

it('notices the cursor going to a password box when nothing else changes', () => {
  const page = (hasFocus: boolean): Part[] => [
    title('Konto'),
    text('Bitte anmelden'),
    { role: 'field', missing: 'password', hasFocus },
  ];
  const [first] = doing(seen(['w1', page(false)], ['w1', page(true)], elsewhere));
  expect(first).toMatchObject({ title: 'Konto', ended: 'unknown' });
});

it.each(readdirSync(FOLDER).map((file) => file.replace('.json', '')))(
  '%s: every line rests on looks that are there, and only quotes what they say',
  (file) => {
    const session = read(file);
    for (const { at: time } of session.questions) {
      const looks = new Map(play(session, time).seen.map((each) => [each.id, each]));
      for (const { claims, seen: moments } of at(file, time)) {
        expect(moments.length).toBeGreaterThan(0);
        for (const { says, because } of claims) {
          expect(because.length).toBeGreaterThan(0);
          const words = because.map(({ id }) => {
            const look = looks.get(id);
            return look && isLook(look) ? look.parts.map((part) => part.text ?? '').join('\n') : '';
          });
          for (const [, quoted = ''] of says.matchAll(/“([^”]*)”/g))
            expect(words.join('\n')).toContain(quoted);
        }
      }
    }
  },
);
