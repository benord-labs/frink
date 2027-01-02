/**
 * Shared confirmation dialog for dirty-flow-editor navigation.
 * Used by BatchRunRowItem and BatchPlanCanvasInner via useDirtyNavGuard, and by the Go to box.
 */

import type { ReactElement } from 'react';
import { ConfirmDialog } from '../../../../../../components/ui/confirm-dialog';

type DirtyNavAlertDialogProps = {
  showDialog: boolean;
  /** What the confirm button says, when it does not lead to a chat. */
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
};

export function DirtyNavAlertDialog({
  showDialog,
  confirmLabel = 'Open chat',
  onConfirm,
  onCancel,
}: DirtyNavAlertDialogProps): ReactElement | null {
  if (!showDialog) return null;
  return (
    <ConfirmDialog
      open
      onOpenChange={(isOpen) => !isOpen && onCancel()}
      onConfirm={onConfirm}
      title="Leave the flow editor?"
      description="Your unsaved edits are kept as a draft on this computer, and come back when you open this flow again."
      confirmLabel={confirmLabel}
      destructive={false}
    />
  );
}
