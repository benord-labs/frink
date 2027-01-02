import { Button, Input } from '@benord-labs/frink-primitives';
import { type ReactElement, useId, useState } from 'react';
import { strongPassword } from '../../../lib/utils/strong-password';

type Props = {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  autoFocus: boolean;
};

/** A password that is being chosen: typed, or made by Frink and then shown, so it can be copied. */
export function NewPassword({ value, onChange, disabled, autoFocus }: Props): ReactElement {
  const id = useId();
  const [isShown, setIsShown] = useState(false);
  const [copied, setCopied] = useState('');
  const make = () => {
    onChange(strongPassword());
    setIsShown(true);
  };
  const copy = () =>
    void navigator.clipboard.writeText(value).then(
      () => setCopied(value),
      () => undefined,
    );
  const isCopied = value !== '' && copied === value;

  return (
    <div className="space-y-2 text-sm">
      <label htmlFor={id} className="block space-y-1">
        <span>New password</span>
        <Input
          id={id}
          type={isShown ? 'text' : 'password'}
          className={isShown ? 'font-mono' : undefined}
          autoFocus={autoFocus}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="secondary" disabled={disabled} onClick={make}>
          Make a strong one
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled || value === ''}
          onClick={() => setIsShown(!isShown)}
        >
          {isShown ? 'Hide' : 'Show'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled || value === ''}
          onClick={copy}
        >
          {isCopied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  );
}
