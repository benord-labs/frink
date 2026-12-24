import { z } from 'zod';

const CarriedOn = z.object({
  limitCarryOn: z.object({ at: z.number(), cause: z.literal('restart').optional() }),
});

/** Says why a chat went on while its person was away: Frink carried it on after a usage limit, or
 * after Frink closed. Reads the message that did; renders nothing for any other message. */
export function LimitCarryOnNote({ metadata }: { metadata: unknown }) {
  const carried = CarriedOn.safeParse(metadata);
  if (!carried.success) return null;
  const { at, cause } = carried.data.limitCarryOn;
  const time = new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return (
    <p className="mb-3 text-center text-xs text-muted-foreground">
      Carried on by itself at {time}, after{' '}
      {cause === 'restart' ? 'Frink closed' : 'reaching the usage limit'}.
    </p>
  );
}
