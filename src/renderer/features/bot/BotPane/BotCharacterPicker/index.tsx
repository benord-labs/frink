import { X } from 'lucide-react';
import { type ReactElement, type ReactNode, useId } from 'react';
import { BOT_COLOUR_HEX } from '../../../../../shared/lib/bot/character';
import {
  BOT_COLOURS,
  BOT_HATS,
  BOT_BODIES,
  type BotProfile,
} from '../../../../../shared/types/bot';
import { cn } from '@/lib/utils';
import { BotCharacter } from '../../BotCharacter';
import { BotHat } from '../../BotCharacter/BotHat';

const wordOf = (value: string): string =>
  value === 'none' ? 'No hat' : value.charAt(0).toUpperCase() + value.slice(1);

type ChoiceProps<T extends string> = {
  title: string;
  options: readonly T[];
  value: T;
  onPick: (value: T) => void;
  renderOption: (value: T) => ReactNode;
  tileClassName: string;
};

/** Pictures to pick from. Native radios, so the arrow keys try them on one after the other. */
function Choice<T extends string>(props: ChoiceProps<T>) {
  const { title, options, value, onPick, renderOption, tileClassName } = props;
  const group = useId();
  return (
    <fieldset className="grid grid-cols-5 gap-1 px-1">
      <legend className="sr-only">{title}</legend>
      {options.map((option) => (
        <label
          key={option}
          title={wordOf(option)}
          className={cn(
            'relative grid cursor-pointer place-items-center rounded-2xl transition-[background-color,scale] duration-200 hover:bg-foreground/6 active:scale-90 has-checked:bg-foreground/10 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-primary motion-reduce:transition-none',
            tileClassName,
          )}
        >
          <input
            type="radio"
            name={group}
            aria-label={wordOf(option)}
            checked={option === value}
            className="sr-only"
            onChange={() => onPick(option)}
          />
          {renderOption(option)}
        </label>
      ))}
    </fieldset>
  );
}

function HatPicture({ hat }: { hat: BotProfile['hat'] }) {
  if (hat === 'none') return <X className="size-7 text-muted-foreground" aria-hidden />;
  return (
    <svg
      viewBox="-11 -13 22 18"
      className="bot-hat-tile h-[38px] w-11 overflow-visible"
      aria-hidden
    >
      <BotHat hat={hat} />
    </svg>
  );
}

type Props = { profile: BotProfile; onChange: (profile: BotProfile) => void };

/** Its body, colour and hat. Each pick is worn at once. */
export function BotCharacterPicker({ profile, onChange }: Props): ReactElement {
  return (
    <div className="space-y-[18px] py-0.5">
      <Choice
        title="Body"
        options={BOT_BODIES}
        value={profile.body}
        tileClassName="aspect-square"
        onPick={(body) => onChange({ ...profile, body })}
        renderOption={(body) => (
          <BotCharacter look={{ body, colour: profile.colour, hat: 'none' }} size={42} still />
        )}
      />
      <Choice
        title="Colour"
        options={BOT_COLOURS}
        value={profile.colour}
        tileClassName="aspect-[1.45]"
        onPick={(colour) => onChange({ ...profile, colour })}
        renderOption={(colour) => (
          <span
            className="size-[26px] rounded-full inset-ring inset-ring-black/15"
            style={{ backgroundColor: BOT_COLOUR_HEX[colour] }}
          />
        )}
      />
      <Choice
        title="Hat"
        options={BOT_HATS}
        value={profile.hat}
        tileClassName="aspect-square"
        onPick={(hat) => onChange({ ...profile, hat })}
        renderOption={(hat) => <HatPicture hat={hat} />}
      />
    </div>
  );
}
