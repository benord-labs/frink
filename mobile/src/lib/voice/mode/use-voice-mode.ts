import { useIsFocused } from '@react-navigation/native';
import { requireOptionalNativeModule } from 'expo';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import type { MobileChatDetail } from '@frink/shared/types/remote/mobile';
import { useOutbox } from '../../chat/use-outbox';
import { useConnection } from '../../connection';
import { VOICE_MODE_MODULES, voiceAvailable } from '../available';
import { nativeRecognizer } from '../recognizer';
import { answerRequest, openDecision, sameRequestId, type Answer, type Decision } from './answer';
import { switchAwake, type KeepAwake } from './keep-awake';
import { follow, type Following } from './reply';
import { VoiceSession } from './session';
import { nativeSpeaker } from './speaker';
import { PAUSED } from './turn';

/** False on web and on builds without speech output or keep-awake, which then offer no voice mode. */
export const voiceModeSupported = voiceAvailable(
  VOICE_MODE_MODULES,
  Platform.OS,
  requireOptionalNativeModule,
);

const AWAKE_TAG = 'voice-mode';

/** The keep-awake package. Loaded only once voice mode is known to be available. */
function loadKeepAwake(): KeepAwake {
  // SAFETY: a plain require keeps the package out of the app's start-up; its types are the package's own.
  return require('expo-keep-awake') as typeof import('expo-keep-awake');
}

const tapped = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

/** Keeps the screen on while it listens or speaks. */
function useAwake(awake: boolean) {
  useEffect(() => {
    if (!voiceModeSupported || !awake) return;
    switchAwake(true, AWAKE_TAG, loadKeepAwake);
    return () => switchAwake(false, AWAKE_TAG, loadKeepAwake);
  }, [awake]);
}

/** Sends an answer given by voice, once for each request however often it is said. False when it did
 * not reach the computer. */
function useAnswer(data: MobileChatDetail | undefined, refresh: () => void) {
  const { request } = useConnection();
  // The newest of both, for answers given long after the session started.
  const latest = useRef({ data, request });
  latest.current = { data, request };
  const ids = useRef(new Map<string, string>());
  return async function answer(given: Answer) {
    const requestId = sameRequestId(ids.current, `${given.kind}:${given.id}`, Crypto.randomUUID);
    const body = latest.current.data && answerRequest(given, latest.current.data, requestId);
    if (!body) return false;
    try {
      await latest.current.request(body);
      refresh();
      return true;
    } catch {
      return false;
    }
  };
}

/**
 * Hands-free talk with one conversation. It runs only while its screen is in front and the app is
 * open, and everything it started (microphone, speech, keep-awake) stops when it ends.
 */
export function useVoiceMode({
  chatId,
  subChatId,
  data,
  refresh,
  name,
  waiting = null,
}: {
  chatId: string;
  subChatId: string;
  data: MobileChatDetail | undefined;
  refresh: () => void;
  /** Who is talked to, when that isn't Frink. */
  name?: string;
  /** What else waits for the user in this chat, asked after its own permissions and questions. */
  waiting?: Decision | null;
}) {
  const { connection } = useConnection();
  const focused = useIsFocused();
  const outbox = useOutbox({ chatId, subChatId, data, refresh });
  const [state, setState] = useState(PAUSED);
  const session = useRef<VoiceSession | null>(null);
  const reader = useRef<Following | null>(null);
  const decision = (data && openDecision(data, name)) ?? waiting;
  const open = useRef(decision);
  open.current = decision;
  // The newest outbox, for words said long after the session started.
  const send = useRef(outbox.post);
  send.current = outbox.post;
  const answer = useAnswer(data, refresh);
  const deviceId = connection?.deviceId;

  useEffect(() => {
    if (!voiceModeSupported || !focused) return;
    const current = new VoiceSession({
      recognizer: nativeRecognizer,
      speaker: nativeSpeaker,
      send: (text) => {
        tapped();
        return send.current(Crypto.randomUUID(), text);
      },
      answer,
      onChange: setState,
    });
    session.current = current;
    current.decision(open.current);
    void current.resume();
    const app = AppState.addEventListener('change', (next) => {
      if (next === 'background') current.pause();
    });
    return () => {
      app.remove();
      current.close();
      session.current = null;
      setState(PAUSED);
    };
    // A new chat, conversation or computer is a new session.
  }, [focused, chatId, subChatId, deviceId]);

  useAwake(!state.paused);

  // Each snapshot of the chat: new reply sentences are spoken, then any open decision is asked.
  useEffect(() => {
    const next = data && follow(reader.current, { deviceId, chatId, subChatId }, data);
    if (!next) return;
    reader.current = next.following;
    session.current?.snapshot(next.lines, decision);
  }, [data, decision?.id]);

  return {
    state,
    pending: outbox.pending,
    /** Says something the chat's messages don't hold. */
    say: (lines: string[]) => session.current?.reply(lines),
    tap: () => {
      tapped();
      session.current?.tap();
    },
  };
}
