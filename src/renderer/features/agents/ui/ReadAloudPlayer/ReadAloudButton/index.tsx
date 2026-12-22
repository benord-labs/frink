import { Button } from '@benord-labs/frink-primitives';
import { Square, Volume2 } from 'lucide-react';
import { memo } from 'react';
import { startReading, stopReading, useReading } from '@/lib/voice/read-aloud';

type ReadAloudButtonProps = {
  messageId: string;
  /** The chat whose composer shows the player. */
  subChatId: string;
  text: string;
};

/** Speaks a finished reply; the same button stops it. */
export const ReadAloudButton = memo(function ReadAloudButton({
  messageId,
  subChatId,
  text,
}: ReadAloudButtonProps) {
  const reading = useReading(messageId);
  const active = reading !== null && reading.status !== 'failed';
  const label = active ? 'Stop reading' : 'Read aloud';
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => (active ? stopReading() : startReading({ messageId, subChatId }, text))}
      aria-label={label}
      title={label}
      className="rounded-md text-muted-foreground transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] focus:outline-hidden focus:ring-2 focus:ring-ring focus:ring-offset-2"
    >
      {active ? <Square className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
    </Button>
  );
});
