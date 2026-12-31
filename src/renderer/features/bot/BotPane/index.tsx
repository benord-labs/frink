import { Button } from '@benord-labs/frink-primitives';
import { useAtom } from 'jotai';
import { ChevronLeft, X } from 'lucide-react';
import type { KeyboardEvent, ReactElement, ReactNode } from 'react';
import { REPLY_WORDS } from '../../../../shared/lib/bot/replies';
import type { BotProfile } from '../../../../shared/types/bot';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { type BotPaneView, type BotSlide, botPaneViewAtom } from '@/lib/bot/bot-chat';
import { cn } from '@/lib/utils';
import type { BotMood } from '../BotCharacter';
import { BotPoke } from '../BotPoke';
import { BotActivity, type BotActivityProps } from './BotActivity';
import { BotCharacterPicker } from './BotCharacterPicker';
import { BotCustomize, type BotCustomizeProps, BotMore } from './BotCustomize';
import { BotFiles, type BotFilesProps } from './BotFiles';
import { BotHistory, type BotHistoryProps } from './BotHistory';
import { BotInstructions, type BotInstructionsProps } from './BotInstructions';
import { BotMemory, type BotMemoryProps } from './BotMemory';
import { BotName } from './BotName';
import { BotPhone } from './BotPhone';
import { BotReplies, type BotRepliesProps } from './BotReplies';
import { BotVoice } from './BotVoice';

export type { BotPlace } from './BotCustomize';

const TABS: { value: BotPaneView['tab']; label: string }[] = [
  { value: 'activity', label: 'Activity' },
  { value: 'files', label: 'Files' },
  { value: 'customize', label: 'Customize' },
];

const SLIDE_TITLES: Record<BotSlide, string> = {
  history: 'Browser history',
  character: 'Character',
  instructions: 'Instructions',
  memory: 'Memory',
  replies: REPLY_WORDS.title,
  voice: 'Voice',
  phone: 'Phone',
  more: 'Connect',
};

const SCROLL_CLASS = 'mt-0 min-h-0 w-full flex-1 overflow-y-auto pb-5 [scrollbar-width:none]';
const ROUND_CLASS = 'size-9 rounded-full p-0 hover:bg-foreground/10';
const MOVE_IN_CLASS = 'motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200';

type Props = BotActivityProps &
  BotFilesProps &
  BotHistoryProps &
  BotCustomizeProps &
  BotInstructionsProps &
  BotMemoryProps &
  BotRepliesProps & {
    profile: BotProfile;
    mood: BotMood;
    onProfile: (profile: BotProfile) => void;
    onPoke?: () => void;
    onClose: () => void;
    /** Use `glass-float` when the pane lies over the chat. */
    className?: string;
  };

type SlideProps = { slide: BotSlide; onBack: () => void; children: ReactNode };

function Slide({ slide, onBack, children }: SlideProps) {
  return (
    <>
      <div className="relative mb-3.5 flex h-[34px] w-full shrink-0 items-center justify-center">
        <Button
          autoFocus={slide !== 'instructions'}
          variant="ghost"
          size="auto"
          aria-label="Back"
          className={cn(ROUND_CLASS, 'absolute left-0')}
          onClick={onBack}
        >
          <ChevronLeft className="size-5" strokeWidth={1.75} aria-hidden />
        </Button>
        <h3 className="text-[15px] font-semibold text-foreground">{SLIDE_TITLES[slide]}</h3>
      </div>
      <div className={cn(SCROLL_CLASS, MOVE_IN_CLASS, 'motion-safe:slide-in-from-right-7')}>
        {children}
      </div>
    </>
  );
}

type SlideBodyProps = BotCustomizeProps &
  BotHistoryProps &
  BotInstructionsProps &
  BotMemoryProps &
  BotRepliesProps &
  Pick<Props, 'profile' | 'onProfile'> & {
    slide: BotSlide;
    row: string | null;
    onRow: (row: string) => void;
  };

function SlideBody({ slide, profile, onProfile, ...rest }: SlideBodyProps): ReactElement {
  switch (slide) {
    case 'history':
      return <BotHistory {...rest} />;
    case 'character':
      return <BotCharacterPicker profile={profile} onChange={onProfile} />;
    case 'instructions':
      return <BotInstructions {...rest} />;
    case 'memory':
      return <BotMemory {...rest} />;
    case 'replies':
      return <BotReplies {...rest} />;
    case 'voice':
      return <BotVoice />;
    case 'phone':
      return <BotPhone isPaired={rest.customize?.phonePaired ?? false} />;
    case 'more':
      return <BotMore {...rest} />;
  }
}

/** Beside the chat: the character, its name, what it is doing, its files, and what makes it yours. */
export function BotPane({
  profile,
  mood,
  onProfile,
  onPoke,
  onClose,
  className,
  ...rest
}: Props): ReactElement {
  const [{ tab, slide, row }, setView] = useAtom(botPaneViewAtom);
  const openTab = (next: string): void => {
    const known = TABS.find(({ value }) => value === next);
    if (known) setView({ tab: known.value, slide: null, row: null });
  };
  const openSlide = (next: BotSlide): void => setView({ tab, slide: next, row: null });
  const onRow = (next: string): void => setView({ tab, slide, row: next });

  /** The row that opened the slide has the slide's name. */
  const back = (): void => setView({ tab, slide: null, row: slide });
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !slide) return;
    event.stopPropagation();
    back();
  };

  return (
    <aside
      aria-label={`About ${profile.name}`}
      data-bot-pane
      className={cn(
        'glass-card relative h-full min-h-0 w-full rounded-[22px] ring-1 ring-foreground/8',
        className,
      )}
      onKeyDown={onKeyDown}
    >
      <Button
        variant="ghost"
        size="auto"
        aria-label="Close side pane"
        className={cn(ROUND_CLASS, 'absolute top-2.5 right-2.5 z-10')}
        onClick={onClose}
      >
        <X className="size-5" strokeWidth={1.75} aria-hidden />
      </Button>
      <div className="flex h-full flex-col items-center rounded-[inherit] bg-foreground/4 px-3.5 pt-[30px] *:max-w-[432px]">
        <BotPoke
          profile={profile}
          mood={mood}
          size={104}
          onPoke={onPoke}
          className="mt-1.5 shrink-0"
        />
        <BotName name={profile.name} onRename={(name) => onProfile({ ...profile, name })} />
        {slide ? (
          <Slide key={slide} slide={slide} onBack={back}>
            <SlideBody
              {...rest}
              slide={slide}
              profile={profile}
              onProfile={onProfile}
              row={row}
              onRow={onRow}
            />
          </Slide>
        ) : (
          <Tabs
            value={tab}
            onValueChange={openTab}
            className="flex min-h-0 w-full flex-1 flex-col items-center"
          >
            <TabsList className="mb-3.5 h-auto shrink-0 gap-0.5 bg-transparent p-0">
              {TABS.map(({ value, label }) => (
                <TabsTrigger
                  key={value}
                  value={value}
                  className="h-[34px] rounded-full px-[15px] py-0 text-sm font-normal hover:text-foreground data-[state=active]:bg-foreground/10 data-[state=active]:shadow-none"
                >
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="activity" className={cn(SCROLL_CLASS, MOVE_IN_CLASS)}>
              <BotActivity colour={profile.colour} {...rest} />
            </TabsContent>
            <TabsContent value="files" className={cn(SCROLL_CLASS, MOVE_IN_CLASS)}>
              <BotFiles {...rest} />
            </TabsContent>
            <TabsContent value="customize" className={cn(SCROLL_CLASS, MOVE_IN_CLASS)}>
              <BotCustomize {...rest} row={row} onRow={onRow} onSlide={openSlide} />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </aside>
  );
}
