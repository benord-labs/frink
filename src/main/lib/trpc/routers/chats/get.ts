import fs from 'node:fs';
import { z } from 'zod';
import { isBotChat } from '../../../bot/store';
import { getDatabase } from '../../../db';
import { listLinkedProjects } from '../../../db/repos/chat-linked-projects';
import { getChatById as getChatByIdLocal } from '../../../db/repos/chats';
import { getProjectById } from '../../../db/repos/projects';
import { listSubChatsByChat as listSubChatsByChatLocal } from '../../../db/repos/sub-chats';
import { publicProcedure, router } from '../../index';
import { mapChatProject, mapLocalChatResponse } from './map-chat-response';
import { mapSubChatShell } from './sub-chats/map-sub-chat-response';

/**
 * Phase 1 local-first migration: read a single chat (with sub-chats, project and linked
 * projects, each flagged `missing` when its folder is gone) from local SQLite. Every project on
 * this machine is "local" by definition.
 *
 * Transcripts are elided as `messages: '[]'`; the renderer fetches each per sub-chat via
 * `chats.getSubChatMessages`.
 */
export const getRouter = router({
  get: publicProcedure.input(z.object({ id: z.string() })).query(async ({ input }) => {
    const db = getDatabase();

    const chat = await getChatByIdLocal(db, input.id);
    if (!chat) return null;

    const subChats = await listSubChatsByChatLocal(db, chat.id);

    const project = mapChatProject(
      chat.projectId ? await getProjectById(db, chat.projectId) : null,
    );
    // Only here, not in mapLocalChatResponse, so list payloads don't carry it.
    const linkedProjects = listLinkedProjects(db, chat.id).map((linked) => ({
      ...mapChatProject(linked),
      missing: !fs.existsSync(linked.path),
    }));

    return {
      ...mapLocalChatResponse(chat),
      // Its chats are archived from the start.
      isBot: chat.archivedAt !== null && isBotChat(db, chat.id),
      subChats: subChats.map(mapSubChatShell),
      project,
      linkedProjects,
    };
  }),
});
