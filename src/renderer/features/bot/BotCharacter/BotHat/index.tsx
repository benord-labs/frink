import type { ReactElement } from 'react';
import { HAT_DRAWINGS } from '../../../../../shared/lib/bot/character';
import type { BotProfile } from '../../../../../shared/types/bot';

/** One hat, for inside an `<svg>`. */
export function BotHat({ hat }: { hat: BotProfile['hat'] }): ReactElement {
  return (
    <>
      {HAT_DRAWINGS[hat].map(({ d, fill = 'none', ...line }) => (
        <path key={d} d={d} fill={fill} strokeLinecap="round" {...line} />
      ))}
    </>
  );
}
