import { Button } from '@benord-labs/frink-primitives';
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { SettingsSection } from '@/components/settings/SettingsSection';
import { cn } from '@/lib/utils';
import { isMacOS } from '@/lib/utils/platform';
import { keysToAriaLabel, keysToDisplayPlatform } from '../../../../lib/hotkeys';
import { acceleratorKeys, toAccelerator } from '../../../../lib/hotkeys/accelerator';
import { useHotkeyRecorder } from '../../../../lib/hotkeys/use-hotkey-recorder';
import { trpc } from '../../../../lib/trpc';
import { Switch } from '../../../ui/switch';

type ShortcutRecorderProps = {
  /** What the shortcut is called, in lower case. */
  name: string;
  shortcut: string | null;
  /** Null when the keys pressed would get in the way of typing. */
  onRecord: (shortcut: string | null) => void;
};

/** Shows the shortcut; click it, then press the new one. */
function ShortcutRecorder({ name, shortcut, onRecord }: ShortcutRecorderProps) {
  const isMac = isMacOS();
  const [isRecording, setIsRecording] = useState(false);
  const { currentKeys } = useHotkeyRecorder({
    isRecording,
    onRecord: (hotkey) => {
      setIsRecording(false);
      onRecord(toAccelerator(hotkey, isMac));
    },
    onCancel: () => setIsRecording(false),
  });

  useEffect(() => {
    if (!isRecording) return;
    window.desktopApi.brief.recordShortcut(true);
    return () => window.desktopApi.brief.recordShortcut(false);
  }, [isRecording]);

  const keys = shortcut ? acceleratorKeys(shortcut) : [];
  const shown = keysToDisplayPlatform(isRecording ? currentKeys : keys, isMac);
  return (
    <Button
      variant="ghost"
      size="auto"
      aria-label={
        isRecording
          ? `Press the new ${name}`
          : `Change the ${name}, now ${keys.length ? keysToAriaLabel(keys, isMac) : 'off'}`
      }
      aria-pressed={isRecording}
      onClick={() => setIsRecording(!isRecording)}
      onBlur={() => setIsRecording(false)}
      className={cn(
        'h-8 min-w-32 rounded-[var(--field-radius)] border bg-field px-3 text-sm font-normal hover:bg-field',
        isRecording ? 'border-primary ring-2 ring-primary/25' : 'border-field-border',
      )}
    >
      {shown || (
        <span className="text-muted-foreground">{isRecording ? 'Press keys…' : 'Not set'}</span>
      )}
    </Button>
  );
}

type ShortcutRowProps = {
  /** Its title and, in lower case, its name in button labels. */
  title: string;
  hint: string;
  shortcut: string | null;
  isTaken: boolean;
  onChange: (shortcut: string | null) => void;
};

function ShortcutRow({ title, hint, shortcut, isTaken, onChange }: ShortcutRowProps) {
  const isMac = isMacOS();
  const [isTooBroad, setIsTooBroad] = useState(false);
  const name = title.toLowerCase();

  function change(next: string | null) {
    setIsTooBroad(false);
    onChange(next);
  }

  const taken =
    shortcut && isTaken
      ? `${keysToDisplayPlatform(acceleratorKeys(shortcut), isMac)} is already used by your system or another app. Choose another shortcut`
      : null;
  const problem = isTooBroad
    ? `Include ${isMac ? 'Command, Option or Control' : 'Ctrl or Alt'}, so it stays out of the way when you type`
    : taken;

  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-medium text-foreground">{title}</span>
        <span className="text-xs leading-relaxed text-muted-foreground">{hint}</span>
        {problem && (
          <span role="alert" className="text-xs leading-relaxed text-destructive">
            {problem}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {shortcut && (
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            title="Turn off"
            aria-label={`Turn the ${name} off`}
            onClick={() => change(null)}
            className="text-muted-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        )}
        <ShortcutRecorder
          name={name}
          shortcut={shortcut}
          onRecord={(next) => (next ? change(next) : setIsTooBroad(true))}
        />
      </div>
    </div>
  );
}

type SwitchRowProps = {
  title: string;
  hint: string;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
};

function SwitchRow({ title, hint, isOn, onChange }: SwitchRowProps) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-medium text-foreground">{title}</span>
        <span className="text-xs leading-relaxed text-muted-foreground">{hint}</span>
      </div>
      <Switch aria-label={title} checked={isOn} onCheckedChange={onChange} className="shrink-0" />
    </div>
  );
}

/** Preferences for the floating "What needs me?" panel. */
export function BriefSettings() {
  const utils = trpc.useUtils();
  const { data } = trpc.brief.settings.useQuery();
  const save = trpc.brief.saveSettings.useMutation({
    onMutate: async (patch) => {
      // An in-flight read would otherwise land after this and put the old value back.
      await utils.brief.settings.cancel();
      utils.brief.settings.setData(undefined, (old) => old && { ...old, ...patch });
    },
    onError: (error) => toast.error(error.message),
    onSettled: () => utils.brief.settings.invalidate(),
  });
  const show = trpc.brief.show.useMutation({ onError: (error) => toast.error(error.message) });
  if (!data) return null;

  return (
    <SettingsSection title="The brief">
      <SettingsCard>
        <div className="divide-y divide-border/60">
          <div className="flex items-start justify-between gap-4 px-4 py-3">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-sm font-medium text-foreground">What needs me?</span>
              <span className="text-xs leading-relaxed text-muted-foreground">
                A small window that lists the chats waiting for you, so you can answer them in one
                place
              </span>
            </div>
            <Button variant="secondary" size="sm" onClick={() => show.mutate()}>
              Open the brief
            </Button>
          </div>
          <ShortcutRow
            title="Shortcut"
            hint="Press it in any app to open the brief"
            shortcut={data.shortcut}
            isTaken={data.shortcutTaken}
            onChange={(shortcut) => save.mutate({ shortcut })}
          />
          <ShortcutRow
            title="Picture shortcut"
            hint="Press it in any app to open the brief with a picture of your screen, so you can ask a chat about it. Nothing is sent until you send it"
            shortcut={data.lookShortcut}
            isTaken={data.lookShortcutTaken}
            onChange={(lookShortcut) => save.mutate({ lookShortcut })}
          />
          <ShortcutRow
            title="Talk shortcut"
            hint="Press it in any app to talk to Frink about your chats, and again to stop. Your voice stays on this computer. Your words, and what your chats say, go to Claude on your own login, including chats that use another AI. With an ElevenLabs voice, what Frink says also goes to ElevenLabs"
            shortcut={data.talkShortcut}
            isTaken={data.talkShortcutTaken}
            onChange={(talkShortcut) => save.mutate({ talkShortcut })}
          />
          <SwitchRow
            title="Put each question in plain words"
            hint="Claude writes one short line and a few suggested answers for each waiting chat, and works out which chats you mean when you answer several at once. This uses a little of your Claude allowance"
            isOn={data.plainWords}
            onChange={(plainWords) => save.mutate({ plainWords })}
          />
          <SwitchRow
            title="Catch me up when I come back"
            hint={`After half an hour away, Frink tells you what finished and what needs you${data.plainWords ? '. Claude reads the new replies to write it, including those from chats on other providers, and this uses a little of your Claude allowance' : ', in each chat’s own words. Nothing is sent to Claude while plain words are off'}. You can leave a chat out from its menu`}
            isOn={data.catchUp}
            onChange={(catchUp) => save.mutate({ catchUp })}
          />
        </div>
      </SettingsCard>
    </SettingsSection>
  );
}
