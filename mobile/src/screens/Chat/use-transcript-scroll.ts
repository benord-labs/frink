import { useEffect, useRef, useState } from 'react';
import { ScrollView, View, type NativeScrollEvent, type ScrollViewProps } from 'react-native';

/** `bot` is a piece of the bot's background work, which can be far above the end of its chat. */
export type ScrollTarget = { type: 'question' | 'permission' | 'bot'; id: string };
/** This close to the end counts as being there. */
const NEAR_END = 96;
/** This close to the start there is nothing above to go to. */
const NEAR_TOP = 32;
/** Between what is pinned on top and what the chat is scrolled to. */
const TOP_GAP = 12;
/** Its types leave out the view that moves inside it; the app and the web preview both have it. */
type Scroller = ScrollView & { getInnerViewRef: () => View | null };
type Position = { id: string; y: number; height: number };

function measure(view: Pick<View, 'measureInWindow'>): Promise<{ y: number; height: number }> {
  return new Promise((resolve) =>
    view.measureInWindow((_x, y, _width, height) => resolve({ y, height })),
  );
}

function firstInView(positions: Position[], top: number): Position | null {
  const inView = positions.filter((position) => position.y + position.height > top);
  return inView.sort((a, b) => a.y - b.y)[0] ?? null;
}

function isNearEnd({ contentSize, layoutMeasurement, contentOffset }: NativeScrollEvent): boolean {
  return contentSize.height - layoutMeasurement.height - contentOffset.y < NEAR_END;
}

export function useTranscriptScroll(
  ready: boolean,
  decisionTarget?: ScrollTarget,
  targetExists = false,
) {
  const scrollRef = useRef<ScrollView>(null);
  // The bottom of whatever is pinned over the transcript's top; a question scrolls to just below.
  const edgeRef = useRef<View>(null);
  const messages = useRef(new Map<string, View>());
  const target = useRef<View | null>(null);
  const follow = useRef(!decisionTarget);
  const offset = useRef(0);
  const contentHeight = useRef(Number.POSITIVE_INFINITY);
  const anchor = useRef<Position | null>(null);
  const targetLocked = useRef(false);
  const userScroll = useRef(false);
  const generation = useRef(0);
  const restoration = useRef({ running: false, next: null as (() => Promise<void>) | null });
  const [showLatest, setShowLatest] = useState(false);
  const [hasAbove, setHasAbove] = useState(false);
  function invalidateMeasurements() {
    generation.current++;
    restoration.current.next = null;
    restoration.current = { running: false, next: null };
  }
  useEffect(() => invalidateMeasurements, []);
  function scrollTo(y: number) {
    offset.current = Math.max(0, y);
    scrollRef.current?.scrollTo({ y: offset.current, animated: false });
  }
  function latest() {
    invalidateMeasurements();
    anchor.current = null;
    targetLocked.current = true;
    follow.current = true;
    userScroll.current = false;
    setShowLatest(false);
    scrollRef.current?.scrollToEnd({ animated: false });
  }
  /** Goes up to the nearest of these messages that starts above what is in view, or to the top. */
  async function toMessageAbove(ids: readonly string[]) {
    interacting();
    const capturedGeneration = generation.current;
    const host = scrollRef.current?.getNativeScrollRef();
    if (!host) return;
    const [viewport, pinned, ...starts] = await Promise.all([
      measure(host),
      edgeRef.current ? measure(edgeRef.current) : null,
      ...ids.flatMap((id) => messages.current.get(id) ?? []).map(measure),
    ]);
    // A touch since then has the last word.
    if (generation.current !== capturedGeneration) return;
    const top = (pinned ? pinned.y + pinned.height : viewport.y) + TOP_GAP;
    // One that already stands there, give or take a rounded pixel, is not above.
    const above = starts.map(({ y }) => y).filter((y) => y < top - 2);
    follow.current = false;
    setShowLatest(true);
    scrollTo(above.length ? offset.current + Math.max(...above) - top : 0);
  }
  async function captureHistory() {
    invalidateMeasurements();
    const capturedGeneration = generation.current;
    follow.current = false;
    anchor.current = null;
    const host = scrollRef.current?.getNativeScrollRef();
    if (!host) return;
    const viewport = await measure(host);
    if (generation.current !== capturedGeneration) return;
    const positions = await Promise.all(
      [...messages.current].map(async ([id, view]) => ({ id, ...(await measure(view)) })),
    );
    if (generation.current === capturedGeneration)
      anchor.current = firstInView(positions, viewport.y);
  }
  // Reason: Anchor, decision and follow corrections share one tick-ordered measurement pass.
  // fallow-ignore-next-line complexity
  async function measurePosition() {
    const capturedGeneration = generation.current;
    const saved = anchor.current;
    const view = saved && messages.current.get(saved.id);
    // SAFETY: React Native and react-native-web both give a ScrollView `getInnerViewRef`.
    const scroller = scrollRef.current as Scroller | null;
    const host = scroller?.getNativeScrollRef();
    const content = scroller?.getInnerViewRef();
    if (saved && view) {
      const current = await measure(view);
      if (generation.current === capturedGeneration && anchor.current === saved)
        scrollTo(offset.current + current.y - saved.y);
    } else if (target.current && targetExists && !targetLocked.current && host && content) {
      const edge = edgeRef.current;
      const [position, viewport, moved, pinned] = await Promise.all([
        measure(target.current),
        measure(host),
        measure(content),
        edge ? measure(edge) : null,
      ]);
      const top = pinned ? pinned.y + pinned.height : viewport.y;
      if (generation.current !== capturedGeneration || targetLocked.current) return;
      const end = contentHeight.current - viewport.height;
      // From where the content is drawn: an iPhone may not have made the last correction yet, and
      // adding to `offset` would then make it twice. Past the end nothing moves.
      const y = Math.min(end, viewport.y - moved.y + position.y - top - TOP_GAP);
      scrollTo(y);
      if (decisionTarget?.type !== 'bot') return;
      // The chat goes on below it, so a tap on an answer there must not leap to the end.
      follow.current = end - y < NEAR_END;
      setShowLatest(!follow.current);
    } else if (follow.current && ready) scrollRef.current?.scrollToEnd({ animated: false });
  }
  async function restorePosition() {
    // Native measurements finish asynchronously. Coalesce layout notifications so the next
    // measurement observes the previous correction instead of applying its delta twice.
    const queue = restoration.current;
    queue.next = measurePosition;
    if (queue.running) return;
    queue.running = true;
    try {
      while (queue.next) {
        const next = queue.next;
        queue.next = null;
        await next();
      }
    } finally {
      queue.running = false;
    }
  }
  function interacting() {
    invalidateMeasurements();
    userScroll.current = true;
    targetLocked.current = true;
    anchor.current = null;
  }
  const scrollProps: ScrollViewProps = {
    testID: 'chat-transcript',
    scrollEventThrottle: 16,
    onScrollBeginDrag: interacting,
    onPointerDown: interacting,
    onTouchStart: interacting,
    onScroll: ({ nativeEvent }) => {
      offset.current = nativeEvent.contentOffset.y;
      setHasAbove(offset.current > NEAR_TOP);
      const nearBottom = isNearEnd(nativeEvent);
      // Native Markdown measures asynchronously. A layout-induced scroll is not an instruction
      // to stop following; only a reader's touch/drag changes that intent.
      if (userScroll.current) {
        follow.current = nearBottom && (!targetExists || targetLocked.current);
        setShowLatest(!nearBottom);
      }
    },
    onContentSizeChange: (_width, height) => {
      contentHeight.current = height;
      void restorePosition();
    },
  };
  function registerMessage(id: string, view: View | null) {
    if (view) messages.current.set(id, view);
    else messages.current.delete(id);
  }
  function registerDecision(type: ScrollTarget['type'], id: string, view: View | null) {
    if (decisionTarget?.type === type && decisionTarget.id === id) target.current = view;
  }
  /** Goes to the target; `always` also when the reader has scrolled since. */
  function toTarget(always: boolean) {
    if (always) {
      invalidateMeasurements();
      anchor.current = null;
      targetLocked.current = false;
      userScroll.current = false;
    }
    void restorePosition();
  }
  function reset() {
    invalidateMeasurements();
    anchor.current = null;
    target.current = null;
    targetLocked.current = true;
    follow.current = true;
    messages.current.clear();
    userScroll.current = false;
    setShowLatest(false);
  }
  return {
    scrollRef,
    edgeRef,
    scrollProps,
    showLatest,
    hasAbove,
    latest,
    toMessageAbove,
    captureHistory,
    registerMessage,
    registerDecision,
    toTarget,
    restorePosition,
    reset,
  };
}

export type Scrolling = ReturnType<typeof useTranscriptScroll>;
