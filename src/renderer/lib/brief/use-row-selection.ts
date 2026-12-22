import { useEffect, useState } from 'react';
import { BRIEF_SHOWN, type BriefRow } from '../../../shared/types/brief';

/** Which waiting row is open, and which of its suggested answers is highlighted. */
export function useRowSelection(waiting: BriefRow[]) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [option, setOption] = useState(0);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const selected = waiting.find(({ key }) => key === selectedKey) ?? waiting[0] ?? null;

  function select(key: string) {
    setSelectedKey(key);
    setOption(0);
  }

  /** Opens a row because the person chose it. */
  function pick(key: string) {
    select(key);
    setPickedKey(key);
  }

  useEffect(() => window.desktopApi.on(BRIEF_SHOWN, () => setPickedKey(null)), []);

  // Pinned, so a row arriving above never moves the open one under the person's hands.
  if (selected && selected.key !== selectedKey) select(selected.key);

  function moveRow(step: 1 | -1) {
    if (!selected) return;
    const index = waiting.indexOf(selected) + step;
    pick(waiting[(index + waiting.length) % waiting.length].key);
  }

  function moveOption(step: 1 | -1) {
    const last = (selected?.options.length ?? 0) - 1;
    setOption(Math.max(0, Math.min(option + step, last)));
  }

  /** The open row, only when the person chose it since the panel was shown. */
  const picked = selected && selected.key === pickedKey ? selected : null;
  return { selected, picked, option, select, pick, moveRow, moveOption };
}
