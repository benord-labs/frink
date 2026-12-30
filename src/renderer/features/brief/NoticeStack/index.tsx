import { Button } from '@benord-labs/frink-primitives';
import { useAtomValue, useStore } from 'jotai';
import { X } from 'lucide-react';
import { type ReactElement, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { soundNotificationsEnabledAtom } from '@/lib/atoms';
import { playSound } from '@/lib/audio/play-chime';
import { overlayGlass } from '@/lib/overlay-styles';
import { cn } from '@/lib/utils';
import { NOTICES, type Notice } from '../../../../shared/types/notice';

/** Notifications the system refused, newest first. Fills its own small window; main keeps the time. */
export function NoticeStack(): ReactElement {
  const [notices, setNotices] = useState<Notice[]>([]);
  const root = useRef<HTMLDivElement>(null);
  // Changed in Frink's own window: only what is subscribed to hears of it while this one is open.
  useAtomValue(soundNotificationsEnabledAtom);
  useEffect(() => {
    // SAFETY: main sends only a list of notices on this channel.
    const stop = window.desktopApi.on(NOTICES, (data) => setNotices(data as Notice[]));
    window.desktopApi.notice({ kind: 'ready' });
    return stop;
  }, []);
  // The window shows once it has the cards' height, so it is never seen empty.
  useLayoutEffect(() => {
    const stack = root.current;
    if (!stack || notices.length === 0) return;
    const report = () =>
      window.desktopApi.notice({ kind: 'size', height: stack.getBoundingClientRect().height });
    const observer = new ResizeObserver(report);
    observer.observe(stack);
    // At once as well, because a window that is not shown yet may never run the observer.
    report();
    return () => observer.disconnect();
  }, [notices]);
  return (
    <div ref={root} role="status" aria-atomic={false} className="overflow-hidden">
      <ul aria-label="Notifications" className="space-y-2">
        {notices.map((notice) => (
          <NoticeCard key={notice.id} notice={notice} />
        ))}
      </ul>
    </div>
  );
}

function NoticeCard({ notice }: { notice: Notice }): ReactElement {
  const { id, title, body, sound, help } = notice;
  const store = useStore();
  useEffect(() => {
    if (sound && store.get(soundNotificationsEnabledAtom)) void playSound(sound);
  }, [sound, store]);
  return (
    <li
      className={cn(
        'relative rounded-2xl border text-sm text-foreground motion-safe:animate-in motion-safe:fade-in',
        overlayGlass,
        // Nothing can blur the other apps behind this window, so its glass is always solid.
        '[--glass-opacity:100%]',
      )}
    >
      <button
        type="button"
        onClick={() => window.desktopApi.notice({ kind: 'open', id })}
        className="block w-full rounded-2xl py-3 pr-12 pl-4 text-left"
      >
        <span className="block truncate font-medium">{title}</span>
        <span className="line-clamp-3 text-muted-foreground">{body}</span>
      </button>
      {help && <p className="px-4 pb-3 text-xs text-muted-foreground">{help}</p>}
      <Button
        variant="ghost"
        iconOnly
        aria-label={`Close: ${title}`}
        onClick={() => window.desktopApi.notice({ kind: 'close', id })}
        className="absolute top-2 right-2"
      >
        <X className="size-4" aria-hidden />
      </Button>
    </li>
  );
}
