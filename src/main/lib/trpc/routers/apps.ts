import { observable } from '@trpc/server/observable';
import { z } from 'zod';
import type { AppDescription, AppListItem, FolderApp } from '../../../../shared/types/apps';
import {
  addApp,
  addFolderApp,
  approveChange,
  chooseFolder,
  connectAppTools,
  describeApp,
  findFolderApps,
  focusApp,
  listApps,
  openApp,
  removeApp,
} from '../../apps';
import { appBotSchema, appCommandsSchema } from '../../apps/installed';
import { appOutput, cancelApp, onAppsChanged, startApp } from '../../apps/runner';
import { publicProcedure, router } from '../index';

const appInput = z.object({ id: z.string().min(1).max(32) });
/** What the user was shown and allowed. */
const ask = z.object({ commands: appCommandsSchema, bot: appBotSchema.optional() });
const address = z.string().min(1).max(2048);
// Checked in main, not here, so a bad token gets a plain message.
const token = z.string().max(4096).optional();

/** Web apps the user added to Frink. A token only ever goes in; no result holds one. */
export const appsRouter = router({
  list: publicProcedure.query((): Promise<AppListItem[]> => listApps()),
  /** What the app at an address says about itself; saves nothing. */
  preview: publicProcedure
    .input(z.object({ address }))
    .mutation(({ input }): Promise<AppDescription> => describeApp(input.address)),
  add: publicProcedure
    .input(z.object({ address, token }))
    .mutation(({ input }): Promise<AppListItem> => addApp(input.address, input.token)),
  /** Apps in the user's projects that are not added yet. */
  found: publicProcedure.query((): Promise<FolderApp[]> => findFolderApps()),
  chooseFolder: publicProcedure.mutation(({ ctx }): Promise<FolderApp | null> =>
    chooseFolder(ctx.getWindow?.() ?? null),
  ),
  /** Returns while the app still starts. */
  addFolder: publicProcedure
    .input(ask.extend({ folder: z.string().min(1).max(4096) }))
    .mutation(({ input }): Promise<AppListItem> => addFolderApp(input.folder, input)),
  /** Also restarts an app that is running. Problems show in the app's state. */
  start: publicProcedure.input(appInput).mutation(({ input }) => startApp(input.id)),
  cancel: publicProcedure.input(appInput).mutation(({ input }) => cancelApp(input.id)),
  approve: publicProcedure
    .input(ask.extend(appInput.shape))
    .mutation(({ input }) => approveChange(input.id, input)),
  output: publicProcedure.input(appInput).query(({ input }): string => appOutput(input.id)),
  /** Fires at once, then whenever the list should be read again. */
  changed: publicProcedure.subscription(() =>
    observable<null>((emit) => {
      emit.next(null);
      return onAppsChanged(() => emit.next(null));
    }),
  ),
  connectTools: publicProcedure
    .input(appInput.extend({ token }))
    .mutation(({ input }): Promise<AppListItem> => connectAppTools(input.id, input.token)),
  open: publicProcedure.input(appInput).mutation(({ input }) => openApp(input.id)),
  focus: publicProcedure.input(appInput).mutation(({ input }) => focusApp(input.id)),
  remove: publicProcedure.input(appInput).mutation(({ input }) => removeApp(input.id)),
});
