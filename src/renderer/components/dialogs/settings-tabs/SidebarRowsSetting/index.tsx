import { useAtom } from 'jotai';
import type { ReactElement } from 'react';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { SettingsSection } from '@/components/settings/SettingsSection';
import { type HideableSidebarRow, hiddenSidebarRowsAtom } from '@/lib/atoms';
import { LAUNCH_FLAGS } from '../../../../../shared/launch-flags';
import { Switch } from '../../../ui/switch';

type Row = { id: HideableSidebarRow; label: string; hint: string; isOn: boolean };

const ROWS: Row[] = [
  {
    id: 'flows',
    label: 'Flows',
    hint: 'Turning this off also hides the chats that Flows start. Your Flows keep running.',
    isOn: LAUNCH_FLAGS.flows,
  },
  {
    id: 'workqueue',
    label: 'Work Queue',
    hint: 'When off, it comes back by itself while something in it has failed or needs you.',
    isOn: LAUNCH_FLAGS.workQueue,
  },
  { id: 'plugins', label: 'Plugins', hint: 'Always here in Settings too.', isOn: true },
];

/** Brings back the rows hidden from the sidebar, or hides them from here. */
export function SidebarRowsSetting(): ReactElement {
  const [hiddenRows, setHiddenRows] = useAtom(hiddenSidebarRowsAtom);
  return (
    <SettingsSection title="Show in sidebar">
      <SettingsCard>
        <div className="divide-y divide-border/60">
          {ROWS.filter(({ isOn }) => isOn).map(({ id, label, hint }) => (
            <div key={id} className="flex items-start justify-between gap-4 px-4 py-3">
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-sm font-medium text-foreground">{label}</span>
                <span className="text-xs leading-relaxed text-muted-foreground">{hint}</span>
              </div>
              <Switch
                aria-label={`Show ${label} in the sidebar`}
                checked={!hiddenRows.includes(id)}
                onCheckedChange={(isShown) =>
                  setHiddenRows((rows) =>
                    isShown ? rows.filter((row) => row !== id) : [...rows, id],
                  )
                }
                className="shrink-0"
              />
            </div>
          ))}
        </div>
      </SettingsCard>
    </SettingsSection>
  );
}
