/** Sites as people say them; one that is not https keeps its scheme. */
export const sitesText = (sites: string[]): string =>
  sites.map((site) => site.replace(/^https:\/\//, '')).join(', ');
