// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BOT_BODIES, BOT_HATS, BOT_PROFILE } from '../../../../shared/types/bot';
import { BotCharacter } from './index';

afterEach(cleanup);

const drawn = (look: Partial<typeof BOT_PROFILE>): string =>
  render(<BotCharacter look={{ ...BOT_PROFILE, ...look }} size={26} />)
    .container.innerHTML // Gradient ids differ each time.
    .replaceAll(/(url\(#|id=")[^)"]*/g, '');

describe('BotCharacter', () => {
  it('draws every body and every hat differently', () => {
    expect(new Set(BOT_BODIES.map((body) => drawn({ body }))).size).toBe(BOT_BODIES.length);
    expect(new Set(BOT_HATS.map((hat) => drawn({ hat }))).size).toBe(BOT_HATS.length);
  });

  it('wears its mood, unless it is only a picture', () => {
    const { container, rerender } = render(
      <BotCharacter look={BOT_PROFILE} mood="asleep" size={104} />,
    );
    expect(container.querySelector('[data-mood="asleep"] .bot-zz')).not.toBeNull();
    rerender(<BotCharacter look={BOT_PROFILE} mood="asleep" size={104} still />);
    expect(container.querySelector('[data-mood], .bot-zz')).toBeNull();
  });
});
