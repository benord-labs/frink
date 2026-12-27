import { Input } from '@benord-labs/frink-primitives';
import { useId } from 'react';
import { Label } from '@/components/ui/label';

type Props = { value: string; onChange: (value: string) => void };

export function AppTokenField({ value, onChange }: Props) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Token</Label>
      <Input
        id={id}
        type="password"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        aria-describedby={`${id}-hint`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        Copy the token from the app's settings. It lets your chats use the app.
      </p>
    </div>
  );
}
