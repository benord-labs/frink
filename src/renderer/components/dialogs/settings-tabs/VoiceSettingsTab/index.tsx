import type { ReactElement } from 'react';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { SettingsSection } from '@/components/settings/SettingsSection';
import { rememberNaturalVoiceOffer } from '@/lib/voice/offer';
import { trpc } from '@/lib/trpc';
import { useVoiceSettings } from '@/lib/voice/use-voice-settings';
import { VOICE_ENGINES, type VoiceEngine } from '../../../../../shared/types/voice';
import { VoiceSpeedSelect } from '../../../VoiceSpeedSelect';
import { SettingsTabHeader } from '../SettingsTabHeader';
import { SETTINGS_TAB_PAGE_CLASS } from '../settings-tab-surface';
import { ElevenLabsKey } from './ElevenLabsKey';
import { LocalVoice } from './LocalVoice';
import { VoicePicker } from './VoicePicker';

const ENGINES: Record<VoiceEngine, { name: string; detail: string }> = {
  system: { name: "Your computer's voices", detail: 'Ready now, a little robotic.' },
  local: {
    name: 'Natural voice',
    detail: 'Free, after a one-time download. The text stays on your computer.',
  },
  elevenlabs: {
    name: 'ElevenLabs',
    detail: 'Your own account and key. The text you play is sent to them.',
  },
};

type EngineChoiceProps = { engine: VoiceEngine; checked: boolean; onPick: () => void };

function EngineChoice({ engine, checked, onPick }: EngineChoiceProps): ReactElement {
  const { name, detail } = ENGINES[engine];
  const detailId = `voice-engine-${engine}`;
  return (
    <label className="flex cursor-pointer items-start gap-3 px-4 py-3">
      <input
        type="radio"
        name="voice-engine"
        aria-label={name}
        aria-describedby={detailId}
        checked={checked}
        onChange={onPick}
        className="mt-0.5 size-4 shrink-0 accent-foreground"
      />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-medium text-foreground">{name}</span>
        <span id={detailId} className="text-xs leading-relaxed text-muted-foreground">
          {detail}
        </span>
      </span>
    </label>
  );
}

/** Whether an engine can speak yet: downloaded, or given a key. */
function useEngineReady(engine: VoiceEngine | undefined): boolean {
  const local = trpc.voice.localState.useQuery(undefined, { enabled: engine === 'local' });
  const key = trpc.voice.elevenLabsKey.useQuery(undefined, { enabled: engine === 'elevenlabs' });
  if (engine === 'local') return local.data?.kind === 'ready';
  return engine === 'system' || key.data?.saved === true;
}

/** Settings → Voice: who reads replies aloud, in which voice and how fast. */
export function VoiceSettingsTab(): ReactElement {
  const { settings, save } = useVoiceSettings();
  const ready = useEngineReady(settings?.engine);
  const pick = (engine: VoiceEngine) => {
    rememberNaturalVoiceOffer();
    save({ engine });
  };
  return (
    <div className={SETTINGS_TAB_PAGE_CLASS}>
      <SettingsTabHeader
        title="Voice"
        description="Choose how Frink sounds when you press Read aloud under a reply."
      />
      {settings && (
        <>
          <SettingsSection title="Who reads">
            <SettingsCard>
              <div role="radiogroup" aria-label="Who reads" className="divide-y divide-border/60">
                {VOICE_ENGINES.map((engine) => (
                  <EngineChoice
                    key={engine}
                    engine={engine}
                    checked={settings.engine === engine}
                    onPick={() => pick(engine)}
                  />
                ))}
              </div>
            </SettingsCard>
          </SettingsSection>
          <SettingsSection title={ENGINES[settings.engine].name}>
            <SettingsCard>
              <div className="divide-y divide-border/60">
                {settings.engine === 'local' && <LocalVoice />}
                {settings.engine === 'elevenlabs' && <ElevenLabsKey />}
                {ready && (
                  <VoicePicker
                    key={settings.engine}
                    engine={settings.engine}
                    voice={settings.voices[settings.engine]}
                    onPick={(voice) =>
                      save({ voices: { ...settings.voices, [settings.engine]: voice } })
                    }
                  />
                )}
                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <span className="text-sm font-medium text-foreground">Speed</span>
                  <VoiceSpeedSelect
                    speed={settings.speed}
                    onChange={(speed) => save({ speed })}
                    className="w-24"
                  />
                </div>
              </div>
            </SettingsCard>
          </SettingsSection>
        </>
      )}
    </div>
  );
}
