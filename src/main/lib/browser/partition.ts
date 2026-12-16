const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function assertPartitionId(kind: string, id: string): void {
  if (!ID_PATTERN.test(id)) throw new Error(`Invalid ${kind} id for a browser partition`);
}

/**
 * Storage for a chat's browser: one persistent profile per project, so logins carry across its
 * chats; an in-memory profile per chat when there is no project.
 */
export function browserPartition(projectId: string | null, chatId: string): string {
  if (projectId !== null) {
    assertPartitionId('project', projectId);
    return `persist:frink-browser-${projectId}`;
  }
  assertPartitionId('chat', chatId);
  return `frink-browser-chat-${chatId}`;
}
