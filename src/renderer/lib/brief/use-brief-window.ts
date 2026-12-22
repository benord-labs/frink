import { type RefObject, useEffect, useLayoutEffect } from 'react';
import { BRIEF_SHOWN } from '../../../shared/types/brief';

/** Keeps the panel's window as tall as its content; `scroller` holds the part that can scroll. */
export function useBriefHeight(
  panel: RefObject<HTMLElement | null>,
  scroller: RefObject<HTMLElement | null>,
): void {
  useLayoutEffect(() => {
    const [outer, inner] = [panel.current, scroller.current];
    const content = inner?.firstElementChild;
    if (!outer || !inner || !content) return;
    const report = () => {
      const fixed = outer.offsetHeight - inner.clientHeight;
      window.desktopApi.brief.resize(Math.ceil(fixed + content.scrollHeight));
    };
    const observer = new ResizeObserver(report);
    // The heading and the footer wrap too, and the window has to grow with them.
    for (const part of [content, ...outer.children]) observer.observe(part);
    report();
    return () => observer.disconnect();
  }, [panel, scroller]);
}

/** Keeps the answer box focused: when the panel shows, and when a focused button goes away. */
export function useAnswerFocus(input: RefObject<HTMLInputElement | null>): void {
  useEffect(() => {
    if (document.activeElement === document.body) input.current?.focus();
  });
  useEffect(() => {
    const focus = () => input.current?.focus();
    window.addEventListener('focus', focus);
    const stop = window.desktopApi.on(BRIEF_SHOWN, focus);
    return () => {
      window.removeEventListener('focus', focus);
      stop();
    };
  }, [input]);
}
