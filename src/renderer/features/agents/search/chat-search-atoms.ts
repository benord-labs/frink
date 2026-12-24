import { atom } from 'jotai';

// ============================================================================
// TYPES
// ============================================================================

export type SearchMatch = {
  id: string; // unique match id: `${messageId}:${partIndex}:${offset}`
  messageId: string;
  partIndex: number;
  partType: string; // "text" | "tool-Bash:stdout" | "tool-Read:content" | etc.
  offset: number; // character offset within the text
  length: number; // length of matched text
};

export type HighlightRange = {
  offset: number;
  length: number;
  isCurrent: boolean;
  indexInPart: number; // 0-based index of this match within the part (for DOM highlighting)
};

// ============================================================================
// SEARCH STATE ATOMS
// ============================================================================

// Search panel open state
export const chatSearchOpenAtom = atom<boolean>(false);

// Raw input value (updates immediately for responsive UI)
export const chatSearchInputAtom = atom<string>('');

// Debounced search query (for actual searching)
export const chatSearchQueryAtom = atom<string>('');

// All matches found
export const chatSearchMatchesAtom = atom<SearchMatch[]>([]);

// Current match index (0-based)
export const chatSearchCurrentIndexAtom = atom<number>(0);

// ============================================================================
// DERIVED ATOMS
// ============================================================================

// Current match for scroll-to
export const chatSearchCurrentMatchAtom = atom((get) => {
  const matches = get(chatSearchMatchesAtom);
  const index = get(chatSearchCurrentIndexAtom);
  return matches[index] ?? null;
});

// Match count info for display
export const chatSearchCountInfoAtom = atom((get) => {
  const matches = get(chatSearchMatchesAtom);
  const index = get(chatSearchCurrentIndexAtom);
  return {
    current: matches.length > 0 ? index + 1 : 0,
    total: matches.length,
  };
});

// ============================================================================
// ACTIONS
// ============================================================================

// Navigate to next match
export const goToNextMatchAtom = atom(null, (get, set) => {
  const matches = get(chatSearchMatchesAtom);
  const currentIndex = get(chatSearchCurrentIndexAtom);
  if (matches.length === 0) return;
  const newIndex = (currentIndex + 1) % matches.length;
  set(chatSearchCurrentIndexAtom, newIndex);
});

// Navigate to previous match
export const goToPrevMatchAtom = atom(null, (get, set) => {
  const matches = get(chatSearchMatchesAtom);
  const currentIndex = get(chatSearchCurrentIndexAtom);
  if (matches.length === 0) return;
  const newIndex = currentIndex === 0 ? matches.length - 1 : currentIndex - 1;
  set(chatSearchCurrentIndexAtom, newIndex);
});

// Takes the matches found again after the messages changed, staying on the current match, or going
// to the first if it is gone. A kept match keeps its object: a new one would scroll back to it.
export const refreshMatchesAtom = atom(null, (get, set, found: SearchMatch[]) => {
  const matches = get(chatSearchMatchesAtom);
  if (found.length === matches.length && found.every((m, i) => m.id === matches[i]?.id)) return;
  const current = matches[get(chatSearchCurrentIndexAtom)];
  const kept = found.findIndex((m) => m.id === current?.id);
  set(chatSearchMatchesAtom, current && kept >= 0 ? found.with(kept, current) : found);
  set(chatSearchCurrentIndexAtom, Math.max(0, kept));
});

// Close search and clear state
export const closeSearchAtom = atom(null, (_get, set) => {
  set(chatSearchOpenAtom, false);
  set(chatSearchInputAtom, '');
  set(chatSearchQueryAtom, '');
  set(chatSearchMatchesAtom, []);
  set(chatSearchCurrentIndexAtom, 0);
});

// Open search
const openSearchAtom = atom(null, (_get, set) => {
  set(chatSearchOpenAtom, true);
});

/**
 * Toggle search - if already open, select all text instead of closing
 * This allows users to press Cmd+F again to quickly start a new search
 */
export const toggleSearchAtom = atom(null, (get, set) => {
  const isOpen = get(chatSearchOpenAtom);
  if (isOpen) {
    // Dispatch custom event to select all text in search input
    window.dispatchEvent(new CustomEvent('chat-search-select-all'));
  } else {
    set(openSearchAtom);
  }
});
