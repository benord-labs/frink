import { useEffect, useRef } from 'react';
import { fitPicture, pictureDocument } from '../../../../../shared/lib/agent-questions/picture';

function fit({ contentDocument }: HTMLIFrameElement) {
  if (contentDocument) fitPicture(contentDocument);
}

/** What a choice would look like, as the agent drew it. The frame runs no code and loads nothing;
 *  `allow-same-origin` only lets Frink measure the drawing. */
export function OptionPicture({ html }: { html: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    const observer = new ResizeObserver(() => fit(frame));
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);
  return (
    <iframe
      ref={ref}
      aria-hidden
      tabIndex={-1}
      title="Drawing of this choice"
      sandbox="allow-same-origin"
      srcDoc={pictureDocument(html)}
      onLoad={(event) => fit(event.currentTarget)}
      className="pointer-events-none h-32 w-2/5 shrink-0 rounded-md bg-zinc-100 ring-1 ring-border/60 scheme-light @md/question:h-44 @md/question:w-full dark:bg-zinc-300"
    />
  );
}
