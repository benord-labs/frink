import { useEffect, useRef, useState } from 'react';
import { BRIEF_SHOWN, type BriefShown } from '../../../../shared/types/brief';
import {
  TALK_STATE,
  type TalkProblem,
  type TalkSetup,
  type TalkState,
} from '../../../../shared/types/talk';
import type { TrayTarget } from '../../../../shared/types/tray';
import { trpc, trpcClient } from '../../trpc';
import { createTalkAudio, type TalkAudio } from './audio';

const POLL_MS = 500;
/** The window may close as a call is under way; nobody is left to tell. */
const ignore = () => undefined;

const NOT_STARTED: TalkProblem = { text: 'Talk could not start. Try again.', fix: 'retry' };

const isDownloading = (setup: TalkSetup | undefined) =>
  [setup?.hearing, setup?.voice].some((state) => state?.kind === 'downloading');

/** The conversation as the panel shows it, and what the person can do in it. */
export function useTalk() {
  const utils = trpc.useUtils();
  const [state, setState] = useState<TalkState | null>(null);
  const audio = useRef<TalkAudio | null>(null);
  const setup = trpc.talk.setup.useQuery(undefined, {
    refetchInterval: ({ state: { data } }) => (isDownloading(data) ? POLL_MS : false),
  });
  const { data: settings } = trpc.brief.settings.useQuery();
  const refresh = () => {
    void utils.talk.setup.invalidate();
    void utils.brief.settings.invalidate();
  };
  const start = trpc.talk.start.useMutation({
    // Something is missing now, so what the last conversation ended on is no longer what to fix.
    onSuccess: (hasStarted) =>
      !hasStarted && setState((last) => last && { ...last, problem: null }),
    onSettled: refresh,
  });
  /** Something was missing the last time it tried. */
  const wasHeldUp = start.data === false;
  const accept = trpc.talk.accept.useMutation({ onSuccess: () => start.mutate() });
  const downloadHearing = trpc.listening.download.useMutation({ onSettled: refresh });
  const downloadVoice = trpc.voice.downloadLocal.useMutation({ onSettled: refresh });
  const openTarget = trpc.brief.openTarget.useMutation();
  const latestStart = useRef(start.mutate);
  latestStart.current = start.mutate;

  useEffect(() => {
    const own = createTalkAudio({
      onMicrophone: (isOpen) => trpcClient.talk.microphone.mutate({ isOpen }).catch(ignore),
      onPlayed: (id, index) => trpcClient.talk.played.mutate({ id, index }).catch(ignore),
    });
    audio.current = own;
    const offState = window.desktopApi.on(TALK_STATE, (data) => {
      // SAFETY: main sends only TalkState on this channel.
      const next = data as TalkState;
      setState(next);
      own.follow(next);
    });
    const offShown = window.desktopApi.on(BRIEF_SHOWN, (data) => {
      // SAFETY: main sends only BriefShown on this channel. The brief is announced before this unmounts.
      if ((data as BriefShown).view === 'talk') latestStart.current();
    });
    // Turned to from the brief, the panel was shown before this could hear of it.
    latestStart.current();
    return () => {
      offState();
      offShown();
      own.stop();
      audio.current = null;
    };
  }, []);

  const send = trpcClient.talk;
  return {
    /** Null until it is known whether Talk can start. */
    setup: setup.data ?? null,
    /** Null before the first conversation. */
    state,
    /** The panel is still finding out whether it can start. */
    isStarting: start.isPending || accept.isPending,
    wasHeldUp,
    /** The keys that end Talk from any app, if they work. */
    shortcut: settings?.talkShortcutTaken ? null : (settings?.talkShortcut ?? null),
    // Main repeats the old problem when a message from then is settled.
    problem: start.isError ? NOT_STARTED : wasHeldUp ? null : (state?.problem ?? null),
    audio,
    begin: () => start.mutate(),
    /** The person has read what goes to Claude, and wants to start. */
    agree: () => accept.mutate(),
    downloadHearing: () => downloadHearing.mutate(),
    downloadVoice: () => downloadVoice.mutate(),
    interrupt: () => void send.press.mutate().catch(ignore),
    confirm: (id: string, yes: boolean) => void send.confirm.mutate({ id, yes }).catch(ignore),
    undo: (id: string) => void send.undo.mutate({ id }).catch(ignore),
    openMicrophoneSettings: () =>
      void trpcClient.listening.openMicrophoneSettings.mutate().catch(ignore),
    open: (target: TrayTarget) => openTarget.mutate(target),
  };
}

export type Talk = ReturnType<typeof useTalk>;
