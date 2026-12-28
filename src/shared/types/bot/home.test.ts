import { expect, it } from 'vitest';
import { type BotProfile, knownBotProfile } from './home';

it('keeps a saved look, and swaps only what Frink no longer draws', () => {
  const look: BotProfile = { name: 'Olive', body: 'star', colour: 'mint', hat: 'bow' };
  expect(knownBotProfile(look)).toEqual(look);
  const saved: BotProfile = JSON.parse(
    '{"name":"Olive","body":"square","colour":"purple","hat":"headphones"}',
  );
  expect(knownBotProfile(saved)).toEqual({
    name: 'Olive',
    body: 'pebble',
    colour: 'violet',
    hat: 'none',
  });
});
