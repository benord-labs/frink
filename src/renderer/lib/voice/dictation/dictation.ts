import { atom, useAtomValue } from 'jotai';
import { useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import {
  type Heard,
  LISTENING_HEARD,
  type ListeningHeard,
} from '../../../../shared/types/voice/listening';
import { appStore } from '../../jotai-store';
import { trpcClient } from '../../trpc';
import { chatOwnsKeyboardShortcuts } from '../../work-queue/chat-owns-keyboard-shortcuts';
import { type Microphone, openMicrophone } from '../capture/capture';
import { onReadingStart, stopReadingEverywhere } from '../read-aloud';
import { createEditorWords, type EditorWords } from './words-in-editor';

export type DictationProblem = {
  text: string;
  /** The computer has a page where the microphone can be allowed. */
  blocked?: boolean;
};

export type Dictation = { composer: string } & (
  | { status: 'starting' | 'download' | 'opening' | 'listening' | 'finishing' }
  | { status: 'problem'; problem: DictationProblem }
);

type Session = {
  id: string;
  composer: string;
  box: HTMLElement;
  words: EditorWords;
  microphone: Microphone | null;
  /** The model is ready, which can come before the microphone is. */
  opened: boolean;
  quietBlocks: number;
  /** Why it is ending, when the person did not ask for that. */
  notice?: string;
  /** The send that waits for the last words. */
  afterwards?: () => void;
  /** Every settled phrase so far. */
  said: string;
  unsubscribe: () => void;
};

/** A minute of blocks without a word. */
const QUIET_BLOCKS = 375;

/** Anything that is typed into. The code editor's own field is a plain element with this role. */
const TEXT_FIELD = 'input, textarea, [contenteditable="true"], [role="textbox"]';
const NOT_TYPED_INTO =
  '[type="button"], [type="checkbox"], [type="color"], [type="file"], [type="image"], [type="radio"], [type="range"], [type="reset"], [type="submit"]';

/** The composer being dictated into, or the one explaining why it is not; one at a time. */
const dictationAtom = atom<Dictation | null>(null);
/** What was dictated last and where it went, for a screen reader to say. */
const saidAtom = atom({ composer: '', text: '' });
/** How loud the microphone is, from 0 to 1. */
const levelAtom = atom(0);

let session: Session | null = null;

function show(status: 'starting' | 'opening' | 'listening' | 'finishing' | 'download'): void {
  appStore.set(dictationAtom, (now) => now && { composer: now.composer, status });
}

function explain(composer: string, problem: DictationProblem): void {
  appStore.set(dictationAtom, { composer, status: 'problem', problem });
}

/** Ends `ended` in this window: its words become text and the microphone is let go. */
function close(ended: Session, problem?: DictationProblem): void {
  if (session !== ended) return;
  session = null;
  ended.unsubscribe();
  window.removeEventListener('keydown', onEscape, true);
  window.removeEventListener('focusin', onFocusIn, true);
  ended.microphone?.release();
  ended.words.settle();
  // Only now: said aloud earlier, an open microphone would write it down again.
  appStore.set(saidAtom, { composer: ended.composer, text: ended.said });
  if (problem) explain(ended.composer, problem);
  else appStore.set(dictationAtom, null);
}

/** Someone who pressed Send and moved on must hear that it did not go. */
function warnIfUnsent({ afterwards }: Session): void {
  if (afterwards)
    toast.error(
      'Your message was not sent. Frink was still writing down your last words. What it had written is saved as a draft.',
    );
}

/** Stops at once, keeping the words already shown. */
function abandon(): void {
  if (!session) return;
  const { id } = session;
  warnIfUnsent(session);
  close(session);
  trpcClient.listening.cancel.mutate({ id }).catch(() => {});
}

/** Stops listening and waits for the last words. */
async function finish(notice?: string): Promise<void> {
  const ending = session;
  if (!ending || appStore.get(dictationAtom)?.status === 'finishing') return;
  if (!ending.microphone) {
    abandon();
    return;
  }
  ending.notice = notice;
  show('finishing');
  await ending.microphone.stop();
  if (session !== ending) return;
  trpcClient.listening.finish.mutate({ id: ending.id }).catch(() => {
    if (session === ending) abandon();
  });
}

/** A voice is about to speak, so the microphone goes at once: it would write the voice down. */
function giveWayToReading(): void {
  session?.microphone?.release();
  void finish();
}

function onHeard(to: Session, heard: Heard): void {
  switch (heard.kind) {
    case 'opened':
      to.opened = true;
      if (appStore.get(dictationAtom)?.status === 'opening') show('listening');
      return;
    case 'speech':
      to.quietBlocks = 0;
      return;
    case 'live':
      to.quietBlocks = 0;
      to.words.live(heard.text);
      return;
    case 'final':
      to.quietBlocks = 0;
      to.words.settle(heard.text);
      to.said += `${heard.text} `;
      return;
    case 'quiet':
      // Nobody spoke: a word shown until now was a noise.
      to.words.settle('');
      return;
    case 'closed':
      close(to, to.notice && !to.afterwards ? { text: to.notice } : undefined);
      to.afterwards?.();
      return;
    case 'failed':
      warnIfUnsent(to);
      close(to, {
        text: to.opened
          ? `${heard.reason} Your words are still here. Press the microphone to carry on.`
          : heard.reason,
      });
  }
}

/** Whether `target` is in a text field other than `box`. A new chat's whole composer has the role
 *  of one, and holds `box`. */
export function isInOtherField(target: EventTarget | null, box: HTMLElement): boolean {
  const field = target instanceof Element ? target.closest(TEXT_FIELD) : null;
  return field !== null && !field.matches(NOT_TYPED_INTO) && !field.contains(box);
}

/** Someone who goes to type elsewhere is done dictating here. */
function onFocusIn({ target }: FocusEvent): void {
  if (session && isInOtherField(target, session.box)) void finish();
}

/** Esc ends dictation and nothing else, though it would also stop the agent. */
function onEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.isComposing || !session) return;
  // Already ending: this press is for the agent.
  if (appStore.get(dictationAtom)?.status === 'finishing') return;
  const target = event.target instanceof Element ? event.target : null;
  const overlay = target?.closest('[role="dialog"], [role="menu"], [role="listbox"]');
  if ((overlay && target !== session.box) || isInOtherField(target, session.box)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  void finish();
}

async function openFor(to: Session): Promise<void> {
  const isCurrent = () => session === to;
  const answer = await trpcClient.listening.start.mutate({ id: to.id });
  if (!isCurrent()) {
    trpcClient.listening.cancel.mutate({ id: to.id }).catch(() => {});
    return;
  }
  if (answer !== 'started') {
    close(to);
    if (answer === 'download')
      appStore.set(dictationAtom, { composer: to.composer, status: 'download' });
    else
      explain(to.composer, {
        text: 'Frink is not allowed to use the microphone. Turn on Frink under Microphone, then try again.',
        blocked: true,
      });
    return;
  }
  const microphone = await openMicrophone({
    onBlock(samples) {
      if (!isCurrent()) return;
      const finishing = appStore.get(dictationAtom)?.status === 'finishing';
      // A page or a side panel can hide the chat without closing it.
      if (!finishing && !chatOwnsKeyboardShortcuts(to.box)) {
        abandon();
        return;
      }
      window.desktopApi.listening.sendAudio(to.id, samples);
      if (++to.quietBlocks === QUIET_BLOCKS)
        void finish('Stopped listening after a minute of quiet.');
    },
    onLevel: (level) => isCurrent() && appStore.set(levelAtom, level),
    onLost: () => void finish('The microphone was disconnected. Your words are still here.'),
  }).catch(() => null);
  if (!isCurrent()) {
    microphone?.release();
    return;
  }
  if (!microphone) {
    abandon();
    explain(to.composer, {
      text: 'Frink could not use a microphone. Check that one is connected and no other app is using it.',
    });
    return;
  }
  to.microphone = microphone;
  show(to.opened ? 'listening' : 'opening');
}

/** Puts the caret at the end of `box`, unless it is in there already. */
function takeCaret(box: HTMLElement): void {
  if (document.activeElement === box) return;
  box.focus();
  const selection = window.getSelection();
  selection?.selectAllChildren(box);
  selection?.collapseToEnd();
}

function start(composer: string, box: HTMLElement): void {
  abandon();
  stopReadingEverywhere();
  takeCaret(box);
  const id = crypto.randomUUID();
  const offHeard = window.desktopApi.on(LISTENING_HEARD, (data) => {
    // SAFETY: main sends only ListeningHeard on this channel.
    const message = data as ListeningHeard;
    if (message.id === id && session === started) onHeard(started, message.heard);
  });
  const offReading = onReadingStart(giveWayToReading);
  const started: Session = {
    id,
    composer,
    box,
    words: createEditorWords(box),
    microphone: null,
    opened: false,
    quietBlocks: 0,
    said: '',
    unsubscribe() {
      offHeard();
      offReading();
    },
  };
  session = started;
  appStore.set(levelAtom, 0);
  appStore.set(saidAtom, { composer, text: '' });
  appStore.set(dictationAtom, { composer, status: 'starting' });
  window.addEventListener('keydown', onEscape, true);
  window.addEventListener('focusin', onFocusIn, true);
  openFor(started).catch((error: Error) => close(started, { text: error.message }));
}

/** Starts dictating into `box`, or finishes when it is already going on there. */
export function toggleDictation(composer: string, box: HTMLElement): void {
  if (session?.composer === composer) void finish();
  else start(composer, box);
}

/** Puts away an offer or an explanation, or stops dictating in this composer. */
export function endDictation(composer: string): void {
  if (session?.composer === composer) abandon();
  else if (appStore.get(dictationAtom)?.composer === composer) appStore.set(dictationAtom, null);
}

/** Ends what is going on in this composer, except that a download goes on and stays in view. */
function leave(composer: string): void {
  if (appStore.get(dictationAtom)?.status !== 'download') endDictation(composer);
}

/** Runs `send` once the last words are in the box; at once when nobody is dictating there. */
function afterWords(composer: string, send: () => void): void {
  if (session?.composer !== composer || !session.microphone) {
    // An explanation is out of date once its words are sent.
    leave(composer);
    send();
    return;
  }
  session.afterwards = send;
  void finish();
}

/** `send`, held back for the last words. What is attached or chosen meanwhile goes with it. */
export function useAfterWords(composer: string, send: () => void | Promise<void>): () => void {
  const latest = useRef(send);
  useEffect(() => {
    latest.current = send;
  }, [send]);
  return useCallback(() => afterWords(composer, () => void latest.current()), [composer]);
}

/** This composer's dictation, or null. */
export function useDictation(composer: string): Dictation | null {
  const now = useAtomValue(dictationAtom, { store: appStore });
  return now?.composer === composer ? now : null;
}

/** What was dictated into this composer last, once the microphone is off. */
export function useDictatedText(composer: string): string {
  const said = useAtomValue(saidAtom, { store: appStore });
  return said.composer === composer ? said.text : '';
}

export function useMicrophoneLevel(): number {
  return useAtomValue(levelAtom, { store: appStore });
}

/** Ends this composer's dictation when it goes away. */
export function useEndDictationOnLeave(composer: string): void {
  useEffect(() => () => leave(composer), [composer]);
}
