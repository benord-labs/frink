import type { KeyboardEvent, ReactElement } from 'react';
import { BOT_NAME_MAX } from '../../../../../shared/types/bot';

type Props = { name: string; onRename: (name: string) => void };

/** The name is its own edit box: Enter keeps the new one, Escape the old one. */
export function BotName({ name, onRename }: Props): ReactElement {
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') event.currentTarget.value = name;
    event.currentTarget.blur();
  };
  return (
    <input
      // A new name from elsewhere starts the box afresh.
      key={name}
      aria-label="Name"
      defaultValue={name}
      maxLength={BOT_NAME_MAX}
      spellCheck={false}
      autoComplete="off"
      className="mt-2.5 mb-4 field-sizing-content max-w-full min-w-[90px] cursor-text rounded-[10px] bg-transparent px-3 py-px text-center text-[25px] leading-[34px] font-[650] tracking-[-0.02em] text-ellipsis text-foreground outline-none hover:bg-foreground/6 focus:bg-foreground/8"
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        const next = event.currentTarget.value.trim();
        event.currentTarget.value = next || name;
        if (next && next !== name) onRename(next);
      }}
    />
  );
}
