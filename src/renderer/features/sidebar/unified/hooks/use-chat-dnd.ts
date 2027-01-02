/**
 * Hook for cross-folder chat drag-and-drop
 * Manages DndContext at sidebar level for inter-folder moves
 */

import type { DragEndEvent, DragOverEvent, DragStartEvent } from '@dnd-kit/core';
import { useCallback, useRef, useState } from 'react';

type DraggedChat = {
  id: string;
  name: string | null;
  sourceProjectId: string | null;
  isWorktree?: boolean;
};

/** What a drop target carries: a project, or one of the chat folders inside it. */
type DropData = { type: 'folder'; projectId: string | null; folderId?: string };

export type UseChatDndParams = {
  /** No `folderId` for a drop on the project itself, outside its chat folders. */
  onMoveChat: (
    chatId: string,
    targetProjectId: string | null,
    sourceProjectId: string | null,
    folderId?: string | null,
  ) => void;
};

export function useChatDnd({ onMoveChat }: UseChatDndParams) {
  const [activeChat, setActiveChat] = useState<DraggedChat | null>(null);
  const activeChatRef = useRef<DraggedChat | null>(null);
  const [overProjectId, setOverProjectId] = useState<string | null | undefined>(undefined);
  // Track the last valid drop target to handle timing issues
  const lastValidOverRef = useRef<DropData | null>(null);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const { active } = event;
    const chatData = active.data.current as DraggedChat | undefined;
    if (chatData) {
      setActiveChat(chatData);
      activeChatRef.current = chatData;
      lastValidOverRef.current = null;
    }
  }, []);

  const handleDragOver = useCallback((event: DragOverEvent) => {
    const { over } = event;

    if (!over) {
      setOverProjectId(undefined);
      return;
    }

    const overData = over.data.current as DropData | undefined;
    if (overData?.type === 'folder') {
      // Only the innermost target lights up: a chat folder does that itself.
      setOverProjectId(overData.folderId ? undefined : overData.projectId);
      lastValidOverRef.current = overData;
    } else {
      setOverProjectId(undefined);
    }
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { over } = event;
      const dragging = activeChatRef.current;

      // Use the last valid over if current over is undefined (timing issue workaround)
      const overData = over
        ? (over.data.current as DropData | undefined)
        : lastValidOverRef.current;

      if (!overData || !dragging) {
        setActiveChat(null);
        activeChatRef.current = null;
        setOverProjectId(undefined);
        lastValidOverRef.current = null;
        return;
      }

      // Same-folder drops pass too: the rest of a multi-selection may live elsewhere.
      if (overData.type === 'folder') {
        onMoveChat(
          dragging.id,
          overData.projectId,
          dragging.sourceProjectId,
          overData.folderId ?? null,
        );
      }

      setActiveChat(null);
      activeChatRef.current = null;
      setOverProjectId(undefined);
      lastValidOverRef.current = null;
    },
    [onMoveChat],
  );

  const handleDragCancel = useCallback(() => {
    setActiveChat(null);
    activeChatRef.current = null;
    setOverProjectId(undefined);
  }, []);

  return {
    activeChat,
    overProjectId,
    handleDragStart,
    handleDragOver,
    handleDragEnd,
    handleDragCancel,
  };
}
