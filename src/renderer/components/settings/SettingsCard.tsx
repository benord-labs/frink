import type { ReactElement, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { SETTINGS_PANEL_CLASS } from '../dialogs/settings-tabs/settings-tab-surface';

const CARD_CLASS = cn(SETTINGS_PANEL_CLASS, 'overflow-hidden p-0');

type SettingsCardProps = {
  children: ReactNode;
};

export function SettingsCard({ children }: SettingsCardProps): ReactElement {
  return <div className={CARD_CLASS}>{children}</div>;
}
