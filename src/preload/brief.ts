import type { IpcRenderer } from 'electron';
import {
  type BRIEF_CHANGED,
  type BRIEF_HIDDEN,
  BRIEF_PANEL_CHANNELS,
  type BRIEF_SHOWN,
  type BriefView,
} from '../shared/types/brief';
import type { TALK_STARTED, TALK_STATE } from '../shared/types/talk';

/** Broadcasts the panel follows. */
export type BriefChannel =
  | typeof BRIEF_CHANGED
  | typeof BRIEF_SHOWN
  | typeof BRIEF_HIDDEN
  | typeof TALK_STARTED
  | typeof TALK_STATE;

/** The brief's floating panel (see main/windows/brief). */
export const createBriefApi = (ipc: Pick<IpcRenderer, 'send'>) => ({
  /** While true, clicking away leaves the panel open: an Undo, a refused answer, unsent text or a
   * recap being read aloud. */
  setPending: (pending: boolean) => ipc.send(BRIEF_PANEL_CHANNELS.setPending, pending),
  /** Turns the open panel to its other view. */
  show: (view: BriefView) => ipc.send(BRIEF_PANEL_CHANNELS.show, view),
  hide: () => ipc.send(BRIEF_PANEL_CHANNELS.hide),
  /** The content's height in CSS pixels; main caps it to the display. */
  resize: (height: number) => ipc.send(BRIEF_PANEL_CHANNELS.resize, height),
  /** Pauses the shortcut while a new one is being recorded, so pressing it does not fire. */
  recordShortcut: (recording: boolean) => ipc.send(BRIEF_PANEL_CHANNELS.recordShortcut, recording),
});

export type BriefApi = ReturnType<typeof createBriefApi>;
