import { useEffect, useState } from 'react';
import { useConnection } from '../../lib/connection';
import { appStore } from '../../lib/storage';
import { closedProjectsSaver, readClosedProjects, toggled } from './closed-projects';

// The list still works when this can't be stored; it only opens every project next time.
const warn = (error: Error) => console.warn('Closed projects are not remembered:', error.message);
const save = closedProjectsSaver(appStore, warn);

/** Which projects are closed in the list, kept across launches for each computer. */
export function useClosedProjects() {
  const deviceId = useConnection().connection?.deviceId;
  const [closed, setClosed] = useState<string[]>([]);
  useEffect(() => {
    if (!deviceId) return;
    let left = false;
    readClosedProjects(appStore, deviceId).then((saved) => {
      // A project closed while this was read is the later choice.
      if (!left) setClosed((current) => (current.length ? current : saved));
    }, warn);
    return () => {
      left = true;
    };
  }, [deviceId]);
  const toggle = (key: string) => {
    const next = toggled(closed, key);
    setClosed(next);
    if (deviceId) void save(deviceId, next);
  };
  return { closed, toggle };
}
