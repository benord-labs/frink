import { useState } from 'react';
import type { BriefRow } from '../../../shared/types/brief';

/** Which waiting row is open, and which of its suggested answers is highlighted. */
export function useRowSelection(waiting: BriefRow[]) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [option, setOption] = useState(0);
  const selected = waiting.find(({ key }) => key === selectedKey) ?? waiting[0] ?? null;

  function select(key: string) {
    setSelectedKey(key);
    setOption(0);
  }

  // Pinned, so a row arriving above never moves the open one under the person's hands.
  if (selected && selected.key !== selectedKey) select(selected.key);

  function moveRow(step: 1 | -1) {
    if (!selected) return;
    const index = waiting.indexOf(selected) + step;
    select(waiting[(index + waiting.length) % waiting.length].key);
  }

  function moveOption(step: 1 | -1) {
    const last = (selected?.options.length ?? 0) - 1;
    setOption(Math.max(0, Math.min(option + step, last)));
  }

  return { selected, option, select, moveRow, moveOption };
}
