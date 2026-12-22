import { Button } from '@benord-labs/frink-primitives';
import { Pause, Play, Square, Volume2, X } from 'lucide-react';
import type { ReactElement } from 'react';
import { VoiceSpeedSelect } from '../../../../components/VoiceSpeedSelect';
import { useSettingsNavigation } from '../../../../hooks/useSettingsNavigation';
import { cn } from '../../../../lib/utils';
import { type Reading, stopReading, togglePause } from '../../../../lib/voice/read-aloud';
import { useVoiceSettings } from '../../../../lib/voice/use-voice-settings';
import { NaturalVoiceOffer } from './NaturalVoiceOffer';

const TEXT_BUTTON = 'h-6 shrink-0 rounded-md px-2 text-xs font-normal';
const ICON_BUTTON = 'h-6 w-6 shrink-0 rounded-md text-muted-foreground hover:text-foreground';

const LABELS = { loading: 'Getting ready to read', playing: 'Reading aloud', paused: 'Paused' };

function PlayerControls({ paused, loading }: { paused: boolean; loading: boolean }): ReactElement {
  const { settings, save } = useVoiceSettings();
  return (
    <>
      {settings?.engine === 'system' && <NaturalVoiceOffer className={TEXT_BUTTON} />}
      {settings && (
        <VoiceSpeedSelect
          speed={settings.speed}
          onChange={(speed) => save({ speed })}
          className="h-6 w-auto gap-1 border-0 bg-transparent px-2 text-xs shadow-none"
        />
      )}
      <Button
        variant="ghost"
        size="icon"
        onClick={togglePause}
        disabled={loading}
        aria-label={paused ? 'Carry on reading' : 'Pause reading'}
        className={ICON_BUTTON}
      >
        {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        onClick={stopReading}
        aria-label="Stop reading"
        className={ICON_BUTTON}
      >
        <Square className="h-3.5 w-3.5" />
      </Button>
    </>
  );
}

function FailureControls(): ReactElement {
  const { openSettingsTab } = useSettingsNavigation();
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => openSettingsTab('voice')}
        className={TEXT_BUTTON}
      >
        Voice settings
      </Button>
      <Button
        variant="ghost"
        size="icon"
        onClick={stopReading}
        aria-label="Dismiss"
        className={ICON_BUTTON}
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </>
  );
}

type Props = { reading: Reading | null; hasCardAbove: boolean };

/** Sits on the composer while a reply is read aloud, or says why it could not be. */
export function ReadAloudPlayer({ reading, hasCardAbove }: Props): ReactElement | null {
  if (!reading) return null;
  const failed = reading.status === 'failed';
  return (
    <div
      data-stacked-card
      role="group"
      aria-label="Read aloud"
      className={cn(
        'border border-border glass-float border-b-0 flex items-center gap-1 pl-3 pr-1 py-1.5',
        hasCardAbove ? 'rounded-none' : 'rounded-t-2xl',
      )}
    >
      <Volume2 className="mr-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <p
        role={failed ? 'alert' : 'status'}
        className={cn('min-w-0 flex-1 text-xs text-foreground', !failed && 'truncate')}
      >
        {failed ? reading.error : LABELS[reading.status]}
      </p>
      {failed ? (
        <FailureControls />
      ) : (
        <PlayerControls
          paused={reading.status === 'paused'}
          loading={reading.status === 'loading'}
        />
      )}
    </div>
  );
}
