/**
 * Exports the main functions for initializing and using the socket connection.
 */

import { getDatabase } from '../db';
import { readSubChatRow } from '../db/repos/sub-chats';
import { setAgentActivityChatResolver, setAgentActivityPublisher } from './agent-activity';
import { broadcastToRenderer } from './client';

// Wire the display-only agent record at boot. This module is evaluated via src/main/index.ts's
// `./lib/socket` import; if a refactor imports './client' directly, the record silently goes dark.
setAgentActivityPublisher((payload) =>
  broadcastToRenderer('socket:agent-activity-changed', payload),
);
setAgentActivityChatResolver(
  (subChatId) => readSubChatRow(getDatabase(), subChatId)?.chatId ?? null,
);

export { onExecuteRequest, onStop, sendMessage, sendPermissionResponse, sendStop } from './client';
