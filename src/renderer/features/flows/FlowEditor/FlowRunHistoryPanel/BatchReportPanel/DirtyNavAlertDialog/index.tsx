/**
 * Shared confirmation dialog for dirty-flow-editor navigation.
 * Used by BatchRunRowItem and BatchPlanCanvasInner via useDirtyNavGuard, and by the Go to box.
 */

import type { ReactElement } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../../../../../components/ui/alert-dialog';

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
    <AlertDialog open onOpenChange={(isOpen) => !isOpen && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Leave the flow editor?</AlertDialogTitle>
          <AlertDialogDescription>
            Your unsaved edits are kept as a draft on this computer, and come back when you open
            this flow again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
