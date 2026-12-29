/** `host/path` of a page URL for captions and rows, e.g. "localhost:3000/settings". */
export function pageCaption(url: string): string {
  try {
    const parsed = new URL(url);
    if (!parsed.host) return url;
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    return `${parsed.host}${path}`;
  } catch {
    return url;
  }
}
