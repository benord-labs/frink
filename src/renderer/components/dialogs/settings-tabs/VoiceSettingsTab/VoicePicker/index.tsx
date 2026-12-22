import { Button } from '@benord-labs/frink-primitives';
import { useQuery } from '@tanstack/react-query';
import { type ReactElement, useEffect } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { trpc } from '@/lib/trpc';
import { startReading, stopReading, useReading } from '@/lib/voice/read-aloud';
import { systemVoices } from '@/lib/voice/system-voice';
import type { VoiceEngine } from '../../../../../../shared/types/voice';

const SAMPLE_ID = 'voice-sample';
const SAMPLE = 'Hello. This is how I sound when I read a reply to you.';

type Props = {
  engine: VoiceEngine;
  /** The chosen voice; null for the engine's default. */
  voice: string | null;
  onPick: (voice: string) => void;
};

/** Picks one of an engine's voices and plays a sample of it. */
export function VoicePicker({ engine, voice, onPick }: Props): ReactElement {
  const isSystem = engine === 'system';
  const ownVoices = useQuery({
    queryKey: ['voice', 'system-voices'],
    queryFn: systemVoices,
    enabled: isSystem,
  });
  const engineVoices = trpc.voice.voices.useQuery({ engine }, { enabled: !isSystem });
  const { data: voices = [], error } = isSystem ? ownVoices : engineVoices;
  const sample = useReading(SAMPLE_ID);
  const playing = sample !== null && sample.status !== 'failed';
  const problem = sample?.status === 'failed' ? sample.error : error?.message;

  // Leaving the page, or choosing another engine, ends the sample.
  useEffect(() => stopReading, []);

  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm font-medium text-foreground">Voice</span>
        <div className="flex min-w-0 items-center gap-2">
          <Select value={voice ?? ''} onValueChange={onPick} disabled={voices.length === 0}>
            <SelectTrigger aria-label="Voice" className="w-56 min-w-0">
              <SelectValue placeholder="Automatic" />
            </SelectTrigger>
            <SelectContent>
              {voices.map(({ id, name, detail }) => (
                <SelectItem key={id} value={id}>
                  {detail ? `${name} (${detail})` : name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="secondary"
            size="sm"
            className="text-xs"
            onClick={() =>
              playing
                ? stopReading()
                : startReading({ messageId: SAMPLE_ID, subChatId: null }, SAMPLE)
            }
          >
            {playing ? 'Stop' : 'Play sample'}
          </Button>
        </div>
      </div>
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}
