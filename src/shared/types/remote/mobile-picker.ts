/** A model picker row — the same fields the desktop picker groups by (family, window, effort). */
export type MobilePickerModel = {
  id: string;
  name: string;
  version?: string;
  detail?: string;
  familyId: string;
  contextLabel: string;
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  effortDefault?: true;
  contextDefault?: true;
  /** Claude: this row runs Ultra (parallel agents) at its effort. */
  ultra?: true;
};
