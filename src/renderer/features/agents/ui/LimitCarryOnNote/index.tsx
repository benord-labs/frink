import { z } from 'zod';

const CarriedOn = z.object({ limitCarryOn: z.object({ at: z.number() }) });

/** Says why a chat went on while its person was away: Frink carried it on after a usage limit.
 * Reads the hidden carry-on message's metadata; renders nothing for any other message. */
export function LimitCarryOnNote({ metadata }: { metadata: unknown }) {
  const carried = CarriedOn.safeParse(metadata);
  if (!carried.success) return null;
  const time = new Date(carried.data.limitCarryOn.at).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  return (
    <p className="mb-3 text-center text-xs text-muted-foreground">
      Carried on by itself at {time}, after reaching the usage limit.
    </p>
  );
}
