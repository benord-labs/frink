/** What the Auto switch in a message box says. */
export function autoModeLabel(isOn: boolean, isAvailable: boolean): string {
  if (!isAvailable) return 'Auto unavailable';
  return isOn ? 'Auto on' : 'Auto off';
}
