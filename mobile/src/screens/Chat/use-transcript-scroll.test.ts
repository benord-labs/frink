import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScrollView, View } from 'react-native';

const lifecycle = vi.hoisted(() => ({ cleanups: [] as Array<() => void> }));
// Exercise the hook's event handlers against a deferred native measurement bridge without
// mounting a renderer. State rendering is covered by the transcript browser tests.
vi.mock('react', () => ({
  useRef: (current: unknown) => ({ current }),
  useState: (value: unknown) => [value, vi.fn()],
  useEffect: (effect: () => () => void) => lifecycle.cleanups.push(effect()),
}));
vi.mock('react-native', () => ({}));

import { useTranscriptScroll } from './use-transcript-scroll';

afterEach(() => {
  lifecycle.cleanups.splice(0).forEach((cleanup) => cleanup());
});

// SAFETY: these handlers read nothing of the event they get.
const NO_EVENT = null as never;

function nativeTranscript(decision?: 'question' | 'bot') {
  // eslint-disable-next-line react-hooks/rules-of-hooks -- The lifecycle above replaces React only for native bridge ordering tests.
  const hook = useTranscriptScroll(true, decision && { type: decision, id: 'q1' }, !!decision);
  let offset = 0;
  let top = 100;
  const pending: Array<() => void> = [];
  const view = {
    measureInWindow: vi.fn(
      (callback: (x: number, y: number, width: number, height: number) => void) => {
        const measuredY = top - offset;
        pending.push(() => callback(0, measuredY, 300, 80));
      },
    ),
  } as unknown as View;
  const host = {
    measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) =>
      callback(0, 0, 300, 600),
  };
  let late: number | null = null;
  const scrollTo = vi.fn(({ y }: { y: number }) => {
    if (late === null) offset = y;
    else late = y;
  });
  const content = {
    measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) =>
      callback(0, -offset, 300, 2_000),
  };
  hook.scrollRef.current = {
    getNativeScrollRef: () => host,
    getInnerViewRef: () => content,
    scrollTo,
    scrollToEnd: vi.fn(),
  } as unknown as ScrollView;
  hook.registerMessage('message', view);
  if (decision) hook.registerDecision(decision, 'q1', view);
  return {
    hook,
    pending,
    scrollTo,
    prepend: () => {
      top += 300;
    },
    flush: () => pending.shift()!(),
    /** From now on a scroll is only drawn later, as an iPhone may do. */
    drawLate: () => {
      late = offset;
    },
  };
}

async function capture(transcript: ReturnType<typeof nativeTranscript>) {
  const capturing = transcript.hook.captureHistory();
  await Promise.resolve();
  transcript.flush();
  await capturing;
}

describe('native transcript measurement ordering', () => {
  it('coalesces overlapping layouts and measures again after the first scroll correction', async () => {
    const transcript = nativeTranscript();
    await capture(transcript);
    transcript.prepend();
    const restoring = transcript.hook.restorePosition();
    void transcript.hook.restorePosition();
    void transcript.hook.restorePosition();
    expect(transcript.pending).toHaveLength(1);
    transcript.flush();
    await Promise.resolve();
    await Promise.resolve();
    expect(transcript.scrollTo).toHaveBeenLastCalledWith({ y: 300, animated: false });
    expect(transcript.pending).toHaveLength(1);
    transcript.flush();
    await restoring;
    expect(transcript.scrollTo.mock.calls.map(([position]) => position.y)).toEqual([300, 300]);
  });

  it.each(['gesture', 'reset', 'latest', 'unmount'] as const)(
    'discards in-flight and queued corrections after %s',
    async (action) => {
      const transcript = nativeTranscript();
      await capture(transcript);
      transcript.prepend();
      const restoring = transcript.hook.restorePosition();
      void transcript.hook.restorePosition();
      if (action === 'gesture') transcript.hook.scrollProps.onScrollBeginDrag!(null as never);
      else if (action === 'unmount') lifecycle.cleanups.splice(0).forEach((cleanup) => cleanup());
      else transcript.hook[action]();
      transcript.flush();
      await restoring;
      expect(transcript.scrollTo).not.toHaveBeenCalled();
      expect(transcript.pending).toHaveLength(0);
    },
  );

  it('goes up to a message that starts above, and then to the top', async () => {
    const transcript = nativeTranscript();
    const at = (y: number) =>
      // SAFETY: the handler reads only these three of the event.
      transcript.hook.scrollProps.onScroll!({
        nativeEvent: {
          contentOffset: { y },
          contentSize: { height: 2_000 },
          layoutMeasurement: { height: 600 },
        },
      } as never);
    transcript.hook.scrollRef.current!.scrollTo({ y: 500 });
    at(500);
    const up = transcript.hook.toMessageAbove(['message', 'gone']);
    transcript.flush();
    await up;
    expect(transcript.scrollTo).toHaveBeenLastCalledWith({ y: 88, animated: false });
    const again = transcript.hook.toMessageAbove(['message']);
    transcript.flush();
    await again;
    expect(transcript.scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
  });

  it('leaves the chat where a touch put it while it measures', async () => {
    const transcript = nativeTranscript();
    const up = transcript.hook.toMessageAbove(['message']);
    transcript.hook.scrollProps.onScrollBeginDrag!(NO_EVENT);
    transcript.flush();
    await up;
    expect(transcript.scrollTo).not.toHaveBeenCalled();
  });

  it('does not restore an earlier conversation anchor captured before a reset', async () => {
    const transcript = nativeTranscript();
    const capturing = transcript.hook.captureHistory();
    await Promise.resolve();
    transcript.hook.reset();
    transcript.flush();
    await capturing;
    await transcript.hook.restorePosition();
    expect(transcript.pending).toHaveLength(0);
    expect(transcript.scrollTo).not.toHaveBeenCalled();
  });

  it('allows a new conversation to scroll before the old native measurement returns', async () => {
    const transcript = nativeTranscript();
    await capture(transcript);
    transcript.prepend();
    const restoring = transcript.hook.restorePosition();
    transcript.hook.reset();
    await transcript.hook.restorePosition();
    expect(transcript.hook.scrollRef.current!.scrollToEnd).toHaveBeenCalled();
    transcript.flush();
    await restoring;
    expect(transcript.scrollTo).not.toHaveBeenCalled();
  });

  it('cancels a queued decision focus when the reader starts scrolling', async () => {
    const transcript = nativeTranscript('question');
    const restoring = transcript.hook.restorePosition();
    void transcript.hook.restorePosition();
    transcript.hook.scrollProps.onScrollBeginDrag!(null as never);
    transcript.flush();
    await restoring;
    expect(transcript.scrollTo).not.toHaveBeenCalled();
    expect(transcript.pending).toHaveLength(0);
  });

  it('goes to a piece of the bot’s work, never past the end, and stays there after a tap', async () => {
    const goTo = async (height: number) => {
      const transcript = nativeTranscript('bot');
      transcript.hook.scrollProps.onContentSizeChange!(300, height);
      transcript.flush();
      await new Promise((resolve) => setTimeout(resolve));
      return transcript;
    };
    // The item is 100 below the top of the screen, which is 600 high.
    const far = await goTo(2_000);
    expect(far.scrollTo).toHaveBeenLastCalledWith({ y: 88, animated: false });
    far.hook.scrollProps.onTouchStart!(NO_EVENT);
    await far.hook.restorePosition();
    expect(far.hook.scrollRef.current!.scrollToEnd).not.toHaveBeenCalled();
    const near = await goTo(640);
    expect(near.scrollTo).toHaveBeenLastCalledWith({ y: 40, animated: false });
    near.hook.scrollProps.onTouchStart!(NO_EVENT);
    await near.hook.restorePosition();
    expect(near.hook.scrollRef.current!.scrollToEnd).toHaveBeenCalled();
  });

  it('makes a correction once, also when the last one is not drawn yet', async () => {
    const transcript = nativeTranscript('bot');
    transcript.drawLate();
    const restoring = transcript.hook.restorePosition();
    void transcript.hook.restorePosition();
    transcript.flush();
    await new Promise((resolve) => setTimeout(resolve));
    transcript.flush();
    await restoring;
    expect(transcript.scrollTo.mock.calls.map(([position]) => position.y)).toEqual([88, 88]);
  });

  it('goes there again when asked to, wherever the reader is', async () => {
    const transcript = nativeTranscript('bot');
    transcript.hook.scrollProps.onScrollBeginDrag!(NO_EVENT);
    transcript.hook.toTarget(false);
    expect(transcript.pending).toHaveLength(0);
    transcript.hook.toTarget(true);
    transcript.flush();
    await new Promise((resolve) => setTimeout(resolve));
    expect(transcript.scrollTo).toHaveBeenCalled();
  });
});
