/** "8am", "8:30am", or "8:00" where the clock has 24 hours. */
export function clock(date: Date): string {
  const text = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const twelve = /^(\d{1,2}):(\d\d)\s?([ap])\.?m/i.exec(text);
  if (!twelve) return text;
  const [, hour, minutes, half] = twelve;
  return `${hour}${minutes === '00' ? '' : `:${minutes}`}${half.toLowerCase()}m`;
}
