import { Button } from '@benord-labs/frink-primitives';
import type { ReactElement } from 'react';
import type { NoticedPage, Place } from '../../../../shared/types/noticed';
import { useNoticedActions } from '@/lib/noticed/use-noticed';

const SMALL_CLASS = 'h-7 px-2 text-xs font-normal text-muted-foreground hover:text-foreground';

/** Each app and site once. */
const distinct = (places: Place[]) => ({
  apps: [...new Map(places.map((place) => [place.app, place])).values()],
  sites: [
    ...new Map(places.filter(({ site }) => site).map((place) => [place.site, place])).values(),
  ],
});

/** "Never this app", from the line that shows it. What was seen there goes as well. */
export function NeverRead({ places }: { places: Place[] }): ReactElement {
  const { never } = useNoticedActions();
  const { apps, sites } = distinct(places);
  return (
    <div className="-ml-2 flex flex-wrap">
      {sites.map((place) => (
        <Button
          key={place.site}
          variant="ghost"
          className={SMALL_CLASS}
          onClick={() => never(place)}
        >
          Never read {place.site}
        </Button>
      ))}
      {apps.map((place) => (
        <Button
          key={place.app}
          variant="ghost"
          className={SMALL_CLASS}
          onClick={() => never({ ...place, site: null })}
        >
          Never read {place.name}
        </Button>
      ))}
    </div>
  );
}

/** What it was told never to read, each with its way back. */
export function NeverReadList({ apps, sites }: NoticedPage['blocked']): ReactElement | null {
  const { allow } = useNoticedActions();
  if (apps.length + sites.length === 0) return null;
  const rules = [
    ...apps.map(({ id, name }) => ({ key: id, name, rule: { app: id } })),
    ...sites.map((site) => ({ key: site, name: site, rule: { site } })),
  ];
  return (
    <section aria-label="Never read">
      <h2 className="text-xs text-muted-foreground">Never read</h2>
      <ul>
        {rules.map(({ key, name, rule }) => (
          <li key={key} className="flex items-center justify-between text-sm">
            {name}
            <Button variant="ghost" className={SMALL_CLASS} onClick={() => allow(rule)}>
              Allow again
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
