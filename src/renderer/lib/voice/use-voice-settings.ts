import { toast } from 'sonner';
import type { VoiceSettings } from '../../../shared/types/voice';
import { trpc } from '../trpc';
import { setReadingSpeed } from './read-aloud';

type VoiceSettingsControl = {
  settings: VoiceSettings | undefined;
  save: (change: Partial<VoiceSettings>) => void;
};

/** The voice settings, saved as they change. A new speed also reaches what is being read. */
export function useVoiceSettings(): VoiceSettingsControl {
  const utils = trpc.useUtils();
  const { data: settings } = trpc.voice.settings.useQuery();
  const saveSettings = trpc.voice.saveSettings.useMutation({
    onMutate: async (change) => {
      await utils.voice.settings.cancel();
      utils.voice.settings.setData(
        undefined,
        (now) => now && { ...now, ...change, voices: { ...now.voices, ...change.voices } },
      );
    },
    onError: (error) => toast.error(error.message),
    onSettled: () => utils.voice.settings.invalidate(),
  });
  const save = (change: Partial<VoiceSettings>) => {
    if (change.speed) setReadingSpeed(change.speed);
    saveSettings.mutate(change);
  };
  return { settings, save };
}
