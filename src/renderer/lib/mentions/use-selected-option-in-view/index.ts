import { type RefObject, useEffect } from 'react';

/** Keeps the highlighted option of an open @ or / menu in view, with the heading it starts. */
export function useSelectedOptionInView(
  menuRef: RefObject<HTMLElement | null>,
  selectedIndex: number,
  isOpen: boolean,
) {
  useEffect(() => {
    const menu = menuRef.current;
    if (!isOpen || !menu) return;
    if (selectedIndex === 0) {
      menu.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    const option = menu.querySelectorAll('[data-option-index]')[selectedIndex];
    if (!option) return;
    menu
      .querySelector(`[data-heading-for="${selectedIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' });
    option.scrollIntoView({ block: 'nearest' });
  }, [menuRef, selectedIndex, isOpen]);
}
