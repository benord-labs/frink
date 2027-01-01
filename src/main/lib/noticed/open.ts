import type { NoticingHost } from './index';

/** What Frink notices with, null while there is nothing to watch with. Only a test build has the
 * made-up day: the value is set when it is built, so the code isn't in a Frink people install. */
export async function openNoticing(host: Omit<NoticingHost, 'now' | 'watch'>) {
  if (import.meta.env.MAIN_VITE_MADE_UP_DAY) {
    const { playByClock, sessionSchema } = await import('./replay');
    const { default: day } = await import('./sessions/a-whole-day.json');
    const speed = Number(import.meta.env.MAIN_VITE_MADE_UP_DAY);
    return { ...playByClock(sessionSchema.parse(day), host, speed), madeUpSpeed: speed };
  }
  return null;
}
