import { z } from 'zod';
import { refusalHelp } from '../../../windows/notice';
import { getTrayEnabled, setTrayEnabled } from '../../../windows/tray';
import { publicProcedure, router } from '../index';

export const trayRouter = router({
  showStatus: publicProcedure.query(() => ({
    enabled: getTrayEnabled(),
    appliesOnRestart: process.platform === 'linux',
  })),
  /** What to do when the system does not show Frink's notifications; null while it does. */
  notificationHelp: publicProcedure.query(() => refusalHelp()),
  setShowStatus: publicProcedure
    .input(z.object({ enabled: z.boolean() }))
    .mutation(({ input }) => ({ enabled: setTrayEnabled(input.enabled) })),
});
