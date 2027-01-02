/** ProjectRowMenu - the "…" menu of a project row, General Chats included. */

import { FolderPlus, Pencil, Trash2 } from 'lucide-react';
import { type ReactElement, useContext } from 'react';
import { DropdownMenuItem } from '../../../../../components/ui/dropdown-menu';
import { isBuildProjectPath } from '../../../../../lib/build-project';
import { STRINGS } from '../../constants';
import type { CodebaseGroup, ProjectActionHandlers } from '../../types';
import { ChatFoldersContext } from '../ChatFolders';
import { RowMenu } from '../RowMenu';

type ProjectRowMenuProps = ProjectActionHandlers & {
  codebaseKey: string;
  codebase: CodebaseGroup;
  hasChats: boolean;
};

export function ProjectRowMenu({
  codebaseKey,
  codebase,
  hasChats,
  onProjectDelete,
  onRenameProject,
  onDeleteAllChatsInFolder,
}: ProjectRowMenuProps): ReactElement {
  const { askNew } = useContext(ChatFoldersContext);
  const project = codebase.projects[0];
  return (
    <RowMenu label="Project actions">
      <DropdownMenuItem onClick={() => askNew(project?.id ?? null)}>
        <FolderPlus className="h-4 w-4 mr-2" />
        New folder
      </DropdownMenuItem>
      {/* Rename only for auto-named build projects — a real repo's name is meaningful. */}
      {onRenameProject && project && isBuildProjectPath(project.path) && (
        <DropdownMenuItem onClick={() => onRenameProject(project.id, codebase.displayName)}>
          <Pencil className="h-4 w-4 mr-2" />
          Rename
        </DropdownMenuItem>
      )}
      {onProjectDelete && project && (
        <DropdownMenuItem
          onClick={() => onProjectDelete(project.id)}
          className="text-destructive focus:text-destructive"
        >
          <Trash2 className="h-4 w-4 mr-2" />
          Delete Project
        </DropdownMenuItem>
      )}
      {hasChats && onDeleteAllChatsInFolder && (
        <DropdownMenuItem
          onClick={() => onDeleteAllChatsInFolder(codebaseKey)}
          className="text-destructive focus:text-destructive"
        >
          <Trash2 className="h-4 w-4 mr-2" />
          {STRINGS.DELETE_ALL_CHATS}
        </DropdownMenuItem>
      )}
    </RowMenu>
  );
}
