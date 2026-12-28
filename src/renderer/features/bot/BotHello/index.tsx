import { Button } from '@benord-labs/frink-primitives';
import { Clock, Eye, Plane } from 'lucide-react';
import type { ReactElement } from 'react';
import type { BotProfile } from '../../../../shared/types/bot';
import type { BotMood } from '../BotCharacter';
import { BotPoke } from '../BotPoke';

/** Each one needs nothing but the browser: no app, account or connection. */
const SUGGESTIONS = [
  { Icon: Plane, text: 'Find me a cheap flight' },
  { Icon: Clock, text: 'Every morning at 8, tell me the news' },
  { Icon: Eye, text: 'Tell me when a page changes' },
];

type Props = {
  profile: BotProfile;
  mood?: BotMood;
  /** False while the side pane shows the character: there is only ever one big one. */
  withCharacter?: boolean;
  /** Sends the suggestion as the person's first message. */
  onSay: (text: string) => void;
  onPoke?: () => void;
};

/** The empty chat. */
export function BotHello({
  profile,
  mood = 'idle',
  withCharacter = true,
  onSay,
  onPoke,
}: Props): ReactElement {
  return (
    <section className="flex min-h-full flex-col items-center justify-center px-4 py-10 text-center">
      {withCharacter && (
        <BotPoke profile={profile} mood={mood} size={148} onPoke={onPoke} className="mb-3" />
      )}
      <h1 className="max-w-full text-[32px] leading-10 font-[650] tracking-[-0.022em] text-foreground wrap-anywhere">
        Hi, I’m {profile.name}.
      </h1>
      <p className="mt-1 mb-7 text-[17px] leading-[26px] text-muted-foreground">
        What can I take off your hands?
      </p>
      <div className="flex max-w-full flex-col items-center gap-2">
        {SUGGESTIONS.map(({ Icon, text }) => (
          <Button
            key={text}
            variant="ghost"
            size="auto"
            className="min-h-[42px] max-w-full gap-2.5 rounded-[21px] bg-accent py-2 pr-[18px] pl-3.5 text-left text-[14.5px] leading-[22px] font-normal tracking-normal whitespace-normal text-foreground transition-transform duration-200 hover:bg-secondary motion-safe:hover:-translate-y-px"
            onClick={() => onSay(text)}
          >
            <Icon className="size-[18px] text-muted-foreground" strokeWidth={1.75} aria-hidden />
            {text}
          </Button>
        ))}
      </div>
    </section>
  );
}
