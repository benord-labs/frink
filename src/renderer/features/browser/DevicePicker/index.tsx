import { RotateCcwSquare, Smartphone, X } from 'lucide-react';
import type { EmulationState } from '../../../../shared/types/browser';
import type { BrowserActions } from '@/lib/browser/browser-actions';
import {
  emulationLabel,
  isDefaultEmulation,
  RESET_EMULATION,
  rotatedViewport,
} from '@/lib/browser/page-labels';
import { BrowserIconButton } from '../BrowserIconButton';

type DevicePickerProps = { emulation: EmulationState; actions: BrowserActions };

/** The device row: what the page is pretending to be, with rotate and back-to-normal. */
export function DevicePicker({ emulation, actions }: DevicePickerProps) {
  if (isDefaultEmulation(emulation)) return null;
  const rotated = rotatedViewport(emulation);
  return (
    <div className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border/30 px-2.5 text-xs text-muted-foreground">
      <Smartphone className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{emulationLabel(emulation)}</span>
      {rotated && (
        <BrowserIconButton
          icon={RotateCcwSquare}
          label="Rotate"
          onClick={() => actions.emulate(rotated)}
        />
      )}
      <BrowserIconButton
        icon={X}
        label="Back to normal"
        hint="Show the page at the panel's own size and look"
        onClick={() => actions.emulate(RESET_EMULATION)}
      />
    </div>
  );
}
