import type { MouseEvent, ReactNode } from 'react';

/** A line standing in for content that would contact a website, until the user asks for it. */
export function ClickToLoad({ onLoad, children }: { onLoad: () => void; children: ReactNode }) {
  const load = (event: MouseEvent) => {
    // The content may sit inside a link, which this click must not open.
    event.preventDefault();
    event.stopPropagation();
    onLoad();
  };
  return (
    <button
      type="button"
      onClick={load}
      className="cursor-pointer rounded-sm text-left text-sm underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring"
    >
      {children}
    </button>
  );
}
