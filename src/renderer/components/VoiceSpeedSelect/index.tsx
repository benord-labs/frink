import type { ReactElement } from 'react';
import { cn } from '../../lib/utils';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';

const SPEEDS = [0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5];

type Props = {
  speed: number;
  onChange: (speed: number) => void;
  className?: string;
};

/** How fast replies are read. */
export function VoiceSpeedSelect({ speed, onChange, className }: Props): ReactElement {
  return (
    <Select value={String(speed)} onValueChange={(value) => onChange(Number(value))}>
      <SelectTrigger aria-label="Reading speed" className={cn('shrink-0 tabular-nums', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {SPEEDS.map((option) => (
          <SelectItem key={option} value={String(option)}>
            {option}×
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
