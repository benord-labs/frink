/** A folder the owner made inside a project (null = General Chats). It groups chats and nothing else. */
export type ChatFolder = {
  id: string;
  projectId: string | null;
  name: string;
  /** Its listed chats; an archived one comes back to it when restored. */
  chatIds: string[];
};
