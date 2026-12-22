import { Button, Input } from '@benord-labs/frink-primitives';
import { type FormEvent, type ReactElement, useState } from 'react';
import { trpc } from '@/lib/trpc';

const KEYS_PAGE = 'https://elevenlabs.io/app/settings/api-keys';

/** The person's own ElevenLabs key: saved here, never shown again. */
export function ElevenLabsKey(): ReactElement | null {
  const utils = trpc.useUtils();
  const [key, setKey] = useState('');
  const { data: status } = trpc.voice.elevenLabsKey.useQuery();
  const onSuccess = () => utils.voice.invalidate();
  const save = trpc.voice.saveElevenLabsKey.useMutation({ onSuccess });
  const remove = trpc.voice.removeElevenLabsKey.useMutation({ onSuccess });
  const error = save.error ?? remove.error;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ key: key.trim() });
    // Drop the key from React state; the mutation holds its own copy.
    setKey('');
  };

  if (!status) return null;
  return (
    <div className="space-y-2 px-4 py-3">
      {status.saved ? (
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm">Your key is saved on this computer.</p>
          <Button
            variant="secondary"
            size="sm"
            className="text-xs"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Remove key
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="flex items-center gap-2">
          <Input
            type="password"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            aria-label="ElevenLabs API key"
            placeholder="Paste your ElevenLabs API key"
            autoComplete="off"
            size="sm"
            className="flex-1"
            disabled={save.isPending}
          />
          <Button
            variant="secondary"
            type="submit"
            size="sm"
            className="text-xs"
            disabled={save.isPending || !key.trim()}
          >
            {save.isPending ? 'Saving…' : 'Save key'}
          </Button>
          <Button
            variant="ghost"
            type="button"
            size="sm"
            className="text-xs"
            onClick={() => void window.desktopApi.openExternal(KEYS_PAGE)}
          >
            Get a key
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error.message}
        </p>
      )}
    </div>
  );
}
