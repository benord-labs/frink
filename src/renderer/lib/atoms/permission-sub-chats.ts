import { atom } from 'jotai';

/** The sub-chats with a permission request open, shown or queued: their turns wait for a person.
 * Written by usePermissionPrompts. */
export const permissionSubChatIdsAtom = atom<string[]>([]);
