// Types

// Matching
export { type HotkeyEventLike, matchesHotkey } from './match-hotkey';
export { isPrimaryChord, isFieldReservedChord, toPlatformHotkey } from './platform-hotkey';

// Registry
export {
  ALL_SHORTCUT_ACTIONS,
  detectConflicts,
  getResolvedHotkey,
  getResolvedKeys,
  getShortcutAction,
  getShortcutsByCategory,
  hotkeyMatchesQuery,
  hotkeyStringToKeys,
  hotkeyToDisplay,
  isCustomHotkey,
  keysToAriaLabel,
  keysToDisplayPlatform,
  keysToHotkeyString,
  keyToDisplay,
} from './shortcut-registry';
export {
  CATEGORY_LABELS,
  type CustomHotkeysConfig,
  type ShortcutAction,
  type ShortcutActionId,
  type ShortcutCategory,
} from './types';
