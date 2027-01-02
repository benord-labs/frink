import { useCallback, useEffect, useState } from 'react';

export type Finding = { asked: number | null; open: () => void; close: () => void };

/** Whether the shown page's find row is open, from its key or the menu. Moving to another page
 * closes it. `asked` grows each time the person asks, and is null while it is closed. */
export function useFinding(pageId: string | undefined): Finding {
  const [finding, setFinding] = useState<{ pageId: string; asked: number } | null>(null);
  const open = useCallback(() => {
    if (pageId) setFinding((last) => ({ pageId, asked: (last?.asked ?? 0) + 1 }));
  }, [pageId]);
  const close = useCallback(() => setFinding(null), []);
  useEffect(() => close, [close, pageId]);
  return { asked: finding?.pageId === pageId ? (finding?.asked ?? null) : null, open, close };
}
