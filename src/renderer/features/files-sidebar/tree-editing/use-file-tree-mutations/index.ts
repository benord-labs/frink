import { useCallback, useMemo } from 'react';
import { trpc } from '@/lib/trpc';
import { triggerFileTreeReveal } from '../../refresh-trigger';
import { showMoveToast, showTrashToast } from '../../utils/batch-result-toasts';
import { createCopyExternalFilesHandlers } from '../../utils/file-mutation-handlers';
import { duplicateFileToDestination } from '../../utils/internal-copy-paste';

type Params = {
  /** The tree's folder; every handler does nothing while it is unset. */
  projectPath: string | undefined;
  invalidateTree: () => void;
};

/** Opens the folder something was moved into, once the move is done. */
function revealAfterMove(projectPath: string, destinationFolder: string) {
  return {
    onSuccess: () => {
      if (destinationFolder) triggerFileTreeReveal(projectPath, destinationFolder);
    },
  };
}

/** The file changes a tree can make, shared by FilesSidebar and PaneFileTree. */
export function useFileTreeMutations({ projectPath, invalidateTree }: Params) {
  const copyExternalFilesHandlers = useMemo(
    () => createCopyExternalFilesHandlers(invalidateTree),
    [invalidateTree],
  );
  const onSuccess = invalidateTree;
  const { mutate: moveFile } = trpc.files.moveFile.useMutation({ onSuccess });
  const { mutate: createFile } = trpc.files.createFile.useMutation({ onSuccess });
  const { mutate: createFolder } = trpc.files.createFolder.useMutation({ onSuccess });
  const { mutate: deleteFile } = trpc.files.deleteFile.useMutation({ onSuccess });
  const { mutate: renameFile } = trpc.files.renameFile.useMutation({ onSuccess });
  const { mutate: duplicateFile } = trpc.files.duplicateFile.useMutation({ onSuccess });
  const { mutate: copyExternalFiles } =
    trpc.files.copyExternalFiles.useMutation(copyExternalFilesHandlers);
  // One toast for the whole batch, with an error for the items that failed.
  const { mutate: batchDeleteFiles } = trpc.files.batchDeleteFiles.useMutation({
    onSuccess: (result) => {
      invalidateTree();
      showTrashToast(result.results);
    },
  });
  const { mutate: batchMoveFiles } = trpc.files.batchMoveFiles.useMutation({
    onSuccess: (data, variables) => {
      invalidateTree();
      showMoveToast(variables.projectPath, data.results, invalidateTree);
    },
  });

  const handleMoveFile = useCallback(
    (sourcePath: string, destinationFolder: string) => {
      if (!projectPath) return;
      moveFile(
        { projectPath, sourcePath, destinationFolder },
        revealAfterMove(projectPath, destinationFolder),
      );
    },
    [projectPath, moveFile],
  );

  const handleBatchMoveFiles = useCallback(
    (sourcePaths: string[], destinationFolder: string) => {
      if (!projectPath) return;
      batchMoveFiles(
        { projectPath, sourcePaths, destinationFolder },
        revealAfterMove(projectPath, destinationFolder),
      );
    },
    [projectPath, batchMoveFiles],
  );

  const handleCreateFile = useCallback(
    (relativePath: string) => {
      if (projectPath) createFile({ projectPath, relativePath });
    },
    [projectPath, createFile],
  );

  const handleCreateFolder = useCallback(
    (relativePath: string) => {
      if (projectPath) createFolder({ projectPath, relativePath });
    },
    [projectPath, createFolder],
  );

  const handleDeleteFile = useCallback(
    (relativePath: string) => {
      if (!projectPath) return;
      const name = relativePath.split('/').pop() ?? relativePath;
      if (window.confirm(`Move "${name}" to Trash?`)) {
        deleteFile({ projectPath, relativePath });
      }
    },
    [projectPath, deleteFile],
  );

  const handleRenameFile = useCallback(
    (relativePath: string, newName: string) => {
      if (projectPath) renameFile({ projectPath, relativePath, newName });
    },
    [projectPath, renameFile],
  );

  const handleDuplicateFile = useCallback(
    (relativePath: string, destinationFolder?: string) => {
      if (!projectPath) return;
      duplicateFileToDestination({
        mutate: duplicateFile,
        projectPath,
        relativePath,
        destinationFolder,
      });
    },
    [projectPath, duplicateFile],
  );

  return {
    batchDeleteFiles,
    copyExternalFiles,
    handleMoveFile,
    handleBatchMoveFiles,
    handleCreateFile,
    handleCreateFolder,
    handleDeleteFile,
    handleRenameFile,
    handleDuplicateFile,
  };
}
