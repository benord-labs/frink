import { Button } from '@benord-labs/frink-primitives';
import type { ReactElement } from 'react';
import { trpc } from '../../../../../lib/trpc';
import { SettingsSection } from '../../../../settings/SettingsSection';
import { SETTINGS_GLASS_PANEL_CLASS } from '../../settings-tab-surface';

/** The logins typed into Frink's popup and kept for next time, each with a way to delete it. */
export function SavedLogins(): ReactElement {
  const utils = trpc.useUtils();
  // An agent can save one while this is open.
  const fresh = { refetchOnMount: 'always', refetchInterval: 2_000 } as const;
  const logins = trpc.logins.list.useQuery(undefined, fresh);
  const remove = trpc.logins.delete.useMutation({
    onSettled: () => void utils.logins.list.invalidate(),
  });
  const isLoading = logins.data === undefined && !logins.error;
  const none = isLoading ? 'Loading…' : 'No saved logins.';
  const nothingToList = logins.error ? 'The saved logins could not be read.' : none;
  return (
    <SettingsSection
      title="Saved logins"
      description="Sites your bot and agents can sign in to by themselves. Frink types the login in, only on that site. Passwords are encrypted on this computer, and no AI sees them."
    >
      <div className={SETTINGS_GLASS_PANEL_CLASS}>
        {logins.data?.length ? (
          <ul className="space-y-2">
            {logins.data.map(({ origin, host, username }) => (
              <li key={origin} className="flex items-center gap-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{host}</p>
                  <p className="truncate text-muted-foreground">
                    {username ?? 'This computer can no longer read it.'}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete the login for ${host}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate({ origin })}
                >
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{nothingToList}</p>
        )}
        {remove.error ? (
          <p role="alert" className="mt-2 text-sm text-destructive">
            It could not be deleted. Try again.
          </p>
        ) : null}
      </div>
    </SettingsSection>
  );
}
