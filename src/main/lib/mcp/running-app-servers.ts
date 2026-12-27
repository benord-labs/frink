/** The tool servers of apps this Frink started itself and has checked: server name to its address. */
const up = new Map<string, string>();

export function markAppServerUp(name: string, url: string): void {
  up.set(name, url);
}

export function markAppServerDown(name: string): void {
  up.delete(name);
}

/** Only this exact address counts: another Frink may have left its own under the same name. */
export function isAppServerUp(name: string, url: string | undefined): boolean {
  return url !== undefined && up.get(name) === url;
}
