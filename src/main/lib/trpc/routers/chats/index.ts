import { router } from '../../index';
import { accountSwitchRouter } from './account-switch';
import { archiveRouter } from './archive';
import { composerRouter } from './composer';
import { createRouter } from './create';
import { deleteRouter } from './delete';
import { forkRouter } from './fork';
import { getRouter } from './get';
import { parsedDiffRouter } from './git/parsed-diff';
import { switchWorktreeRouter } from './git/switch-worktree';
import { linkedProjectsRouter } from './linked-projects';
import { listRouter } from './list';
import { pinRouter } from './pin';
import { prContextRouter, prWatchRouter } from './pr';
import { planApprovalRouter } from './stats/plan-approval';
import { subChatGetRouter, subChatRollbackRouter, subChatUpdateRouter } from './sub-chats';
import { updateRouter } from './update';

/**
 * Chats router - aggregates all chat-related sub-routers
 *
 * Structure:
 * - Chat CRUD: list, get, create, update, archive, delete
 * - Sub-chats: get, update, rollback, delete
 * - Git operations: parsed-diff, switch-worktree
 * - PR operations: context, watch
 * - Statistics: plan-approval
 * - Export: export to various formats
 */
export const chatsRouter = router({
  // Chat CRUD operations
  ...listRouter._def.procedures,
  ...getRouter._def.procedures,
  ...createRouter._def.procedures,
  ...updateRouter._def.procedures,
  ...accountSwitchRouter._def.procedures,
  ...archiveRouter._def.procedures,
  ...deleteRouter._def.procedures,
  ...forkRouter._def.procedures,
  ...pinRouter._def.procedures,

  // Composer settings (model / Auto / Fast / Thinking) shared with every window and the phone
  ...composerRouter._def.procedures,

  // Projects linked to a chat (linkProject / unlinkProject), mirrored to every window
  ...linkedProjectsRouter._def.procedures,

  // Sub-chat operations
  ...subChatGetRouter._def.procedures,
  ...subChatUpdateRouter._def.procedures,
  ...subChatRollbackRouter._def.procedures,

  // Git operations
  ...parsedDiffRouter._def.procedures,
  ...switchWorktreeRouter._def.procedures,

  // PR operations
  ...prContextRouter._def.procedures,
  ...prWatchRouter._def.procedures,

  // Statistics
  ...planApprovalRouter._def.procedures,
});
