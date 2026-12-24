import { Button } from '@benord-labs/frink-primitives';
import { useAtomValue, useStore } from 'jotai';
import { Mic } from 'lucide-react';
import { type ReactElement, useEffect, useRef } from 'react';
import { customHotkeysAtom } from '../../../../lib/atoms';
import { findChatInput } from '../../../../lib/focus-chat-input';
import {
  getResolvedHotkey,
  keysToDisplayPlatform,
  matchesHotkey,
  toPlatformHotkey,
} from '../../../../lib/hotkeys';
import { cn } from '../../../../lib/utils';
import { isMacOS } from '../../../../lib/utils/platform';
import {
  isInOtherField,
  toggleDictation,
  useDictation,
} from '../../../../lib/voice/dictation/dictation';
import { useDictationDownload } from '../../../../lib/voice/dictation/use-dictation-download';
import { chatOwnsKeyboardShortcuts } from '../../../../lib/work-queue/chat-owns-keyboard-shortcuts';
import { splitViewAtom } from '../../atoms';
import {
  COMPOSER_ICON_BUTTON_CLASS,
  HIDE_DICTATION_TIER,
} from '../../main/chat-composer-shell-classes';

const DICTATING = new Set(['starting', 'opening', 'listening', 'finishing']);

const boxBeside = (button: HTMLElement | null) => findChatInput(button?.closest('section'));

/** Talk instead of typing. `composer` names the text box it writes into. */
export function DictationButton({ composer }: { composer: string }): ReactElement | null {
  const store = useStore();
  const button = useRef<HTMLButtonElement>(null);
  const hotkey = getResolvedHotkey('dictate', useAtomValue(customHotkeysAtom));
  const { state } = useDictationDownload();
  const dictation = useDictation(composer);
  const active = dictation !== null && DICTATING.has(dictation.status);
  const unsupported = state?.kind === 'unsupported';

  const toggle = () => {
    const box = boxBeside(button.current);
    if (box) toggleDictation(composer, box);
  };
  const latest = useRef(toggle);
  latest.current = toggle;

  useEffect(() => {
    if (!hotkey || unsupported) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!matchesHotkey(event, toPlatformHotkey(hotkey, isMacOS()))) return;
      const pane = button.current?.closest<HTMLElement>('[data-pane-index]')?.dataset.paneIndex;
      if (pane && Number(pane) !== store.get(splitViewAtom).activePaneIndex) return;
      if (!chatOwnsKeyboardShortcuts(button.current?.closest('section'))) return;
      const box = boxBeside(button.current);
      if (box && isInOtherField(event.target, box)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) latest.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [store, hotkey, unsupported]);

  if (unsupported) return null;
  const label = active ? 'Stop dictating' : 'Dictate';
  const shortcut = hotkey ? ` (${keysToDisplayPlatform(hotkey.split('+'), isMacOS())})` : '';
  return (
    <Button
      ref={button}
      variant="ghost"
      size="sm"
      iconOnly
      className={cn(
        COMPOSER_ICON_BUTTON_CLASS,
        // Inverted, so that on never looks like off with the pointer over it.
        active && 'bg-foreground text-background hover:bg-foreground/90 hover:text-background',
        HIDE_DICTATION_TIER,
      )}
      // The caret stays in the message, which is where the words go.
      onMouseDown={(event) => event.preventDefault()}
      onClick={toggle}
      aria-label={label}
      title={`${label}${shortcut}`}
    >
      {/* Never a stop square: the one beside it stops the agent. */}
      <Mic className="h-4 w-4" />
    </Button>
  );
}
