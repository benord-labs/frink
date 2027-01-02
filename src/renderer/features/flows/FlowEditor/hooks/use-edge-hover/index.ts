import { useEffect, useRef, useState } from 'react';

const HOVER_LEAVE_MS = 180;

/**
 * When a canvas edge shows its controls: while hovered (with a short grace period to reach them),
 * selected, or waiting for a removal to be confirmed.
 */
export function useEdgeHover(selected: boolean | undefined) {
  const [hovered, setHovered] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(false);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(leaveTimerRef.current), []);

  // Deselecting (e.g. clicking elsewhere) dismisses a confirmation left open.
  useEffect(() => {
    if (!selected) setPendingDelete(false);
  }, [selected]);

  const onMouseEnter = () => {
    clearTimeout(leaveTimerRef.current);
    setHovered(true);
  };
  const onMouseLeave = () => {
    clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = setTimeout(() => {
      setHovered(false);
      setPendingDelete(false);
    }, HOVER_LEAVE_MS);
  };

  return {
    isActive: hovered || selected || pendingDelete,
    pendingDelete,
    setPendingDelete,
    hoverProps: { onMouseEnter, onMouseLeave },
  };
}
