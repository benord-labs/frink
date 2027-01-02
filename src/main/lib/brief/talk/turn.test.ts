import { describe, expect, it } from 'vitest';
import { deadline, startTurn, step, TOO_LONG, type TurnEffect, type TurnEvent } from './turn';

/** A conversation with a clock moved by hand. */
function converse() {
  let now = 0;
  let turn = startTurn(now);
  let effects: TurnEffect[] = [];
  const send = (event: TurnEvent) => {
    const next = step(turn, event, now);
    turn = next.turn;
    effects.push(...next.effects);
  };
  const talk = {
    turn: () => turn,
    /** What has happened since this was last asked. */
    effects() {
      const all = effects;
      effects = [];
      return all;
    },
    send,
    /** Lets time pass, with a tick whenever one is due. */
    pass(ms: number) {
      const until = now + ms;
      for (let at = deadline(turn); at !== null && at <= until; at = deadline(turn)) {
        now = Math.max(now, at);
        send({ kind: 'tick' });
      }
      now = until;
    },
    /** The person says this, then stops. */
    says(text: string) {
      send({ kind: 'speech' });
      if (text) send({ kind: 'live', text });
      send({ kind: 'heard', text });
    },
    /** The brain answers with these sentences, and is done. */
    replies(...sentences: string[]) {
      for (const text of sentences) send({ kind: 'sentence', text });
      send({ kind: 'replied' });
    },
  };
  send({ kind: 'opened' });
  return talk;
}

const think = (text: string, unsure = false): TurnEffect => ({ kind: 'think', text, unsure });
const kinds = (effects: TurnEffect[]) => effects.map(({ kind }) => kind);

describe('a turn', () => {
  it('goes from listening to an answer that is heard, and back', () => {
    const talk = converse();
    talk.send({ kind: 'speech' });
    talk.send({ kind: 'live', text: 'what needs' });
    expect(talk.turn()).toMatchObject({
      phase: 'listening',
      caption: { who: 'you', text: 'what needs' },
    });
    talk.send({ kind: 'heard', text: 'What needs me?' });
    expect(talk.turn().phase).toBe('thinking');
    talk.replies('Two chats need you.', 'Payments asks which database.');
    talk.send({ kind: 'saying', text: 'Payments asks which database.' });
    expect(talk.turn()).toMatchObject({
      phase: 'speaking',
      caption: { who: 'frink', text: 'Payments asks which database.' },
    });
    talk.send({ kind: 'said' });
    expect(talk.turn().phase).toBe('listening');
    expect(kinds(talk.effects())).toEqual(['think', 'say', 'say']);
  });

  it('thinks again when the first sentence is heard before the rest is written', () => {
    const talk = converse();
    talk.says('What needs me?');
    talk.send({ kind: 'sentence', text: 'Two chats need you.' });
    talk.send({ kind: 'said' });
    expect(talk.turn().phase).toBe('thinking');
  });

  it('joins a second thought to the first while nothing has been answered', () => {
    const talk = converse();
    talk.says('Tell payments');
    talk.says('to use Postgres');
    expect(talk.effects()).toEqual([
      think('Tell payments'),
      { kind: 'drop' },
      think('Tell payments\nto use Postgres'),
    ]);
  });

  it('finishes what it is doing before answering what was said meanwhile', () => {
    const talk = converse();
    talk.says('Tell payments Postgres');
    talk.send({ kind: 'tool', doing: null, acted: true });
    talk.says('And what is search doing?');
    talk.send({ kind: 'sentence', text: 'Going in a moment.' });
    expect(kinds(talk.effects())).toEqual(['think']);
    talk.send({ kind: 'replied' });
    expect(talk.effects()).toEqual([think('And what is search doing?')]);
  });

  it('ends when the person says goodbye', () => {
    const talk = converse();
    talk.says("That's all, thanks.");
    expect(talk.effects()).toEqual([{ kind: 'end' }]);
    talk.says('Hello?');
    expect(talk.turn().phase).toBe('ended');
  });
});

describe('being interrupted', () => {
  const speaking = (sentence = 'The search chat is still running its tests.') => {
    const talk = converse();
    talk.says('What is going on?');
    talk.replies(sentence);
    talk.effects();
    return talk;
  };

  it('holds its sentence at the first sound and gives way to real words', () => {
    const talk = speaking();
    talk.send({ kind: 'speech' });
    expect(talk.turn().phase).toBe('paused');
    talk.pass(400);
    expect(kinds(talk.effects())).toEqual(['hurry']);
    talk.send({ kind: 'live', text: 'what about payments' });
    expect(kinds(talk.effects())).toEqual(['hush']);
    talk.send({ kind: 'heard', text: 'What about payments?' });
    expect(talk.effects()).toEqual([think('What about payments?')]);
  });

  it.each([
    ['a cough', ''],
    ['a listening noise', 'Mm-hm, right.'],
    ['its own voice', 'still running its tests'],
  ])('carries on after %s', (_what, text) => {
    const talk = speaking();
    talk.says(text);
    expect(talk.turn().phase).toBe('speaking');
    expect(kinds(talk.effects())).toEqual([]);
  });

  it('knows its own voice in a long answer that is written ahead of what is heard', () => {
    const talk = converse();
    talk.says('What is going on?');
    const first = 'The search chat still runs its slow tests.';
    talk.replies(first, 'Docs is done.', 'Login is idle.', 'Nothing failed.', 'That is all.');
    talk.send({ kind: 'saying', text: first });
    talk.effects();
    talk.says('chat still runs its slow tests');
    expect(talk.effects()).toEqual([]);
    expect(talk.turn().phase).toBe('speaking');
  });

  it('carries on by itself when a sound never becomes words', () => {
    const talk = speaking();
    talk.send({ kind: 'speech' });
    talk.pass(1_600);
    expect(talk.turn().phase).toBe('speaking');
  });

  it('takes a short word as an answer to its own question', () => {
    const talk = speaking('Shall I open it?');
    talk.says('Yes.');
    expect(talk.effects()).toContainEqual(think('Yes.'));
  });

  it('only stops talking on "stop", and on the line being pressed', () => {
    const talk = speaking();
    talk.says('Stop.');
    expect(kinds(talk.effects())).toEqual(['hush']);
    expect(talk.turn().phase).toBe('listening');

    const other = speaking();
    other.send({ kind: 'press' });
    expect(kinds(other.effects())).toEqual(['hush']);
  });

  it('stops listening to itself after hearing its own voice twice', () => {
    const talk = speaking();
    talk.says('still running its tests');
    talk.says('is still running its tests');
    expect(kinds(talk.effects())).toEqual(['deaf']);
    talk.says('Something it can no longer trust');
    expect(talk.turn().phase).toBe('speaking');
    talk.send({ kind: 'said' });
    talk.pass(1_000);
    talk.says('What needs me?');
    expect(talk.turn().phase).toBe('thinking');
  });

  it('still hears a prompt yes after it has learnt to ignore itself', () => {
    const talk = speaking();
    talk.says('still running its tests');
    talk.says('is still running its tests');
    talk.send({ kind: 'said' });
    const question = 'Hold off until Monday. Send it?';
    talk.send({ kind: 'ask', ask: 'send', question });
    talk.send({ kind: 'saying', text: question });
    talk.send({ kind: 'said' });
    talk.pass(200);
    talk.effects();
    talk.says('Yes.');
    expect(talk.effects()).toEqual([{ kind: 'answer', yes: true, lapsed: false }]);
  });
});

describe('taking back', () => {
  it('undoes at once, before the person has finished, and only once', () => {
    const talk = converse();
    talk.send({ kind: 'held', held: true });
    talk.send({ kind: 'speech' });
    talk.send({ kind: 'live', text: 'no wait' });
    expect(kinds(talk.effects())).toEqual(['takeBack']);
    talk.send({ kind: 'held', held: false });
    talk.send({ kind: 'heard', text: 'No, wait!' });
    expect(kinds(talk.effects())).toEqual([]);
  });

  it('answers once when it is too late, though the message has not arrived yet', () => {
    const talk = converse();
    talk.send({ kind: 'held', held: true });
    talk.send({ kind: 'speech' });
    talk.send({ kind: 'live', text: 'undo that' });
    talk.send({ kind: 'live', text: 'undo that please' });
    talk.send({ kind: 'heard', text: 'Undo that, please.' });
    expect(kinds(talk.effects())).toEqual(['takeBack']);
  });

  it('waits for the end of "stop", which may go on to name a chat', () => {
    const talk = converse();
    talk.send({ kind: 'held', held: true });
    talk.send({ kind: 'speech' });
    talk.send({ kind: 'live', text: 'stop' });
    expect(kinds(talk.effects())).toEqual([]);
    talk.send({ kind: 'heard', text: 'Stop the search one.' });
    expect(talk.effects()).toEqual([think('Stop the search one.')]);
  });
});

describe('a quick answer', () => {
  const asked = (question: string) => {
    const talk = converse();
    talk.says('What needs me?');
    talk.replies(question);
    talk.send({ kind: 'said' });
    talk.effects();
    return talk;
  };

  it('counts, though Frink has just said the same word', () => {
    const talk = asked('Payments needs you: Postgres or SQLite?');
    talk.pass(500);
    talk.says('SQLite.');
    expect(talk.effects()).toEqual([think('SQLite.')]);
  });

  it('is never lost, only doubted, when it repeats the end of the question at once', () => {
    const talk = asked('Payments needs you: Postgres or SQLite?');
    talk.pass(300);
    talk.says('SQLite.');
    expect(talk.effects()).toEqual([think('SQLite.', true)]);
    // Doubted along with what they add to it, and no longer than that.
    talk.says('For payments.');
    expect(talk.effects().at(-1)).toEqual(think('SQLite.\nFor payments.', true));
    talk.replies('Okay.');
    talk.send({ kind: 'said' });
    talk.pass(1_000);
    talk.says('What needs me?');
    expect(talk.effects().at(-1)).toEqual(think('What needs me?'));
  });

  it('is taken over the question when a chat offers it, and is Frink’s own voice otherwise', () => {
    const talk = converse();
    talk.says('What needs me?');
    talk.replies('Payments asks Postgres or SQLite?');
    talk.effects();
    talk.says('Payments asks');
    expect(talk.turn().phase).toBe('speaking');
    talk.send({ kind: 'speech' });
    talk.send({ kind: 'live', text: 'Postgres' });
    talk.send({ kind: 'heard', text: 'Postgres.', isOption: true });
    expect(talk.effects()).toEqual([{ kind: 'hush' }, think('Postgres.', true)]);
  });

  it('is only the last of Frink’s sentence when nothing was asked', () => {
    const talk = asked('Search has finished its tests.');
    talk.pass(300);
    talk.says('its tests');
    expect(talk.effects()).toEqual([]);
  });
});

describe('an open question', () => {
  const asking = () => {
    const talk = converse();
    const question = 'To Payments: Use Postgres. Send it?';
    talk.says('Tell payments what you think.');
    talk.send({ kind: 'ask', ask: 'send', question });
    talk.send({ kind: 'saying', text: question });
    talk.send({ kind: 'replied' });
    talk.effects();
    return talk;
  };
  /** The same, once they have heard it. */
  const heard = () => {
    const talk = asking();
    talk.send({ kind: 'said' });
    talk.pass(1_000);
    return talk;
  };

  it.each([
    ['Yes, please.', true],
    ["No, don't.", false],
  ])('hears %j as %s at once', (text, yes) => {
    const talk = heard();
    talk.says(text);
    expect(talk.effects()).toEqual([{ kind: 'answer', yes, lapsed: false }]);
  });

  const works = 'Yes, that works for me.';
  const toRead = (text: string): TurnEffect => ({ kind: 'readAnswer', text });
  const answer = (yes: boolean | null): TurnEffect => ({ kind: 'answer', yes, lapsed: false });

  it.each([true, false])('waits for other words to be read, then takes them as %s', (yes) => {
    const talk = heard();
    talk.says(works);
    expect(talk.effects()).toEqual([toRead(works)]);
    expect(talk.turn()).toMatchObject({ phase: 'thinking', ask: { kind: 'send' } });
    talk.send({ kind: 'read', text: works, yes });
    expect(talk.effects()).toEqual([answer(yes)]);
    expect(talk.turn()).toMatchObject({ phase: 'listening', ask: null, reading: null });
  });

  it('answers words that were read as no answer, and passes the question over', () => {
    const talk = heard();
    talk.says('What does search say?');
    talk.send({ kind: 'read', text: 'What does search say?', yes: null });
    expect(talk.effects()).toEqual([
      toRead('What does search say?'),
      answer(null),
      think('What does search say?'),
    ]);
  });

  it('reads again with what they add, and lets go of the first reading', () => {
    const talk = heard();
    talk.says(works);
    talk.says('But only on Monday.');
    talk.effects();
    talk.send({ kind: 'read', text: works, yes: true });
    expect(talk.effects()).toEqual([]);
    const both = `${works}\nBut only on Monday.`;
    talk.send({ kind: 'read', text: both, yes: null });
    expect(talk.effects()).toEqual([answer(null), think(both)]);
  });

  it('is not sent on a yes while they are speaking again', () => {
    const talk = heard();
    talk.says(works);
    talk.send({ kind: 'speech' });
    talk.send({ kind: 'read', text: works, yes: true });
    expect(talk.effects()).toEqual([toRead(works)]);
    talk.send({ kind: 'heard', text: 'No, wait.' });
    expect(talk.effects()).toEqual([answer(false)]);
    talk.pass(60_000);
    expect(kinds(talk.effects())).not.toContain('answer');
  });

  it('goes by the reading after all when that sound had no words in it', () => {
    const talk = heard();
    talk.says(works);
    talk.send({ kind: 'speech' });
    talk.send({ kind: 'read', text: works, yes: true });
    talk.send({ kind: 'heard', text: '' });
    expect(talk.effects()).toEqual([toRead(works), answer(true)]);
  });

  it('reads a plain yes together with what came before it', () => {
    const talk = heard();
    talk.says('Not to search, only to payments.');
    talk.says('Yes.');
    expect(talk.effects().at(-1)).toEqual(toRead('Not to search, only to payments.\nYes.'));
  });

  it.each(['settled', 'press'] as const)('drops the reading on %s', (kind) => {
    const talk = heard();
    talk.says(works);
    talk.send({ kind });
    talk.effects();
    talk.send({ kind: 'read', text: works, yes: true });
    expect(talk.effects()).toEqual([]);
    expect(talk.turn().phase).toBe('listening');
  });

  it('takes nothing said to one question for an answer to the next', () => {
    const talk = heard();
    talk.says(works);
    talk.send({ kind: 'ask', ask: 'send', question: 'To Search: Ship it. Send it?' });
    talk.send({ kind: 'said' });
    talk.pass(1_000);
    talk.effects();
    talk.send({ kind: 'read', text: works, yes: true });
    expect(talk.effects()).toEqual([]);
    talk.says('Yes.');
    expect(talk.effects()).toEqual([answer(true)]);
  });

  it('passes the question over when no reading ever comes', () => {
    const talk = heard();
    talk.says(works);
    talk.effects();
    talk.pass(20_000);
    expect(talk.effects()).toEqual([answer(null), think(works)]);
  });

  it('never takes its own question, heard late, for an answer', () => {
    const talk = heard();
    const { question = '' } = talk.turn().ask ?? {};
    talk.says(question.replace(/ Send it\?$/, ''));
    expect(kinds(talk.effects())).toEqual(['answer', 'think']);
    expect(talk.turn().ask).toBeNull();
  });

  it('does not read words begun before the question was heard', () => {
    const talk = asking();
    talk.send({ kind: 'speech' });
    talk.send({ kind: 'said' });
    talk.send({ kind: 'heard', text: 'And look at billing as well.' });
    expect(kinds(talk.effects())).not.toContain('readAnswer');
  });

  it.each(['No.', 'Don’t send it.', 'No, wait.'])(
    'hears %j as its answer, and leaves what is already on its way alone',
    (text) => {
      const talk = asking();
      talk.send({ kind: 'held', held: true });
      talk.send({ kind: 'said' });
      talk.pass(1_000);
      talk.says(text);
      expect(talk.effects()).toEqual([{ kind: 'answer', yes: false, lapsed: false }]);
    },
  );

  it('still takes back what is on its way when that is what they ask', () => {
    const talk = asking();
    talk.send({ kind: 'held', held: true });
    talk.send({ kind: 'said' });
    talk.pass(1_000);
    talk.says('Undo that.');
    expect(talk.effects()[0]).toEqual({ kind: 'takeBack' });
    expect(talk.turn().ask).not.toBeNull();
  });

  it('never takes its own "send it" as the yes', () => {
    const talk = asking();
    talk.says('Send it.');
    expect(kinds(talk.effects())).not.toContain('answer');
    expect(talk.turn().ask).not.toBeNull();
  });

  it.each(['Okay.', 'Do it.', 'No.'])(
    'is not answered by %j, begun before it was asked',
    (text) => {
      const talk = converse();
      talk.says('Tell payments what you think.');
      talk.send({ kind: 'speech' });
      const question = 'To Payments: Use Postgres. Send it?';
      talk.send({ kind: 'ask', ask: 'send', question });
      talk.send({ kind: 'saying', text: question });
      talk.effects();
      talk.send({ kind: 'live', text });
      talk.send({ kind: 'heard', text });
      expect(talk.turn()).toMatchObject({ phase: 'speaking', ask: { question } });
      expect(talk.effects()).toEqual([]);
    },
  );

  it.each([300, 2_000])(
    'is not answered by a yes begun %i ms in, only by one begun after its end',
    (ms) => {
      const talk = asking();
      talk.pass(ms);
      talk.send({ kind: 'speech' });
      talk.send({ kind: 'said' });
      talk.send({ kind: 'heard', text: 'Yes.' });
      expect(talk.effects()).toEqual([]);
      talk.pass(1_000);
      talk.says('Yes.');
      expect(talk.effects()).toEqual([{ kind: 'answer', yes: true, lapsed: false }]);
    },
  );

  it('has been heard once Frink goes on to its next sentence', () => {
    const talk = asking();
    talk.send({ kind: 'line', text: 'Search finished.' });
    talk.send({ kind: 'saying', text: 'Search finished.' });
    talk.says('Yes.');
    expect(talk.effects()).toContainEqual({ kind: 'answer', yes: true, lapsed: false });
  });

  it('is not answered by a yes when it was cut off before it was heard', () => {
    const talk = converse();
    talk.says('Tell payments what you think.');
    talk.send({ kind: 'held', held: true });
    talk.send({ kind: 'sentence', text: 'I will ask payments.' });
    talk.send({ kind: 'saying', text: 'I will ask payments.' });
    talk.send({ kind: 'ask', ask: 'send', question: 'Send it?' });
    talk.says('Undo that.');
    talk.send({ kind: 'line', text: 'Taken back.' });
    talk.send({ kind: 'saying', text: 'Taken back.' });
    talk.send({ kind: 'said' });
    talk.pass(1_000);
    talk.effects();
    talk.says('Okay.');
    expect(kinds(talk.effects())).not.toContain('answer');
  });

  it('stays open through a listening noise', () => {
    const talk = asking();
    talk.says('Mm-hm.');
    talk.send({ kind: 'said' });
    talk.pass(1_000);
    talk.says('Um.');
    expect(talk.effects()).toEqual([]);
    expect(talk.turn().ask).not.toBeNull();
  });

  it('is settled before what they added meanwhile is answered', () => {
    const talk = converse();
    talk.says('Tell payments what you think.');
    talk.send({ kind: 'tool', doing: null, acted: true });
    talk.says('And what is search doing?');
    talk.send({ kind: 'ask', ask: 'send', question: 'Send it?' });
    talk.send({ kind: 'saying', text: 'Send it?' });
    talk.replies();
    talk.send({ kind: 'said' });
    talk.pass(1_000);
    talk.effects();
    talk.says('Yes.');
    expect(talk.effects()).toEqual([{ kind: 'answer', yes: true, lapsed: false }]);
    talk.pass(1_500);
    expect(talk.effects()).toEqual([think('And what is search doing?')]);
  });

  it('lapses half a minute after it was read out', () => {
    const talk = asking();
    talk.pass(10_000);
    talk.send({ kind: 'said' });
    talk.pass(29_000);
    expect(talk.effects()).toEqual([]);
    talk.pass(1_000);
    expect(talk.effects()).toEqual([{ kind: 'answer', yes: null, lapsed: true }]);
  });

  it('is silent once it was answered on the panel', () => {
    const talk = asking();
    talk.send({ kind: 'settled' });
    expect(kinds(talk.effects())).toEqual(['hush']);
    expect(talk.turn()).toMatchObject({ phase: 'listening', ask: null });
  });
});

describe('waiting', () => {
  it('says what it is busy with once an answer is slow, then gives up on it', () => {
    const talk = converse();
    talk.says('What did payments say?');
    talk.send({ kind: 'tool', doing: 'Reading payments', acted: false });
    expect(talk.turn().slow).toBe(false);
    talk.pass(2_500);
    expect(talk.turn()).toMatchObject({ slow: true, tool: 'Reading payments' });
    talk.effects();
    talk.pass(17_500);
    expect(talk.effects()).toEqual([{ kind: 'drop' }, { kind: 'say', text: TOO_LONG }]);
  });

  it('does not count the time it spoke as waiting', () => {
    const talk = converse();
    talk.says('What did payments say?');
    talk.send({ kind: 'sentence', text: 'Let me look, it is a long one.' });
    talk.pass(40_000);
    talk.send({ kind: 'said' });
    talk.effects();
    talk.pass(19_000);
    expect(talk.effects()).toEqual([]);
    talk.pass(1_000);
    expect(talk.effects()).toEqual([{ kind: 'drop' }, { kind: 'say', text: TOO_LONG }]);
  });

  it('tells news only once nobody has spoken for a moment', () => {
    const talk = converse();
    talk.says('What needs me?');
    talk.send({ kind: 'news' });
    talk.replies('Nothing does.');
    talk.pass(5_000);
    expect(kinds(talk.effects())).toEqual(['think', 'say']);
    talk.send({ kind: 'said' });
    talk.pass(1_400);
    talk.send({ kind: 'speech' });
    talk.pass(5_000);
    expect(talk.effects()).toEqual([]);
    talk.send({ kind: 'heard', text: '' });
    talk.pass(1_500);
    expect(talk.effects()).toEqual([{ kind: 'tellNews' }]);
  });

  it('ends after ten quiet minutes', () => {
    const talk = converse();
    talk.pass(10 * 60_000);
    expect(talk.effects()).toEqual([{ kind: 'end' }]);
  });

  it('never gets stuck: from any point, time alone leads back to listening', () => {
    const events: TurnEvent[] = [
      { kind: 'speech' },
      { kind: 'live', text: 'tell payments' },
      { kind: 'heard', text: 'Tell payments yes.' },
      { kind: 'heard', text: '' },
      { kind: 'sentence', text: 'Shall I?' },
      { kind: 'tool', doing: 'Reading', acted: true },
      { kind: 'replied' },
      { kind: 'saying', text: 'Shall I?' },
      { kind: 'said' },
      { kind: 'line', text: 'Payments finished.' },
      { kind: 'ask', ask: 'send', question: 'Send it?' },
      { kind: 'settled' },
      { kind: 'held', held: true },
      { kind: 'news' },
      { kind: 'press' },
    ];
    // A fixed sequence of made-up conversations, the same on every run.
    let seed = 7;
    const pick = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    for (let round = 0; round < 300; round += 1) {
      const talk = converse();
      for (let at = 0; at < 12; at += 1) {
        talk.send(events[pick(events.length)]);
        if (pick(4) === 0) talk.pass(pick(3_000));
      }
      // A sound that never ends still leaves Frink listening, which is all it can do.
      talk.pass(5 * 60_000);
      expect(['listening', 'ended']).toContain(talk.turn().phase);
    }
  });
});
